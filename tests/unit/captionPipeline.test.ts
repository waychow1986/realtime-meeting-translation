import { describe, expect, it } from 'vitest';
import { CaptionPipeline, type CaptionView, type SegmentStatus } from '../../src/web/captionPipeline.js';
import type { TranslateFn, TranslateOutcome } from '../../src/web/translateClient.js';
import type { TranslationRequest } from '../../src/shared/contracts.js';
import { UNTRANSLATED_NOTICE } from '../../src/web/messages.js';

class FakeView implements CaptionView {
  readonly order: number[] = [];
  readonly text = new Map<number, string>();
  readonly status = new Map<number, SegmentStatus>();
  readonly notices = new Map<number, string>();
  readonly failed = new Map<number, { source: string; language: string | undefined }>();
  failedWrites = 0;
  writesAfterFinal = 0;

  append(id: number): void {
    this.order.push(id);
    this.text.set(id, '');
    this.status.set(id, 'interim');
  }
  setText(id: number, text: string): void {
    if (this.status.get(id) === 'final') this.writesAfterFinal += 1;
    this.text.set(id, text);
  }
  setNotice(id: number, text: string): void {
    if (this.status.get(id) === 'final') this.writesAfterFinal += 1;
    this.notices.set(id, text);
    this.text.set(id, text);
  }
  setFailed(id: number, sourceText: string, sourceLanguage?: string): void {
    if (this.status.get(id) === 'final') this.writesAfterFinal += 1;
    this.failedWrites += 1;
    this.failed.set(id, { source: sourceText, language: sourceLanguage });
    this.text.set(id, sourceText);
  }
  /** Every setStatus call with the arguments actually received (015: the third one is the source language). */
  readonly statusCalls: unknown[][] = [];
  setStatus(...args: [id: number, status: SegmentStatus, sourceLanguage?: string]): void {
    this.statusCalls.push(args);
    this.status.set(args[0], args[1]);
  }
  /** The setStatus call that moved the segment to the given status, if any. */
  statusCall(id: number, status: SegmentStatus): unknown[] | undefined {
    return this.statusCalls.find((call) => call[0] === id && call[1] === status);
  }
  remove(id: number): void {
    this.order.splice(this.order.indexOf(id), 1);
    this.text.delete(id);
    this.status.delete(id);
  }
  visible(): string[] {
    return this.order.map((id) => this.text.get(id) ?? '').filter((t) => t.length > 0);
  }
}

interface Call {
  req: TranslationRequest;
  signal: AbortSignal;
  onDelta: (t: string) => void;
  resolve: (o: TranslateOutcome) => void;
}

function scriptedTranslate() {
  const calls: Call[] = [];
  const fn: TranslateFn = (req, { signal, onDelta }) =>
    new Promise<TranslateOutcome>((resolve) => {
      calls.push({ req, signal, onDelta, resolve });
      signal.addEventListener('abort', () => resolve({ ok: false, reason: 'aborted' }));
    });
  return { calls, fn };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

/** Manual clock + timer queue so the TD-006 throttle can be driven deterministically. */
function manualClock() {
  let now = 0;
  let seq = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    now: () => now,
    schedule: (fn: () => void, ms: number) => {
      seq += 1;
      const id = seq;
      timers.set(id, { at: now + ms, fn });
      return () => {
        timers.delete(id);
      };
    },
    pending: () => timers.size,
    advance(ms: number) {
      now += ms;
      for (const [id, timer] of [...timers.entries()].sort((a, b) => a[1].at - b[1].at)) {
        if (timer.at <= now && timers.delete(id)) timer.fn();
      }
    },
  };
}

function setup() {
  const view = new FakeView();
  const t = scriptedTranslate();
  const clock = manualClock();
  let unavailable = 0;
  const sleeps: number[] = [];
  const pipeline = new CaptionPipeline({
    view,
    translate: t.fn,
    onTranslationUnavailable: () => {
      unavailable += 1;
    },
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    now: clock.now,
    schedule: clock.schedule,
  });
  const finals = () => t.calls.filter((c) => c.req.kind === 'final');
  const partials = () => t.calls.filter((c) => c.req.kind === 'partial');
  return { view, t, pipeline, sleeps, clock, finals, partials, unavailable: () => unavailable };
}

