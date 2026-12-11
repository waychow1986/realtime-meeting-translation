import { describe, expect, it } from 'vitest';
import type { CaptionView, SegmentStatus } from '../../src/web/captionPipeline.js';
import { CaptionTranscript, type TranscriptEntry } from '../../src/web/captionTranscript.js';

type Call = [string, ...unknown[]];

class RecordingView implements CaptionView {
  readonly calls: Call[] = [];
  append(id: number): void {
    this.calls.push(['append', id]);
  }
  setText(id: number, text: string): void {
    this.calls.push(['setText', id, text]);
  }
  setNotice(id: number, text: string): void {
    this.calls.push(['setNotice', id, text]);
  }
  setFailed(id: number, sourceText: string, sourceLanguage?: string): void {
    this.calls.push(['setFailed', id, sourceText, sourceLanguage]);
  }
  /** Records exactly the arguments received, so a forwarded source language would show up (015 TD-1502). */
  setStatus(...args: [id: number, status: SegmentStatus, sourceLanguage?: string]): void {
    this.calls.push(['setStatus', ...args]);
  }
  remove(id: number): void {
    this.calls.push(['remove', id]);
  }
}

function clock(start: number): { now: () => number; set: (value: number) => void } {
  let value = start;
  return { now: () => value, set: (next) => (value = next) };
}

