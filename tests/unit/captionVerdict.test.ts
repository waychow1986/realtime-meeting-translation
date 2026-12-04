import { describe, expect, it } from 'vitest';
import {
  EXPORT_FAILED_PREFIX,
  FAILED_LABEL,
  isMarkedFailed,
  judgeCaptions,
  judgeExport,
  judgeMeaning,
  judgeOrder,
  judgePip,
  settledSlots,
  unexplainedSourceWindows,
  type ShownRow,
  type TimelineEvent,
  type VerdictInput,
  type Violation,
} from '../e2e/captionVerdict.js';

/**
 * Feature 013 (plan §7.1, U-1～U-15): the shared verdict of the “only Chinese captions” checks, fed with timelines and
 * rows shaped like the real page (failed row text = label + recognized text). Every source text below is something a
 * violation record must never contain (U-10).
 */

const KO = ['비가 너무 많이 와요.', '기차가 늦었어요.', '내일 만나요.', '카페에 가요.', '걱정하지 마세요.', '고마워요.'];
const ZH = ['雨下得很大。', '火车晚点了。', '明天见。', '去咖啡馆吧。', '别担心。', '谢谢你。'];
const HANGUL_OR_KANA = /[\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const isSourceTrace = (text: string) => HANGUL_OR_KANA.test(text) || KO.includes(text.trim());

/** Every text that went into an input of the case; collected so U-10 can check no violation carries one. */
const seenTexts = new Set<string>();
const allViolations: Violation[] = [];

function remember<T extends Violation[]>(violations: T): T {
  allViolations.push(...violations);
  return violations;
}

function failedText(source: string): string {
  return `${FAILED_LABEL}${source}`;
}

interface Entry {
  /** Timeline events of this entry, in order: [status, text, kind?, atOffset?]. */
  events: [string, string, string?, number?][];
}

/**
 * Builds a timeline and the final main-page rows from per-entry events. Entry k gets index k and id `s${k}`; the
 * events of entry k happen at 10 000·(k+1) + offset ms.
 */
function build(entries: Entry[]): { timeline: TimelineEvent[]; rows: ShownRow[] } {
  const timeline: TimelineEvent[] = [];
  const rows: ShownRow[] = [];
  entries.forEach((entry, index) => {
    entry.events.forEach(([status, text, kind = '', offset = 0], n) => {
      seenTexts.add(text);
      timeline.push({ at: 10_000 * (index + 1) + offset + n, index, id: `s${index}`, status, kind, text });
    });
    const [status, text, kind = ''] = entry.events[entry.events.length - 1]!;
    if (!text.trim()) return;
    const failed = status === 'failed' && text.startsWith(FAILED_LABEL);
    rows.push({
      id: `s${index}`,
      status,
      kind,
      text,
      label: failed ? FAILED_LABEL : null,
      source: failed ? text.slice(FAILED_LABEL.length) : null,
    });
  });
  timeline.sort((a, b) => a.at - b.at);
  return { timeline, rows };
}

/** A normal Chinese sentence: interim → finalizing → final. */
function chinese(k: number): Entry {
  return { events: [['interim', ZH[k]!.slice(0, 2)], ['finalizing', ZH[k]!], ['final', ZH[k]!]] };
}

/** A sentence whose final translation failed: interim Chinese, then the marked failed row with its source text. */
function failed(k: number, source = KO[k]!, offset = 5_000): Entry {
  return { events: [['interim', ZH[k]!.slice(0, 2)], ['finalizing', ZH[k]!], ['failed', failedText(source), '', offset]] };
}

function six(replace: Record<number, Entry> = {}): Entry[] {
  return [0, 1, 2, 3, 4, 5].map((k) => replace[k] ?? chinese(k));
}

function judge(entries: Entry[], extra: Partial<VerdictInput> = {}): Violation[] {
  const { timeline, rows } = build(entries);
  return remember(judgeCaptions({ sentenceCount: 6, examined: [], timeline, rows, isSourceTrace, ...extra }));
}

describe('isMarkedFailed / settledSlots', () => {
  it('only a failed entry carrying the label is a marked failed sentence', () => {
    expect(isMarkedFailed({ status: 'failed', text: failedText(KO[0]!) })).toBe(true);
    expect(isMarkedFailed({ status: 'failed', text: failedText(KO[0]!), label: FAILED_LABEL })).toBe(true);
    expect(isMarkedFailed({ status: 'failed', text: KO[0]!, label: null })).toBe(false);
    expect(isMarkedFailed({ status: 'failed', text: KO[0]! })).toBe(false);
    expect(isMarkedFailed({ status: 'final', text: failedText(KO[0]!) })).toBe(false);
    expect(isMarkedFailed({ status: 'interrupted', text: failedText(KO[0]!) })).toBe(false);
  });

  it('U-3 slots: Chinese finals, notices and marked failed rows in page order, nothing else', () => {
    const { rows } = build(six({ 2: failed(2), 4: { events: [['final', '（此句未能翻译成中文）', 'notice']] } }));
    rows.push({ id: 'x', status: 'interim', kind: '', text: '临时', label: null, source: null });
    rows.push({ id: 'y', status: 'failed', kind: '', text: KO[5]!, label: null, source: null });
    expect(settledSlots(rows).map((slot) => [slot.sentence, slot.kind, slot.id])).toEqual([
      [1, 'final', 's0'],
      [2, 'final', 's1'],
      [3, 'failed', 's2'],
      [4, 'final', 's3'],
      [5, 'notice', 's4'],
      [6, 'final', 's5'],
    ]);
    expect(settledSlots(rows)[2]!.text).toBe('');
  });
});

describe('judgeCaptions', () => {
  it('U-1 six Chinese finals, no failure: no violation', () => {
    expect(judge(six())).toEqual([]);
  });

  it('U-2 no failure: a non-Chinese final, a final equal to the source, a kana interim are reported as before', () => {
    expect(judge(six({ 2: { events: [['final', KO[2]!]] } }))).toEqual([
      { rule: 'non-chinese-final', sentence: 3 },
      { rule: 'source-trace', where: 'main', entry: 2, status: 'final' },
    ]);
    expect(judge(six({ 1: { events: [['interim', 'これは'], ['final', ZH[1]!]] } }))).toEqual([
      { rule: 'source-trace', where: 'main', entry: 1, status: 'interim' },
    ]);
    // Same as before for a Latin-only final: not Chinese.
    expect(judge(six({ 0: { events: [['final', 'It rained a lot.']] } }))).toEqual([{ rule: 'non-chinese-final', sentence: 1 }]);
  });

  it('U-3 one marked failed sentence (Hangul, equal to the source sentence): exempt, counted as its sentence', () => {
    expect(judge(six({ 2: failed(2) }))).toEqual([]);
    expect(judge(six({ 2: failed(2) }), { examined: [1] })).toEqual([]);
  });

  it('U-4 the interim shown before the failure still follows the interim rule', () => {
    const entry: Entry = { events: [['interim', '비가'], ['finalizing', ZH[2]!], ['failed', failedText(KO[2]!)]] };
    expect(judge(six({ 2: entry }))).toEqual([{ rule: 'source-trace', where: 'main', entry: 2, status: 'interim' }]);
  });

  it('U-5 the examined sentence became the failed sentence', () => {
    expect(judge(six({ 2: failed(2) }), { examined: [3] })).toEqual([{ rule: 'examined-failed', sentence: 3 }]);
    for (const examined of [2, 3, 4]) {
      expect(judge(six({ [examined - 1]: failed(examined - 1) }), { examined: [2, 3, 4] })).toEqual([
        { rule: 'examined-failed', sentence: examined },
      ]);
    }
    expect(judge(six({ 0: failed(0) }), { examined: [1] })).toEqual([{ rule: 'examined-failed', sentence: 1 }]);
  });

  it('U-6 two marked failed sentences, neither examined', () => {
    expect(judge(six({ 1: failed(1), 4: failed(4) }))).toEqual([{ rule: 'failed-limit', failed: 2 }]);
    expect(judge(six({ 0: failed(0), 1: failed(1), 4: failed(4) }))).toEqual([{ rule: 'failed-limit', failed: 3 }]);
  });

  it('U-7 Chinese finals + failed ≠ sentence count', () => {
    const five = six({ 2: failed(2) }).slice(0, 5);
    expect(judge(five)).toEqual([{ rule: 'count', expected: 6, finals: 4, notices: 0, failed: 1 }]);
    const seven = [...six({ 2: failed(2) }), chinese(5)];
    expect(judge(seven)).toEqual([{ rule: 'count', expected: 6, finals: 6, notices: 0, failed: 1 }]);
    // The same sentence twice: once Chinese final, once failed.
    const twice = [...six().slice(0, 3), failed(2), ...six().slice(3)];
    expect(judge(twice)).toEqual([{ rule: 'count', expected: 6, finals: 6, notices: 0, failed: 1 }]);
  });

  it('U-9 source text shown without the failed label is never exempt', () => {
    expect(judge(six({ 2: { events: [['finalizing', ZH[2]!], ['failed', KO[2]!]] } }))).toEqual([
      { rule: 'count', expected: 6, finals: 5, notices: 0, failed: 0 },
      { rule: 'source-trace', where: 'main', entry: 2, status: 'failed' },
    ]);
    expect(judge(six({ 3: { events: [['interim', ZH[3]!], ['interrupted', KO[3]!]] } }))).toEqual([
      { rule: 'count', expected: 6, finals: 5, notices: 0, failed: 0 },
      { rule: 'source-trace', where: 'main', entry: 3, status: 'interrupted' },
    ]);
    expect(judge(six({ 4: { events: [['final', KO[4]!, 'notice']] } }))).toEqual([
      { rule: 'source-trace', where: 'main', entry: 4, status: 'final' },
    ]);
    // A label-like text on a non-failed status is not a marked failed sentence either.
    expect(judge(six({ 1: { events: [['final', failedText(KO[1]!)]] } }))).toEqual([
      { rule: 'non-chinese-final', sentence: 2 },
      { rule: 'source-trace', where: 'main', entry: 1, status: 'final' },
    ]);
  });

  it('a custom Chinese-final rule replaces the default one', () => {
    expect(judge(six(), { isChineseFinal: (text) => text !== ZH[5] })).toEqual([{ rule: 'non-chinese-final', sentence: 6 }]);
  });

  const sentenceEndsAt = [0, 1, 2, 3, 4, 5].map((k) => 10_000 * (k + 1));

  it('U-12 timing: the failed state within 30 s after the sentence ended passes, later is reported', () => {
    const timing = { sentenceEndsAt, limitMs: 30_000 };
    expect(judge(six({ 2: failed(2, KO[2], 29_000) }), { timing })).toEqual([]);
    expect(judge(six({ 2: failed(2, KO[2], 31_000) }), { timing })).toEqual([
      { rule: 'failed-late', sentence: 3, lateByMs: 1_002 },
    ]);
  });

  it('U-12b timing: a failed sentence without a marked-failed event or without a sentence end is reported', () => {
    // The row is marked failed but the timeline never recorded the marked-failed state of that entry.
    const { timeline, rows } = build(six({ 2: failed(2) }));
    const withoutEvent = timeline.filter((event) => !(event.id === 's2' && event.status === 'failed'));
    expect(
      remember(judgeCaptions({ sentenceCount: 6, examined: [], timeline: withoutEvent, rows, isSourceTrace, timing: { sentenceEndsAt, limitMs: 30_000 } })),
    ).toEqual([{ rule: 'failed-untimed', sentence: 3, reason: 'no-failed-event' }]);
    // The sentence end of the failed sentence is unknown.
    expect(judge(six({ 2: failed(2) }), { timing: { sentenceEndsAt: sentenceEndsAt.slice(0, 2), limitMs: 30_000 } })).toEqual([
      { rule: 'failed-untimed', sentence: 3, reason: 'no-sentence-end' },
    ]);
  });

  it('U-13 stability: any change after the failed state is reported', () => {
    const changed: Entry = { events: [...failed(2).events, ['final', ZH[2]!, '', 6_000]] };
    expect(judge(six({ 2: changed }), { stability: true })).toEqual([{ rule: 'failed-changed', sentence: 3, changes: 1 }]);
    const textChanged: Entry = { events: [...failed(2).events, ['failed', failedText(KO[3]!), '', 6_000]] };
    expect(judge(six({ 2: textChanged }), { stability: true })).toEqual([{ rule: 'failed-changed', sentence: 3, changes: 1 }]);
    // Without the stability option the change is not judged here.
    expect(judge(six({ 2: textChanged }))).toEqual([]);
    expect(judge(six({ 2: failed(2) }), { stability: true })).toEqual([]);
  });
});

describe('judgeOrder', () => {
  const anchors = [/雨/, /火车/, /明天/, /咖啡/, /担心/, /谢谢/];

  it('U-8 anchors in their own place; the failed sentence has none', () => {
    const { rows } = build(six({ 2: failed(2) }));
    expect(remember(judgeOrder(settledSlots(rows), anchors))).toEqual([]);
    const { rows: plain } = build(six());
    expect(remember(judgeOrder(settledSlots(plain), anchors))).toEqual([]);
  });

  it('U-8 the failed sentence sits at 3 but sentence 3 shows up at 4; Chinese finals out of order', () => {
    const misplaced = six({ 2: failed(3) });
    misplaced[3] = chinese(2);
    const { rows } = build(misplaced);
    expect(remember(judgeOrder(settledSlots(rows), anchors))).toEqual([
      { rule: 'order', sentence: 3, positions: [4] },
      { rule: 'order', sentence: 4, positions: [] },
    ]);
    const swapped = six();
    [swapped[0], swapped[1]] = [swapped[1]!, swapped[0]!];
    const { rows: swappedRows } = build(swapped);
    expect(remember(judgeOrder(settledSlots(swappedRows), anchors))).toEqual([
      { rule: 'order', sentence: 1, positions: [2] },
      { rule: 'order', sentence: 2, positions: [1] },
    ]);
  });
});

describe('judgeMeaning', () => {
  it('judges Chinese finals only, each against its own sentence', () => {
    const { rows } = build(six({ 2: failed(2) }));
    const checked: number[] = [];
    const violations = remember(
      judgeMeaning(settledSlots(rows), (text, sentence) => {
        checked.push(sentence);
        return sentence === 5 && text === ZH[4] ? ['key-point'] : [];
      }),
    );
    expect(checked).toEqual([1, 2, 4, 5, 6]);
    expect(violations).toEqual([{ rule: 'meaning', sentence: 5, check: 'key-point' }]);
  });
});

type PipRow = [string, string, string, string];

function sample(at: number, rows: ShownRow[], pip?: PipRow[]): { at: number; main: string[][]; pip: string[][] } {
  const main: PipRow[] = rows.map((row) => [row.id, row.status, row.text, row.kind]);
  return { at, main, pip: pip ?? main.map((row) => [...row] as PipRow) };
}

describe('judgePip', () => {
  const input = { sentenceCount: 6, isSourceTrace };

  it('U-11 identical to the main page with one marked failed sentence: no violation', () => {
    const { rows } = build(six({ 2: failed(2) }));
    expect(remember(judgePip([sample(5, rows.slice(0, 2)), sample(10, rows)], 0, input))).toEqual([]);
  });

  it('U-11 samples before the window opened are ignored; differing samples are counted', () => {
    const { rows } = build(six());
    const differing = sample(20, rows, rows.slice(0, 5).map((row) => [row.id, row.status, row.text, row.kind]));
    expect(remember(judgePip([sample(1, rows, []), sample(10, rows), differing, sample(30, rows)], 5, input))).toEqual([
      { rule: 'pip-mismatch', samples: 1 },
    ]);
  });

  it('U-11 unmarked source text in the caption window is reported with its row', () => {
    const { rows } = build(six());
    const pip: PipRow[] = rows.map((row) => [row.id, row.status, row.text, row.kind]);
    pip[3] = [pip[3]![0], 'final', KO[3]!, ''];
    expect(remember(judgePip([sample(10, rows, pip), sample(11, rows, pip)], 0, input))).toEqual([
      { rule: 'pip-mismatch', samples: 2 },
      { rule: 'source-trace', where: 'pip', entry: 4, status: 'final' },
      { rule: 'non-chinese-final', sentence: 4 },
    ]);
  });

  it('U-11 the last caption-window sample holds fewer settled entries than sentences', () => {
    const { rows } = build(six({ 2: failed(2) }));
    expect(remember(judgePip([sample(10, rows.slice(0, 5))], 0, input))).toEqual([
      { rule: 'count', expected: 6, finals: 4, notices: 0, failed: 1 },
    ]);
  });
});

describe('judgeExport', () => {
  const { rows } = build(six({ 2: failed(2) }));
  const lines = rows.map((row) => (row.status === 'failed' ? `${EXPORT_FAILED_PREFIX}${row.source}` : row.text));
  lines.forEach((line) => seenTexts.add(line));

  it('U-14 the export matches the page, including the failed sentence line', () => {
    expect(remember(judgeExport(lines, rows))).toEqual([]);
    const { rows: plain } = build(six());
    expect(remember(judgeExport([...ZH], plain))).toEqual([]);
  });

  it('U-14 notices are not exported; line breaks are written as one space', () => {
    const withNotice = [...rows, { id: 'n', status: 'final', kind: 'notice', text: '（此句未能翻译成中文）', label: null, source: null }];
    expect(remember(judgeExport(lines, withNotice))).toEqual([]);
    const broken = rows.map((row, i) => (i === 0 ? { ...row, text: '雨下得\n很大。' } : row));
    expect(remember(judgeExport(['雨下得 很大。', ...lines.slice(1)], broken))).toEqual([]);
  });

  it('U-14 missing, extra, misplaced, unknown failed lines and different Chinese lines are reported by line number', () => {
    expect(remember(judgeExport(lines.filter((_, i) => i !== 2), rows))).toEqual([
      { rule: 'export', line: 3, expected: 'failed', actual: 'final' },
      { rule: 'export', line: 4, expected: 'final', actual: 'different' },
      { rule: 'export', line: 5, expected: 'final', actual: 'different' },
      { rule: 'export', line: 6, expected: 'final', actual: 'missing' },
    ]);
    expect(remember(judgeExport([...lines, ZH[5]!], rows))).toEqual([{ rule: 'export', line: 7, expected: 'none', actual: 'final' }]);
    const swapped = [...lines];
    [swapped[2], swapped[3]] = [swapped[3]!, swapped[2]!];
    expect(remember(judgeExport(swapped, rows))).toEqual([
      { rule: 'export', line: 3, expected: 'failed', actual: 'final' },
      { rule: 'export', line: 4, expected: 'final', actual: 'failed' },
    ]);
    const { rows: plain } = build(six());
    const unknown = [...ZH];
    unknown[1] = `${EXPORT_FAILED_PREFIX}${KO[1]}`;
    expect(remember(judgeExport(unknown, plain))).toEqual([{ rule: 'export', line: 2, expected: 'final', actual: 'failed' }]);
    const other = [...lines];
    other[3] = '完全不同。';
    seenTexts.add(other[3]);
    expect(remember(judgeExport(other, rows))).toEqual([{ rule: 'export', line: 4, expected: 'final', actual: 'different' }]);
    const wrongSource = [...lines];
    wrongSource[2] = `${EXPORT_FAILED_PREFIX}${KO[4]}`;
    expect(remember(judgeExport(wrongSource, rows))).toEqual([{ rule: 'export', line: 3, expected: 'failed', actual: 'different' }]);
  });
});

describe('unexplainedSourceWindows', () => {
  const sentences = ['Our team finished the third quarter report yesterday.', 'Michael will send it today.'];
  sentences.forEach((sentence) => seenTexts.add(sentence));

  it('U-15 four-word windows only inside the failed sentence source are explained', () => {
    const page = `会议字幕\n我们的团队昨天完成了报告。\n⚠ 这句没能翻译${sentences[0]}\n迈克尔今天发送。`;
    expect(unexplainedSourceWindows(page, [sentences[0]!], sentences, 4)).toBe(0);
    expect(unexplainedSourceWindows('我们的团队。迈克尔今天发送。', [], sentences, 4)).toBe(0);
  });

  it('U-15 a window shown outside the failed source too is counted', () => {
    const page = `⚠ 这句没能翻译${sentences[0]}\n团队 the third quarter report 已完成`;
    expect(unexplainedSourceWindows(page, [sentences[0]!], sentences, 4)).toBe(1);
    expect(unexplainedSourceWindows(`Michael will send it`, [], sentences, 4)).toBe(1);
  });
});

describe('U-10 violation records', () => {
  it('carry counts and positions only, never a caption, source or export text', () => {
    expect(allViolations.length).toBeGreaterThan(20);
    const serialized = JSON.stringify(allViolations);
    for (const text of [...seenTexts, ...KO, ...ZH]) {
      if (text.trim().length < 2) continue;
      expect(serialized.includes(text), 'a violation record contains an input text').toBe(false);
    }
    expect(serialized.includes(FAILED_LABEL)).toBe(false);
    expect(/[\p{Script=Han}\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(serialized)).toBe(false);
  });
});