describe('CaptionPipeline', () => {
  it('creates a segment on recognizing and never displays source text', () => {
    const { view, pipeline } = setup();
    const epoch = pipeline.beginRun();
    pipeline.handleRecognizing(epoch, 'Good morning every', 'en-US');
    pipeline.handleRecognizing(epoch, 'Good morning everyone', 'en-US');
    expect(view.order).toEqual([1]);
    expect(view.visible()).toEqual([]);
  });

  it('translates the recognized text, shows the final once the whole translation is checked and freezes it', async () => {
    const { view, pipeline, finals } = setup();
    const epoch = pipeline.beginRun();
    pipeline.handleRecognizing(epoch, 'Good morning', 'en-US');
    pipeline.handleRecognized(epoch, 'Good morning everyone.', 'en-US');
    expect(finals()).toHaveLength(1);
    expect(finals()[0]?.req).toEqual({ kind: 'final', text: 'Good morning everyone.', sourceLanguage: 'en-US' });
    finals()[0]?.onDelta('大家');
    expect(view.visible()).toEqual([]);
    finals()[0]?.onDelta('早上好。');
    finals()[0]?.resolve({ ok: true });
    await flush();
    expect(view.visible()).toEqual(['大家早上好。']);
    expect(view.status.get(1)).toBe('final');
  });

  it('keeps speech order even when translations finish out of order', async () => {
    const { view, pipeline, finals } = setup();
    const epoch = pipeline.beginRun();
    pipeline.handleRecognized(epoch, 'First.', 'en-US');
    pipeline.handleRecognizing(epoch, 'Second', 'en-US');
    pipeline.handleRecognized(epoch, 'Second.', 'en-US');
    finals()[1]?.onDelta('第二');
    finals()[1]?.resolve({ ok: true });
    finals()[0]?.onDelta('第一');
    finals()[0]?.resolve({ ok: true });
    await flush();
    expect(view.visible()).toEqual(['第一', '第二']);
  });

  it('omits sourceLanguage when LID returned nothing usable', () => {
    const { pipeline, t } = setup();
    const epoch = pipeline.beginRun();
    pipeline.handleRecognized(epoch, 'Hello.', 'Unknown');
    expect(t.calls[0]?.req).toEqual({ kind: 'final', text: 'Hello.' });
  });

  it('removes segments for NoMatch / empty recognized results', () => {
    const { view, pipeline, finals, partials } = setup();
    const epoch = pipeline.beginRun();
    pipeline.handleRecognizing(epoch, 'uh', 'en-US');
    partials()[0]?.onDelta('呃');
    pipeline.handleRecognized(epoch, '   ', undefined);
    expect(view.order).toEqual([]);
    expect(finals()).toHaveLength(0);
    expect(partials()[0]?.signal.aborted).toBe(true);
  });

  it('retries a retryable failure once after clearing partial text', async () => {
    const { view, pipeline, t, sleeps } = setup();
    const epoch = pipeline.beginRun();
    pipeline.handleRecognized(epoch, 'Hello.', 'en-US');
    t.calls[0]?.onDelta('半');
    t.calls[0]?.resolve({ ok: false, reason: 'upstream_unavailable' });
    await flush();
    expect(sleeps).toEqual([1000]);
    expect(view.visible()).toEqual([]);
    expect(t.calls).toHaveLength(2);
    t.calls[1]?.onDelta('你好。');
    t.calls[1]?.resolve({ ok: true });
    await flush();
    expect(view.visible()).toEqual(['你好。']);
  });

  it('honours Retry-After (capped at 2s) for rate limited final requests', async () => {
    const { pipeline, t, sleeps } = setup();
    const epoch = pipeline.beginRun();
    pipeline.handleRecognized(epoch, 'Hello.', 'en-US');
    t.calls[0]?.resolve({ ok: false, reason: 'rate_limited', retryAfterSeconds: 30 });
    await flush();
    expect(sleeps).toEqual([2000]);
    expect(t.calls).toHaveLength(2);
  });

  it('keeps a segment as a failed caption when the retry also fails, and rejected content without retry', async () => {
    const { view, pipeline, t } = setup();
    const epoch = pipeline.beginRun();
    pipeline.handleRecognized(epoch, 'One.', 'en-US');
    t.calls[0]?.resolve({ ok: false, reason: 'timeout' });
    await flush();
    t.calls[1]?.resolve({ ok: false, reason: 'timeout' });
    await flush();
    expect(view.order).toEqual([1]);
    expect(view.status.get(1)).toBe('failed');
    expect(view.failed.get(1)).toEqual({ source: 'One.', language: 'en-US' });

    pipeline.handleRecognized(epoch, 'Two.', 'en-US');
    t.calls[2]?.onDelta('不当');
    t.calls[2]?.resolve({ ok: false, reason: 'upstream_rejected' });
    await flush();
    expect(t.calls).toHaveLength(3);
    expect(view.order).toEqual([1, 2]);
    expect(view.status.get(2)).toBe('failed');
    expect(view.failed.get(2)).toEqual({ source: 'Two.', language: 'en-US' });
  });

  it('reports the translation service unavailable after three consecutive failed segments', async () => {
    const { pipeline, t, unavailable } = setup();
    const epoch = pipeline.beginRun();
    for (let i = 0; i < 3; i += 1) {
      pipeline.handleRecognized(epoch, `S${i}.`, 'en-US');
      t.calls[t.calls.length - 1]?.resolve({ ok: false, reason: 'upstream_unavailable' });
      await flush();
      t.calls[t.calls.length - 1]?.resolve({ ok: false, reason: 'upstream_unavailable' });
      await flush();
    }
    expect(unavailable()).toBe(1);
  });

  it('resets the failure streak after a success', async () => {
    const { pipeline, t, unavailable } = setup();
    const epoch = pipeline.beginRun();
    const fail = async () => {
      pipeline.handleRecognized(epoch, 'x.', 'en-US');
      t.calls[t.calls.length - 1]?.resolve({ ok: false, reason: 'timeout' });
      await flush();
      t.calls[t.calls.length - 1]?.resolve({ ok: false, reason: 'timeout' });
      await flush();
    };
    await fail();
    await fail();
    pipeline.handleRecognized(epoch, 'ok.', 'en-US');
    t.calls[t.calls.length - 1]?.onDelta('好');
    t.calls[t.calls.length - 1]?.resolve({ ok: true });
    await flush();
    await fail();
    await fail();
    expect(unavailable()).toBe(0);
  });

  it('after endRun aborts in-flight work and ignores every late event', async () => {
    const { view, pipeline, t } = setup();
    const epoch = pipeline.beginRun();
    pipeline.handleRecognized(epoch, 'One.', 'en-US');
    t.calls[0]?.onDelta('第一');
    pipeline.handleRecognizing(epoch, 'Two', 'en-US');
    const callsBeforeStop = t.calls.length;
    pipeline.endRun();
    expect(t.calls.every((c) => c.signal.aborted)).toBe(true);
    const snapshot = view.visible();
    t.calls[0]?.onDelta('句');
    t.calls[1]?.onDelta('二');
    pipeline.handleRecognizing(epoch, 'Two more', 'en-US');
    pipeline.handleRecognized(epoch, 'Two more words.', 'en-US');
    await flush();
    expect(view.visible()).toEqual(snapshot);
    expect(t.calls).toHaveLength(callsBeforeStop);
    expect(view.order).toEqual([1, 2]);
  });

  it('marks leftover segments interrupted on restart and appends new ones after them', async () => {
    const { view, pipeline, finals, partials } = setup();
    const first = pipeline.beginRun();
    pipeline.handleRecognizing(first, 'One', 'en-US');
    partials()[0]?.onDelta('第一');
    partials()[0]?.resolve({ ok: true });
    await flush();
    pipeline.handleRecognized(first, 'One.', 'en-US');
    finals()[0]?.onDelta('第一句');
    pipeline.handleRecognizing(first, 'Two', 'en-US');
    pipeline.endRun();
    await flush();

    const second = pipeline.beginRun();
    expect(second).not.toBe(first);
    expect(view.status.get(1)).toBe('interrupted');
    expect(view.status.get(2)).toBe('interrupted');
    pipeline.handleRecognized(second, 'Again.', 'en-US');
    finals()[1]?.onDelta('再次');
    finals()[1]?.resolve({ ok: true });
    await flush();
    expect(view.order).toEqual([1, 2, 3]);
    expect(view.visible()).toEqual(['第一', '再次']);
  });

  it('never rewrites a final caption', async () => {
    const { view, pipeline, t } = setup();
    const epoch = pipeline.beginRun();
    pipeline.handleRecognized(epoch, 'One.', 'en-US');
    t.calls[0]?.onDelta('第一');
    t.calls[0]?.resolve({ ok: true });
    await flush();
    t.calls[0]?.onDelta('改');
    expect(view.writesAfterFinal).toBe(0);
    expect(view.visible()).toEqual(['第一']);
  });
});