describe('CaptionTranscript', () => {
  it('forwards every call to the inner view unchanged and in order', () => {
    const inner = new RecordingView();
    const transcript = new CaptionTranscript(inner, () => 0);
    transcript.append(1);
    transcript.setText(1, '你好');
    transcript.setStatus(1, 'finalizing');
    transcript.setNotice(1, '（此句未能翻译成中文）');
    transcript.setStatus(1, 'final');
    transcript.remove(1);
    expect(inner.calls).toEqual([
      ['append', 1],
      ['setText', 1, '你好'],
      ['setStatus', 1, 'finalizing'],
      ['setNotice', 1, '（此句未能翻译成中文）'],
      ['setStatus', 1, 'final'],
      ['remove', 1],
    ]);
  });

  it('records a Chinese final caption with the exact page text and the time it became final', () => {
    const time = clock(1000);
    const transcript = new CaptionTranscript(new RecordingView(), time.now);
    transcript.append(1);
    transcript.setText(1, '我们下午三点');
    time.set(2000);
    transcript.setText(1, '我们下午三点开始讨论预算。');
    transcript.setStatus(1, 'finalizing');
    expect(transcript.count()).toBe(0);
    time.set(3500);
    transcript.setStatus(1, 'final');
    expect(transcript.entries()).toEqual([{ id: 1, kind: 'caption', text: '我们下午三点开始讨论预算。', finalizedAt: 3500 }]);
    expect(transcript.count()).toBe(1);
  });

  it('does not record interim, interrupted, removed or notice entries', () => {
    const transcript = new CaptionTranscript(new RecordingView(), () => 0);
    transcript.append(1);
    transcript.setText(1, '临时字幕');
    transcript.append(2);
    transcript.setText(2, '被中断的字幕');
    transcript.setStatus(2, 'interrupted');
    transcript.append(3);
    transcript.setText(3, '被删除的字幕');
    transcript.remove(3);
    transcript.append(4);
    transcript.setText(4, '안녕하세요');
    transcript.setNotice(4, '（此句未能翻译成中文）');
    transcript.setStatus(4, 'final');
    transcript.append(5);
    transcript.setStatus(5, 'final');
    expect(transcript.count()).toBe(0);
    expect(transcript.entries()).toEqual([]);
  });

  it('keeps entries in page (id) order even when they become final out of order, and records each id once', () => {
    const time = clock(0);
    const transcript = new CaptionTranscript(new RecordingView(), time.now);
    transcript.append(1);
    transcript.append(2);
    transcript.setText(1, '第一句');
    transcript.setText(2, '第二句');
    time.set(200);
    transcript.setStatus(2, 'final');
    time.set(900);
    transcript.setStatus(1, 'final');
    transcript.setStatus(1, 'final');
    expect(transcript.entries()).toEqual([
      { id: 1, kind: 'caption', text: '第一句', finalizedAt: 900 },
      { id: 2, kind: 'caption', text: '第二句', finalizedAt: 200 },
    ]);
  });

  it('notifies listeners once per new final entry, after the inner view shows it as final', () => {
    const inner = new RecordingView();
    const transcript = new CaptionTranscript(inner, () => 0);
    const seen: Array<[number, Call | undefined]> = [];
    transcript.onChange(() => seen.push([transcript.count(), inner.calls.at(-1)]));
    transcript.append(1);
    transcript.setText(1, '一');
    transcript.setStatus(1, 'finalizing');
    transcript.setStatus(1, 'final');
    transcript.append(2);
    transcript.setNotice(2, '（此句未能翻译成中文）');
    transcript.setStatus(2, 'final');
    expect(seen).toEqual([[1, ['setStatus', 1, 'final']]]);
  });

  it('returns a copy so callers cannot change the record, and is not cleared by reading', () => {
    const transcript = new CaptionTranscript(new RecordingView(), () => 5);
    transcript.append(1);
    transcript.setText(1, '一');
    transcript.setStatus(1, 'final');
    const first = transcript.entries() as TranscriptEntry[];
    first.pop();
    expect(transcript.entries()).toHaveLength(1);
  });

  it('forwards setFailed to the inner view before recording anything', () => {
    const inner = new RecordingView();
    const transcript = new CaptionTranscript(inner, () => 0);
    transcript.append(1);
    transcript.setFailed(1, 'Hello there.', 'en-US');
    transcript.setStatus(1, 'failed');
    expect(inner.calls).toEqual([
      ['append', 1],
      ['setFailed', 1, 'Hello there.', 'en-US'],
      ['setStatus', 1, 'failed'],
    ]);
  });

  it('records a failed sentence with its source text and the time it was judged failed (012 FR-014, FR-015)', () => {
    const time = clock(1000);
    const transcript = new CaptionTranscript(new RecordingView(), time.now);
    transcript.append(1);
    transcript.setText(1, '临时译文');
    transcript.setStatus(1, 'finalizing');
    time.set(2000);
    transcript.setFailed(1, 'We will discuss the budget.', 'en-US');
    expect(transcript.count()).toBe(0);
    time.set(2500);
    transcript.setStatus(1, 'failed');
    expect(transcript.entries()).toEqual([
      { id: 1, kind: 'failed', text: 'We will discuss the budget.', finalizedAt: 2500 },
    ]);
  });

  it('orders failed sentences with Chinese finals by page order, counts them and notifies listeners', () => {
    const time = clock(0);
    const inner = new RecordingView();
    const transcript = new CaptionTranscript(inner, time.now);
    const seen: Array<[number, Call | undefined]> = [];
    transcript.onChange(() => seen.push([transcript.count(), inner.calls.at(-1)]));
    transcript.append(1);
    transcript.append(2);
    transcript.append(3);
    transcript.setText(1, '第一句。');
    transcript.setText(3, '第三句。');
    time.set(100);
    transcript.setStatus(1, 'final');
    time.set(200);
    transcript.setStatus(3, 'final');
    time.set(300);
    transcript.setFailed(2, 'Second.');
    transcript.setStatus(2, 'failed');
    expect(transcript.entries()).toEqual([
      { id: 1, kind: 'caption', text: '第一句。', finalizedAt: 100 },
      { id: 2, kind: 'failed', text: 'Second.', finalizedAt: 300 },
      { id: 3, kind: 'caption', text: '第三句。', finalizedAt: 200 },
    ]);
    expect(transcript.count()).toBe(3);
    expect(seen).toEqual([
      [1, ['setStatus', 1, 'final']],
      [2, ['setStatus', 3, 'final']],
      [3, ['setStatus', 2, 'failed']],
    ]);
  });

  it('records a failed sentence only once, and still ignores notices, removed and interrupted entries', () => {
    const transcript = new CaptionTranscript(new RecordingView(), () => 0);
    transcript.append(1);
    transcript.setFailed(1, 'Once.');
    transcript.setStatus(1, 'failed');
    transcript.setStatus(1, 'failed');
    transcript.append(2);
    transcript.setNotice(2, '（此句未能翻译成中文）');
    transcript.setStatus(2, 'final');
    transcript.append(3);
    transcript.setText(3, '被删除');
    transcript.remove(3);
    transcript.append(4);
    transcript.setText(4, '被中断');
    transcript.setStatus(4, 'interrupted');
    expect(transcript.entries()).toEqual([{ id: 1, kind: 'failed', text: 'Once.', finalizedAt: 0 }]);
  });

  describe('source language (015 TD-1502)', () => {
    it('records the language passed with the final status of a Chinese caption', () => {
      const transcript = new CaptionTranscript(new RecordingView(), () => 7);
      transcript.append(1);
      transcript.setText(1, '明年夏天去北海道。');
      transcript.setStatus(1, 'finalizing');
      transcript.setStatus(1, 'final', 'ja-JP');
      expect(transcript.entries()).toEqual([
        { id: 1, kind: 'caption', text: '明年夏天去北海道。', finalizedAt: 7, sourceLanguage: 'ja-JP' },
      ]);
    });

    it('records the language passed with the failed status of a failed sentence', () => {
      const transcript = new CaptionTranscript(new RecordingView(), () => 7);
      transcript.append(1);
      transcript.setFailed(1, '기차가 늦게 도착했어요.', 'ko-KR');
      transcript.setStatus(1, 'failed', 'ko-KR');
      expect(transcript.entries()).toEqual([
        { id: 1, kind: 'failed', text: '기차가 늦게 도착했어요.', finalizedAt: 7, sourceLanguage: 'ko-KR' },
      ]);
    });

    it('leaves the field out when no language is passed', () => {
      const transcript = new CaptionTranscript(new RecordingView(), () => 7);
      transcript.append(1);
      transcript.setText(1, '一');
      transcript.setStatus(1, 'final', undefined);
      transcript.append(2);
      transcript.setFailed(2, 'Two.');
      transcript.setStatus(2, 'failed');
      const entries = transcript.entries();
      expect(entries).toHaveLength(2);
      for (const entry of entries) expect(Object.hasOwn(entry, 'sourceLanguage')).toBe(false);
    });

    it('never forwards the language to the inner view, so the page and the mini window cannot show it (FR-009)', () => {
      const inner = new RecordingView();
      const transcript = new CaptionTranscript(inner, () => 0);
      transcript.append(1);
      transcript.setText(1, '一');
      transcript.setStatus(1, 'final', 'en-US');
      transcript.append(2);
      transcript.setFailed(2, 'Two.', 'ja-JP');
      transcript.setStatus(2, 'failed', 'ja-JP');
      const statusCalls = inner.calls.filter((call) => call[0] === 'setStatus');
      expect(statusCalls).toEqual([
        ['setStatus', 1, 'final'],
        ['setStatus', 2, 'failed'],
      ]);
    });
  });
});