describe('CaptionPipeline interim translation (TD-006)', () => {
  it('sends the first partial immediately and shows the whole interim translation only after it is checked (TD-305)', async () => {
    const { view, pipeline, partials } = setup();
    const epoch = pipeline.beginRun();
    pipeline.handleRecognizing(epoch, 'Good morning', 'en-US');
    expect(partials()).toHaveLength(1);
    expect(partials()[0]?.req).toEqual({ kind: 'partial', text: 'Good morning', sourceLanguage: 'en-US' });
    partials()[0]?.onDelta('早');
    expect(view.visible()).toEqual([]);
    partials()[0]?.onDelta('上好');
    expect(view.visible()).toEqual([]);
    partials()[0]?.resolve({ ok: true });
    await flush();
    expect(view.visible()).toEqual(['早上好']);
    expect(view.status.get(1)).toBe('interim');
  });

  it('keeps a single partial in flight and resends the latest text once it completes after >= 500 ms', async () => {
    const { view, pipeline, partials, clock } = setup();
    const epoch = pipeline.beginRun();
    pipeline.handleRecognizing(epoch, 'Good', 'en-US');
    clock.advance(200);
    pipeline.handleRecognizing(epoch, 'Good morning', 'en-US');
    clock.advance(200);
    pipeline.handleRecognizing(epoch, 'Good morning every', 'en-US');
    clock.advance(200);
    pipeline.handleRecognizing(epoch, 'Good morning everyone', 'en-US');
    expect(partials()).toHaveLength(1);
    expect(partials()[0]?.signal.aborted).toBe(false);

    partials()[0]?.onDelta('好');
    partials()[0]?.resolve({ ok: true });
    await flush();
    expect(partials()).toHaveLength(2);
    expect(partials()[1]?.req.text).toBe('Good morning everyone');
    partials()[1]?.onDelta('大家早上好');
    partials()[1]?.resolve({ ok: true });
    await flush();
    expect(view.visible()).toEqual(['大家早上好']);
  });

  it('waits out the rest of the 500 ms interval when a partial completes early', async () => {
    const { pipeline, partials, clock } = setup();
    const epoch = pipeline.beginRun();
    pipeline.handleRecognizing(epoch, 'Good', 'en-US');
    clock.advance(100);
    pipeline.handleRecognizing(epoch, 'Good morning', 'en-US');
    partials()[0]?.resolve({ ok: true });
    await flush();
    expect(partials()).toHaveLength(1);
    clock.advance(399);
    expect(partials()).toHaveLength(1);
    clock.advance(1);
    expect(partials()).toHaveLength(2);
    expect(partials()[1]?.req.text).toBe('Good morning');
  });

  it('does not resend when the recognized text has not changed', async () => {
    const { pipeline, partials, clock } = setup();
    const epoch = pipeline.beginRun();
    pipeline.handleRecognizing(epoch, 'Good morning', 'en-US');
    clock.advance(600);
    pipeline.handleRecognizing(epoch, 'Good morning', 'en-US');
    partials()[0]?.onDelta('早上好');
    partials()[0]?.resolve({ ok: true });
    await flush();
    clock.advance(1000);
    expect(partials()).toHaveLength(1);
  });

  it('keeps the previous interim caption while a newer partial streams and replaces it only once complete', async () => {
    const { view, pipeline, partials, clock } = setup();
    const epoch = pipeline.beginRun();
    pipeline.handleRecognizing(epoch, 'We will review', 'en-US');
    partials()[0]?.onDelta('我们将审查');
    clock.advance(600);
    pipeline.handleRecognizing(epoch, 'We will review the budget', 'en-US');
    partials()[0]?.resolve({ ok: true });
    await flush();
    expect(view.visible()).toEqual(['我们将审查']);
    partials()[1]?.onDelta('我们');
    expect(view.visible()).toEqual(['我们将审查']);
    partials()[1]?.onDelta('将审查预算');
    expect(view.visible()).toEqual(['我们将审查']);

    clock.advance(600);
    pipeline.handleRecognizing(epoch, 'We will review it', 'en-US');
    partials()[1]?.resolve({ ok: true });
    await flush();
    expect(view.visible()).toEqual(['我们将审查预算']);
    partials()[2]?.onDelta('审查');
    expect(view.visible()).toEqual(['我们将审查预算']);
    partials()[2]?.resolve({ ok: true });
    await flush();
    expect(view.visible()).toEqual(['审查']);
  });

  it('ignores partial failures and rate limits: keeps the caption, no error stop, retries on the next tick', async () => {
    const { view, pipeline, partials, clock, unavailable, sleeps } = setup();
    const epoch = pipeline.beginRun();
    pipeline.handleRecognizing(epoch, 'Hello', 'en-US');
    partials()[0]?.onDelta('你好');
    partials()[0]?.resolve({ ok: true });
    await flush();
    for (let i = 0; i < 4; i += 1) {
      clock.advance(600);
      pipeline.handleRecognizing(epoch, `Hello there ${i}`, 'en-US');
      const last = partials()[partials().length - 1];
      last?.resolve(i % 2 === 0 ? { ok: false, reason: 'rate_limited', retryAfterSeconds: 1 } : { ok: false, reason: 'network' });
      await flush();
    }
    expect(view.visible()).toEqual(['你好']);
    expect(view.order).toEqual([1]);
    expect(unavailable()).toBe(0);
    expect(sleeps).toEqual([]);
    const sent = partials().length;
    clock.advance(600);
    expect(partials()).toHaveLength(sent + 1);
    expect(partials()[sent]?.req.text).toBe('Hello there 3');
  });

  it('on recognized aborts the in-flight partial, cancels the throttle timer and lets the final replace the text', async () => {
    const { view, pipeline, partials, finals, clock } = setup();
    const epoch = pipeline.beginRun();
    pipeline.handleRecognizing(epoch, 'Good', 'en-US');
    partials()[0]?.onDelta('好的');
    partials()[0]?.resolve({ ok: true });
    await flush();
    clock.advance(600);
    pipeline.handleRecognizing(epoch, 'Good morning', 'en-US');
    expect(partials()).toHaveLength(2);
    partials()[1]?.onDelta('早上好');
    partials()[1]?.resolve({ ok: true });
    await flush();
    clock.advance(100);
    pipeline.handleRecognizing(epoch, 'Good morning every', 'en-US');
    expect(clock.pending()).toBe(1);
    clock.advance(400);
    expect(partials()).toHaveLength(3);
    pipeline.handleRecognizing(epoch, 'Good morning everyone', 'en-US');
    pipeline.handleRecognized(epoch, 'Good morning everyone.', 'en-US');
    expect(partials()[2]?.signal.aborted).toBe(true);
    expect(clock.pending()).toBe(0);
    expect(view.status.get(1)).toBe('finalizing');
    expect(view.visible()).toEqual(['早上好']);
    partials()[2]?.onDelta('迟到');
    expect(view.visible()).toEqual(['早上好']);
    clock.advance(2000);
    expect(partials()).toHaveLength(3);
    finals()[0]?.onDelta('大家早上好。');
    expect(view.visible()).toEqual(['早上好']);
    finals()[0]?.resolve({ ok: true });
    await flush();
    expect(view.status.get(1)).toBe('final');
  });

  it('keeps a displayed interim caption as a failed caption when its final translation fails', async () => {
    const { view, pipeline, partials, finals } = setup();
    const epoch = pipeline.beginRun();
    pipeline.handleRecognizing(epoch, 'Hello', 'en-US');
    partials()[0]?.onDelta('你好');
    partials()[0]?.resolve({ ok: true });
    await flush();
    expect(view.visible()).toEqual(['你好']);
    pipeline.handleRecognized(epoch, 'Hello.', 'en-US');
    finals()[0]?.resolve({ ok: false, reason: 'upstream_rejected' });
    await flush();
    expect(view.order).toEqual([1]);
    expect(view.status.get(1)).toBe('failed');
    expect(view.visible()).toEqual(['Hello.']);
  });

  it('starts throttling afresh for the next segment and stops all partial timers on endRun', async () => {
    const { pipeline, partials, clock } = setup();
    const epoch = pipeline.beginRun();
    pipeline.handleRecognizing(epoch, 'One', 'en-US');
    pipeline.handleRecognized(epoch, 'One.', 'en-US');
    pipeline.handleRecognizing(epoch, 'Two', 'en-US');
    expect(partials()).toHaveLength(2);
    clock.advance(100);
    pipeline.handleRecognizing(epoch, 'Two words', 'en-US');
    partials()[1]?.resolve({ ok: true });
    await flush();
    expect(clock.pending()).toBe(1);
    pipeline.endRun();
    expect(clock.pending()).toBe(0);
    clock.advance(1000);
    expect(partials()).toHaveLength(2);
  });
});

/** G4 defect: the final translation used to restart from an empty buffer, so the caption shrank then grew again. */
describe('CaptionPipeline finalization replaces the interim caption in place', () => {
  function lengthHistory(view: FakeView, id: number): number[] {
    const history: number[] = [];
    const setText = view.setText.bind(view);
    view.setText = (segmentId, text) => {
      if (segmentId === id) history.push(text.length);
      setText(segmentId, text);
    };
    return history;
  }

  const finalDeltas = ['我们', '将在', '下午', '三点', '讨论', '下个季度的', '市场', '预算', '和招聘', '计划。'];

  it('never shortens the caption while the final translation streams in', async () => {
    const { view, pipeline, partials, finals } = setup();
    const epoch = pipeline.beginRun();
    pipeline.handleRecognizing(epoch, 'We will discuss the market budget at three', 'en-US');
    partials()[0]?.onDelta('我们将在下午三点讨论市场预算');
    partials()[0]?.resolve({ ok: true });
    await flush();
    expect(view.visible()).toEqual(['我们将在下午三点讨论市场预算']);
    const history = lengthHistory(view, 1);
    pipeline.handleRecognized(epoch, 'We will discuss the market budget and hiring plan at three this afternoon.', 'en-US');
    for (const delta of finalDeltas) finals()[0]?.onDelta(delta);
    finals()[0]?.resolve({ ok: true });
    await flush();

    expect(view.visible()).toEqual([finalDeltas.join('')]);
    expect(view.status.get(1)).toBe('final');
    const interimLength = '我们将在下午三点讨论市场预算'.length;
    for (const [i, length] of history.entries()) {
      expect(length, `write #${i} shrank below the interim caption`).toBeGreaterThanOrEqual(interimLength);
      if (i > 0) expect(length, `write #${i} shorter than the previous one`).toBeGreaterThanOrEqual(history[i - 1] ?? 0);
    }
  });

  it('keeps the interim caption in place while a failed final translation is retried', async () => {
    const { view, pipeline, partials, finals } = setup();
    const epoch = pipeline.beginRun();
    pipeline.handleRecognizing(epoch, 'We will discuss the budget', 'en-US');
    partials()[0]?.onDelta('我们将讨论预算');
    partials()[0]?.resolve({ ok: true });
    await flush();
    const history = lengthHistory(view, 1);
    pipeline.handleRecognized(epoch, 'We will discuss the budget today.', 'en-US');
    finals()[0]?.onDelta('我们');
    finals()[0]?.resolve({ ok: false, reason: 'upstream_unavailable' });
    await flush();
    expect(view.visible()).toEqual(['我们将讨论预算']);
    finals()[1]?.onDelta('我们');
    expect(view.visible()).toEqual(['我们将讨论预算']);
    finals()[1]?.onDelta('今天将讨论预算。');
    finals()[1]?.resolve({ ok: true });
    await flush();
    expect(view.visible()).toEqual(['我们今天将讨论预算。']);
    expect(history.every((length) => length >= '我们将讨论预算'.length)).toBe(true);
  });
});

/** 003: captions only ever show Chinese (TD-305, TD-306, FR-303～FR-311, FR-313). */
describe('CaptionPipeline Chinese-only captions', () => {
  const HANGUL = '안녕하세요 여러분';
  const KANA = 'こんにちは、みなさん';

  async function finalOk(call: Call | undefined, text: string): Promise<void> {
    call?.onDelta(text);
    call?.resolve({ ok: true });
    await flush();
  }

  function startWithInterim(text = '大家好') {
    const ctx = setup();
    const epoch = ctx.pipeline.beginRun();
    ctx.pipeline.handleRecognizing(epoch, '여러분', 'ko-KR');
    ctx.partials()[0]?.onDelta(text);
    ctx.partials()[0]?.resolve({ ok: true });
    return { ...ctx, epoch };
  }

  it('never shows a non-Chinese interim translation, keeps the previous caption and does not resend the same text', async () => {
    const { view, pipeline, partials, clock, epoch } = startWithInterim();
    await flush();
    expect(view.visible()).toEqual(['大家好']);
    clock.advance(600);
    pipeline.handleRecognizing(epoch, '안녕하세요 여러분', 'ko-KR');
    partials()[1]?.onDelta('안녕');
    partials()[1]?.onDelta('하세요');
    expect(view.visible()).toEqual(['大家好']);
    partials()[1]?.resolve({ ok: true });
    await flush();
    expect(view.visible()).toEqual(['大家好']);
    clock.advance(2000);
    pipeline.handleRecognizing(epoch, '안녕하세요 여러분', 'ko-KR');
    expect(partials()).toHaveLength(2);
    expect(partials().some((c) => c.req.retranslate)).toBe(false);
    expect(view.notices.size).toBe(0);

    pipeline.handleRecognizing(epoch, '안녕하세요 여러분 반가워요', 'ko-KR');
    await finalOk(partials()[2], '大家好，很高兴见到你们');
    expect(view.visible()).toEqual(['大家好，很高兴见到你们']);
  });

  it('shows no interim caption at all when the first interim translation is not Chinese', async () => {
    const { view, pipeline, partials } = setup();
    const epoch = pipeline.beginRun();
    pipeline.handleRecognizing(epoch, 'こんにちは', 'ja-JP');
    await finalOk(partials()[0], KANA);
    expect(view.visible()).toEqual([]);
    expect(view.order).toEqual([1]);
  });

  it('retranslates a non-Chinese final translation exactly once, keeping the interim caption, then finalizes the Chinese result', async () => {
    const { view, pipeline, finals, epoch } = startWithInterim();
    await flush();
    pipeline.handleRecognized(epoch, '안녕하세요 여러분.', 'ko-KR');
    expect(finals()[0]?.req).toEqual({ kind: 'final', text: '안녕하세요 여러분.', sourceLanguage: 'ko-KR' });
    await finalOk(finals()[0], HANGUL);
    expect(view.visible()).toEqual(['大家好']);
    expect(view.status.get(1)).toBe('finalizing');
    expect(finals()).toHaveLength(2);
    expect(finals()[1]?.req).toEqual({
      kind: 'final',
      text: '안녕하세요 여러분.',
      sourceLanguage: 'ko-KR',
      retranslate: true,
    });
    finals()[1]?.onDelta('大家');
    expect(view.visible()).toEqual(['大家好']);
    await finalOk(finals()[1], '好。');
    expect(view.visible()).toEqual(['大家好。']);
    expect(view.status.get(1)).toBe('final');
    expect(view.notices.size).toBe(0);
  });

  it('shows the Chinese notice as a final entry when the retranslation is still not Chinese, and keeps translating', async () => {
    const { view, pipeline, finals, unavailable, epoch } = startWithInterim();
    await flush();
    pipeline.handleRecognized(epoch, '안녕하세요.', 'ko-KR');
    await finalOk(finals()[0], HANGUL);
    await finalOk(finals()[1], KANA);
    expect(finals()).toHaveLength(2);
    expect(view.notices.get(1)).toBe(UNTRANSLATED_NOTICE);
    expect(view.text.get(1)).toBe(UNTRANSLATED_NOTICE);
    expect(view.status.get(1)).toBe('final');
    expect(unavailable()).toBe(0);

    pipeline.handleRecognized(epoch, '감사합니다.', 'ko-KR');
    await finalOk(finals()[2], '谢谢。');
    expect(view.visible()).toEqual([UNTRANSLATED_NOTICE, '谢谢。']);
    expect(view.writesAfterFinal).toBe(0);
  });

  it('a notice neither counts as a failed segment nor resets the streak (FR-309)', async () => {
    const { pipeline, t, finals, unavailable } = setup();
    const epoch = pipeline.beginRun();
    const fail = async () => {
      pipeline.handleRecognized(epoch, 'x.', 'ko-KR');
      t.calls[t.calls.length - 1]?.resolve({ ok: false, reason: 'timeout' });
      await flush();
      t.calls[t.calls.length - 1]?.resolve({ ok: false, reason: 'timeout' });
      await flush();
    };
    await fail();
    pipeline.handleRecognized(epoch, '네.', 'ko-KR');
    await finalOk(finals()[finals().length - 1], HANGUL);
    await finalOk(finals()[finals().length - 1], HANGUL);
    await fail();
    expect(unavailable()).toBe(0);
    await fail();
    expect(unavailable()).toBe(1);
  });

  it('handles a failed retranslation request like any failed request: retry once, then keep it as a failed caption and count', async () => {
    const { view, pipeline, finals, sleeps, epoch } = startWithInterim();
    await flush();
    pipeline.handleRecognized(epoch, '안녕하세요.', 'ko-KR');
    await finalOk(finals()[0], HANGUL);
    finals()[1]?.resolve({ ok: false, reason: 'upstream_unavailable' });
    await flush();
    expect(sleeps).toEqual([1000]);
    expect(view.visible()).toEqual(['大家好']);
    expect(finals()[2]?.req.retranslate).toBe(true);
    finals()[2]?.resolve({ ok: false, reason: 'upstream_unavailable' });
    await flush();
    expect(view.order).toEqual([1]);
    expect(view.status.get(1)).toBe('failed');
    expect(view.failed.get(1)).toEqual({ source: '안녕하세요.', language: 'ko-KR' });
    expect(finals()).toHaveLength(3);
    expect(view.notices.size).toBe(0);
  });

  it('a retranslation that streams back Chinese after a request retry still finalizes', async () => {
    const { view, pipeline, finals, epoch } = startWithInterim();
    await flush();
    pipeline.handleRecognized(epoch, '안녕하세요.', 'ko-KR');
    await finalOk(finals()[0], HANGUL);
    finals()[1]?.resolve({ ok: false, reason: 'timeout' });
    await flush();
    await finalOk(finals()[2], '你好。');
    expect(view.visible()).toEqual(['你好。']);
    expect(view.status.get(1)).toBe('final');
    expect(finals().filter((c) => c.req.retranslate)).toHaveLength(2);
  });

  it('stopping during the retranslation discards its result: no final, no notice, caption unchanged', async () => {
    const { view, pipeline, finals, epoch } = startWithInterim();
    await flush();
    pipeline.handleRecognized(epoch, '안녕하세요.', 'ko-KR');
    await finalOk(finals()[0], HANGUL);
    expect(finals()).toHaveLength(2);
    pipeline.endRun();
    expect(finals()[1]?.signal.aborted).toBe(true);
    finals()[1]?.onDelta(KANA);
    await flush();
    expect(view.visible()).toEqual(['大家好']);
    expect(view.status.get(1)).toBe('finalizing');
    expect(view.notices.size).toBe(0);
    expect(finals()).toHaveLength(2);
  });

  it('stopping before a non-Chinese first result arrives sends no retranslation', async () => {
    const { view, pipeline, finals, epoch } = startWithInterim();
    await flush();
    pipeline.handleRecognized(epoch, '안녕하세요.', 'ko-KR');
    finals()[0]?.onDelta(HANGUL);
    pipeline.endRun();
    await flush();
    expect(finals()).toHaveLength(1);
    expect(view.visible()).toEqual(['大家好']);
  });

  it('accepts Chinese with Latin names, digits and shared CJK marks as Chinese', async () => {
    const { view, pipeline, finals } = setup();
    const epoch = pipeline.beginRun();
    pipeline.handleRecognized(epoch, 'iPhone 15・ー', 'ja-JP');
    await finalOk(finals()[0], 'iPhone 15 发布了・真好ー。');
    expect(view.visible()).toEqual(['iPhone 15 发布了・真好ー。']);
    expect(finals()).toHaveLength(1);
  });

  it('treats a translation without any Han character as not Chinese', async () => {
    const { view, pipeline, finals } = setup();
    const epoch = pipeline.beginRun();
    pipeline.handleRecognized(epoch, 'OK!', 'en-US');
    await finalOk(finals()[0], 'OK!');
    expect(finals()).toHaveLength(2);
    await finalOk(finals()[1], '好的！');
    expect(view.visible()).toEqual(['好的！']);
  });
});

/** 012: a sentence whose final translation fails stays in place, showing its recognized text (FR-001～FR-012). */
describe('CaptionPipeline keeps failed sentences as failed captions', () => {
  async function finalOk(call: Call | undefined, text: string): Promise<void> {
    call?.onDelta(text);
    call?.resolve({ ok: true });
    await flush();
  }

  async function failTwice(call: () => Call | undefined, reason: TranslateOutcome & { ok: false }): Promise<void> {
    call()?.resolve(reason);
    await flush();
    call()?.resolve(reason);
    await flush();
  }

  it('U1: keeps the interim caption during the retry wait, then shows the source text in place once the retry fails too', async () => {
    const { view, pipeline, finals, partials } = setup();
    const epoch = pipeline.beginRun();
    pipeline.handleRecognized(epoch, 'First sentence.', 'en-US');
    await finalOk(finals()[0], '第一句。');
    pipeline.handleRecognizing(epoch, 'Second', 'en-US');
    partials()[0]?.onDelta('第二');
    partials()[0]?.resolve({ ok: true });
    await flush();
    pipeline.handleRecognized(epoch, 'Second sentence.', 'en-US');
    finals()[1]?.resolve({ ok: false, reason: 'timeout' });
    await flush();
    expect(finals()).toHaveLength(3);
    expect(view.status.get(2)).toBe('finalizing');
    expect(view.visible()).toEqual(['第一句。', '第二']);
    expect(view.failedWrites).toBe(0);
    finals()[2]?.resolve({ ok: false, reason: 'timeout' });
    await flush();
    expect(view.failedWrites).toBe(1);
    expect(view.failed.get(2)).toEqual({ source: 'Second sentence.', language: 'en-US' });
    expect(view.status.get(2)).toBe('failed');

    pipeline.handleRecognized(epoch, 'Third sentence.', 'en-US');
    await finalOk(finals()[3], '第三句。');
    expect(view.order).toEqual([1, 2, 3]);
    expect(view.visible()).toEqual(['第一句。', 'Second sentence.', '第三句。']);
    expect(view.status.get(3)).toBe('final');
    expect(view.writesAfterFinal).toBe(0);
  });

  it('U1: omits the language when recognition gave none', async () => {
    const { view, pipeline, finals } = setup();
    const epoch = pipeline.beginRun();
    pipeline.handleRecognized(epoch, 'Hello.', 'Unknown');
    await failTwice(() => finals().at(-1), { ok: false, reason: 'upstream_unavailable' });
    expect(view.failed.get(1)).toEqual({ source: 'Hello.', language: undefined });
  });

  it('U2: keeps rejected content at once, without retry, and three rejected sentences do not end the run', async () => {
    const { view, pipeline, finals, unavailable } = setup();
    const epoch = pipeline.beginRun();
    for (let i = 1; i <= 3; i += 1) {
      pipeline.handleRecognized(epoch, `Rejected ${i}.`, 'en-US');
      finals().at(-1)?.resolve({ ok: false, reason: 'upstream_rejected' });
      await flush();
      expect(finals()).toHaveLength(i);
      expect(view.status.get(i)).toBe('failed');
    }
    expect(unavailable()).toBe(0);
    expect(view.visible()).toEqual(['Rejected 1.', 'Rejected 2.', 'Rejected 3.']);
  });

  it('U3: keeps forbidden and invalid requests without retry; forbidden still counts towards unavailability', async () => {
    const { view, pipeline, finals, unavailable } = setup();
    const epoch = pipeline.beginRun();
    pipeline.handleRecognized(epoch, 'Too long.', 'en-US');
    finals()[0]?.resolve({ ok: false, reason: 'invalid_request' });
    await flush();
    expect(finals()).toHaveLength(1);
    expect(view.status.get(1)).toBe('failed');
    for (let i = 0; i < 3; i += 1) {
      pipeline.handleRecognized(epoch, `Forbidden ${i}.`, 'en-US');
      finals().at(-1)?.resolve({ ok: false, reason: 'forbidden' });
      await flush();
    }
    expect(finals()).toHaveLength(4);
    expect([2, 3, 4].map((id) => view.status.get(id))).toEqual(['failed', 'failed', 'failed']);
    expect(unavailable()).toBe(1);
  });

  it('U4: a non-Chinese result whose retranslation fails twice becomes a failed caption (no notice) and counts', async () => {
    const { view, pipeline, finals, unavailable } = setup();
    const epoch = pipeline.beginRun();
    for (let i = 1; i <= 3; i += 1) {
      pipeline.handleRecognized(epoch, `안녕 ${i}.`, 'ko-KR');
      await finalOk(finals().at(-1), '안녕하세요');
      await failTwice(() => finals().at(-1), { ok: false, reason: 'upstream_unavailable' });
      expect(view.failed.get(i)).toEqual({ source: `안녕 ${i}.`, language: 'ko-KR' });
    }
    expect(view.notices.size).toBe(0);
    expect(unavailable()).toBe(1);
  });

  it('U5: three consecutive failed sentences end the run once and all three stay with their own text', async () => {
    const { view, pipeline, finals, unavailable } = setup();
    const epoch = pipeline.beginRun();
    pipeline.handleRecognized(epoch, 'Okay.', 'en-US');
    await finalOk(finals()[0], '好的。');
    for (let i = 1; i <= 3; i += 1) {
      pipeline.handleRecognized(epoch, `Lost ${i}.`, 'en-US');
      await failTwice(() => finals().at(-1), { ok: false, reason: 'upstream_unavailable' });
    }
    expect(unavailable()).toBe(1);
    expect(view.visible()).toEqual(['好的。', 'Lost 1.', 'Lost 2.', 'Lost 3.']);
    expect([2, 3, 4].map((id) => view.status.get(id))).toEqual(['failed', 'failed', 'failed']);
  });

  it('U6: the third network failure on a retry ends the run and that sentence stays as a failed caption', async () => {
    const { view, pipeline, finals, unavailable } = setup();
    const epoch = pipeline.beginRun();
    pipeline.handleRecognized(epoch, 'A.', 'en-US');
    finals()[0]?.resolve({ ok: false, reason: 'network' });
    await flush();
    finals()[1]?.resolve({ ok: false, reason: 'timeout' });
    await flush();
    pipeline.handleRecognized(epoch, 'B.', 'en-US');
    await failTwice(() => finals().at(-1), { ok: false, reason: 'network' });
    expect(unavailable()).toBe(1);
    expect(view.status.get(2)).toBe('failed');
    expect(view.failed.get(2)?.source).toBe('B.');
  });

  it('U6: the third network failure on a first request ends the run and that sentence keeps its interim state', async () => {
    const { view, pipeline, finals, unavailable } = setup();
    const epoch = pipeline.beginRun();
    pipeline.handleRecognized(epoch, 'A.', 'en-US');
    await failTwice(() => finals().at(-1), { ok: false, reason: 'network' });
    expect(view.status.get(1)).toBe('failed');
    pipeline.handleRecognized(epoch, 'B.', 'en-US');
    finals().at(-1)?.resolve({ ok: false, reason: 'network' });
    await flush();
    await flush();
    expect(unavailable()).toBe(1);
    expect(view.status.get(2)).toBe('finalizing');
    expect(view.failed.has(2)).toBe(false);
    expect(finals()).toHaveLength(3);
  });

  it('U7: stopping while the retry is pending keeps the sentence as it was (no failed caption)', async () => {
    const { view, pipeline, finals } = setup();
    const epoch = pipeline.beginRun();
    pipeline.handleRecognized(epoch, 'Hello.', 'en-US');
    finals()[0]?.resolve({ ok: false, reason: 'upstream_unavailable' });
    await flush();
    expect(finals()).toHaveLength(2);
    pipeline.endRun();
    await flush();
    expect(view.failedWrites).toBe(0);
    expect(view.status.get(1)).toBe('finalizing');
  });

  it('U8: a failed caption survives the next run unchanged (not interrupted, not removed)', async () => {
    const { view, pipeline, finals } = setup();
    const first = pipeline.beginRun();
    pipeline.handleRecognized(first, 'Hello.', 'en-US');
    finals()[0]?.resolve({ ok: false, reason: 'upstream_rejected' });
    await flush();
    pipeline.endRun();
    const second = pipeline.beginRun();
    pipeline.handleRecognized(second, 'Again.', 'en-US');
    await finalOk(finals().at(-1), '再来。');
    expect(view.order).toEqual([1, 2]);
    expect(view.status.get(1)).toBe('failed');
    expect(view.visible()).toEqual(['Hello.', '再来。']);
  });

  it('U9: a later non-Chinese sentence still gets the Chinese notice, never its source text', async () => {
    const { view, pipeline, finals } = setup();
    const epoch = pipeline.beginRun();
    pipeline.handleRecognized(epoch, 'Hello.', 'en-US');
    finals()[0]?.resolve({ ok: false, reason: 'upstream_rejected' });
    await flush();
    pipeline.handleRecognized(epoch, '네.', 'ko-KR');
    await finalOk(finals().at(-1), '네');
    await finalOk(finals().at(-1), '네');
    expect(view.failed.has(2)).toBe(false);
    expect(view.notices.get(2)).toBe(UNTRANSLATED_NOTICE);
    expect(view.visible()).toEqual(['Hello.', UNTRANSLATED_NOTICE]);
  });
});

describe('CaptionPipeline hands the source language to the transcript (015 TD-1501, TD-1502)', () => {
  async function finalOk(call: Call | undefined, text: string): Promise<void> {
    call?.onDelta(text);
    call?.resolve({ ok: true });
    await flush();
  }

  it('passes the language of the final translation request with the final status', async () => {
    const { view, pipeline, finals } = setup();
    const epoch = pipeline.beginRun();
    pipeline.handleRecognizing(epoch, '来年の夏', 'ja-JP');
    pipeline.handleRecognized(epoch, '来年の夏、北海道へ行きます。', 'ja-JP');
    await finalOk(finals()[0], '明年夏天去北海道。');
    expect(finals()[0]?.req.sourceLanguage).toBe('ja-JP');
    expect(view.statusCall(1, 'final')).toEqual([1, 'final', 'ja-JP']);
  });

  it('uses the language last given while recognizing when the final result gives none (A-3)', async () => {
    const { view, pipeline, finals } = setup();
    const epoch = pipeline.beginRun();
    pipeline.handleRecognizing(epoch, '来年の夏', 'ja-JP');
    pipeline.handleRecognized(epoch, '来年の夏、北海道へ行きます。', undefined);
    await finalOk(finals()[0], '明年夏天去北海道。');
    expect(finals()[0]?.req.sourceLanguage).toBe('ja-JP');
    expect(view.statusCall(1, 'final')).toEqual([1, 'final', 'ja-JP']);
  });

  it('passes undefined when recognition gave no usable language code', async () => {
    const { view, pipeline, finals } = setup();
    const epoch = pipeline.beginRun();
    pipeline.handleRecognized(epoch, 'Hello.', 'Unknown');
    await finalOk(finals()[0], '你好。');
    expect(view.statusCall(1, 'final')).toEqual([1, 'final', undefined]);
  });

  it('passes the language of the last final request with the failed status', async () => {
    const { view, pipeline, finals } = setup();
    const epoch = pipeline.beginRun();
    pipeline.handleRecognized(epoch, '기차가 늦게 도착했어요.', 'ko-KR');
    finals()[0]?.resolve({ ok: false, reason: 'upstream_unavailable' });
    await flush();
    finals()[1]?.resolve({ ok: false, reason: 'upstream_unavailable' });
    await flush();
    expect(finals()).toHaveLength(2);
    expect(view.statusCall(1, 'failed')).toEqual([1, 'failed', finals().at(-1)?.req.sourceLanguage]);
    expect(view.statusCall(1, 'failed')?.[2]).toBe('ko-KR');
  });

  it('passes undefined with the failed status when recognition gave no language', async () => {
    const { view, pipeline, finals } = setup();
    const epoch = pipeline.beginRun();
    pipeline.handleRecognized(epoch, 'Hello.', undefined);
    finals()[0]?.resolve({ ok: false, reason: 'upstream_rejected' });
    await flush();
    expect(view.statusCall(1, 'failed')).toEqual([1, 'failed', undefined]);
  });

  it('also passes the language with the final status of a notice entry (not exported anyway)', async () => {
    const { view, pipeline, finals } = setup();
    const epoch = pipeline.beginRun();
    pipeline.handleRecognized(epoch, '안녕하세요.', 'ko-KR');
    await finalOk(finals()[0], '안녕하세요.');
    await finalOk(finals()[1], 'こんにちは。');
    expect(view.notices.get(1)).toBe(UNTRANSLATED_NOTICE);
    expect(view.statusCall(1, 'final')).toEqual([1, 'final', 'ko-KR']);
  });

  it('passes no language with any other status', async () => {
    const { view, pipeline, finals } = setup();
    const epoch = pipeline.beginRun();
    pipeline.handleRecognizing(epoch, 'Hello', 'en-US');
    pipeline.handleRecognized(epoch, 'Hello.', 'en-US');
    await finalOk(finals()[0], '你好。');
    pipeline.handleRecognizing(epoch, 'Again', 'en-US');
    pipeline.endRun();
    pipeline.beginRun();
    const others = view.statusCalls.filter((call) => call[1] !== 'final' && call[1] !== 'failed');
    expect(others.length).toBeGreaterThan(0);
    for (const call of others) expect(call).toHaveLength(2);
  });
});
