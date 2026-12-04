import { isChineseTranslation } from '../../src/shared/chineseText.js';

/**
 * Feature 013 (plan §3.2): the shared verdict of the “caption area shows only Chinese” checks of chinese-only,
 * streaming, captionFlow and non-chinese. A sentence whose final translation failed and that the page marks as such
 * (`data-status="failed"` + label “⚠ 这句没能翻译” + recognized text, system-current §7.1) is not a violation, at most
 * one per run and never the sentence a case examines; everything else is judged as before.
 *
 * Pure functions (no Playwright), shared by the end-to-end cases and `tests/unit/captionVerdict.test.ts`. Every
 * returned {@link Violation} holds rule names, counts and positions only — never a caption, recognized or export text
 * (FR-011 / AC-10) — so `expect(violations).toEqual([])` prints no caption content when it fails.
 */

/** Label text of a failed sentence (system-current §7.1); literal, so the tests do not import the product module. */
export const FAILED_LABEL = '⚠ 这句没能翻译';
/** Prefix of a failed sentence's export line (system-current §8.7). */
export const EXPORT_FAILED_PREFIX = '【这句没能翻译】原文：';

const LINE_BREAKS = /\r\n|[\r\n\u2028\u2029]/g;

/** Same shape as fixtures.ts `CaptionEvent` (013 TD-1305 added `id`). */
export interface TimelineEvent {
  at: number;
  index: number;
  id: string;
  status: string;
  kind: string;
  text: string;
}

/** One caption entry with text on the main page or in the caption window, in DOM order. */
export interface ShownRow {
  /** `data-segment-id` */
  id: string;
  /** `data-status` */
  status: string;
  /** `data-kind`: '' or 'notice' */
  kind: string;
  /** `textContent` */
  text: string;
  /** Text of `.caption-failed-label`, null when there is none. */
  label: string | null;
  /** Text of `.caption-failed-source`, null when there is none. */
  source: string | null;
}

/** One settled entry: sentence `sentence` (1-based, speaking order = page order). */
export interface Slot {
  sentence: number;
  id: string;
  kind: 'final' | 'notice' | 'failed';
  /** Caption text; '' for a failed sentence (its recognized text is never judged as a caption). */
  text: string;
}

export type Violation =
  /** A non-exempt entry showed source text (entry = timeline index on the main page, row number in the window). */
  | { rule: 'source-trace'; where: 'main' | 'pip'; entry: number; status: string }
  /** More than one marked failed sentence in the run. */
  | { rule: 'failed-limit'; failed: number }
  /** The sentence the case examines became the failed sentence. */
  | { rule: 'examined-failed'; sentence: number }
  /** Settled entries ≠ sentences. */
  | { rule: 'count'; expected: number; finals: number; notices: number; failed: number }
  /** An anchor is not (only) in its own sentence's Chinese final (positions 1-based). */
  | { rule: 'order'; sentence: number; positions: number[] }
  /** A Chinese final caption that is not Chinese. */
  | { rule: 'non-chinese-final'; sentence: number }
  /** The failed state came later than the limit after the sentence ended. */
  | { rule: 'failed-late'; sentence: number; lateByMs: number }
  /** The failed sentence's timing cannot be checked: no marked-failed event in the timeline, or no sentence end. */
  | { rule: 'failed-untimed'; sentence: number; reason: 'no-failed-event' | 'no-sentence-end' }
  /** The entry changed after it showed the failed state (sentence 0: no longer a settled entry). */
  | { rule: 'failed-changed'; sentence: number; changes: number }
  /** Caption-window samples differing from the main page. */
  | { rule: 'pip-mismatch'; samples: number }
  /** Export line `line` (1-based, after the date and blank line) does not match the page. */
  | { rule: 'export'; line: number; expected: 'final' | 'failed' | 'none'; actual: 'final' | 'failed' | 'missing' | 'different' }
  /** Meaning check of a Chinese final caption. */
  | { rule: 'meaning'; sentence: number; check: 'anchor' | 'key-point' | 'han-ratio' };

/**
 * A marked failed sentence: failed status and the label. With `label` given (a DOM row) the label element decides;
 * without it (a timeline event or a caption-window sample, which only have `textContent`) the text must start with it.
 */
export function isMarkedFailed(item: { status: string; text: string; label?: string | null }): boolean {
  if (item.status !== 'failed') return false;
  if (item.label !== undefined) return item.label === FAILED_LABEL && item.text.startsWith(FAILED_LABEL);
  return item.text.startsWith(FAILED_LABEL);
}

/** Main-page (or window) rows → settled entries: Chinese finals, notices and marked failed sentences, page order. */
export function settledSlots(rows: ShownRow[]): Slot[] {
  const slots: Slot[] = [];
  for (const row of rows) {
    if (!row.text.trim()) continue;
    let kind: Slot['kind'];
    if (row.status === 'final') kind = row.kind === 'notice' ? 'notice' : 'final';
    else if (isMarkedFailed(row)) kind = 'failed';
    else continue;
    slots.push({ sentence: slots.length + 1, id: row.id, kind, text: kind === 'failed' ? '' : row.text });
  }
  return slots;
}

function countViolation(slots: Slot[], expected: number): Violation[] {
  if (slots.length === expected) return [];
  const of = (kind: Slot['kind']) => slots.filter((slot) => slot.kind === kind).length;
  return [{ rule: 'count', expected, finals: of('final'), notices: of('notice'), failed: of('failed') }];
}

export interface VerdictInput {
  sentenceCount: number;
  /** Sentences (1-based) the case examines; one of them failing fails the case (FR-008). */
  examined: number[];
  timeline: TimelineEvent[];
  /** Main-page rows read before stopping. */
  rows: ShownRow[];
  /** The case's own notion of source text (TD-1308). */
  isSourceTrace(text: string): boolean;
  /** Chinese-final rule; default {@link isChineseTranslation}. */
  isChineseFinal?(text: string): boolean;
  /** Failed state at most `limitMs` after the sentence ended (FR-014); `sentenceEndsAt[s-1]` in epoch ms. */
  timing?: { sentenceEndsAt: number[]; limitMs: number };
  /** No change after the failed state (FR-014). */
  stability?: boolean;
}

/**
 * Exemption, failed-sentence limit, examined sentences, sentence count, Chinese finals, source text in any non-exempt
 * timeline event, failed-sentence timing and stability. Without a failed sentence only `count`, `non-chinese-final`
 * and `source-trace` can be reported — the former checks (FR-005).
 */
export function judgeCaptions(input: VerdictInput): Violation[] {
  const violations: Violation[] = [];
  const slots = settledSlots(input.rows);
  const failedIndexes = [...new Set(input.timeline.filter((event) => isMarkedFailed(event)).map((event) => event.index))];
  if (failedIndexes.length > 1) violations.push({ rule: 'failed-limit', failed: failedIndexes.length });
  for (const sentence of [...input.examined].sort((a, b) => a - b)) {
    if (slots[sentence - 1]?.kind === 'failed') violations.push({ rule: 'examined-failed', sentence });
  }
  violations.push(...countViolation(slots, input.sentenceCount));
  const isChinese = input.isChineseFinal ?? isChineseTranslation;
  for (const slot of slots) {
    if (slot.kind === 'final' && !isChinese(slot.text)) violations.push({ rule: 'non-chinese-final', sentence: slot.sentence });
  }
  for (const event of input.timeline) {
    if (isMarkedFailed(event)) continue;
    if (input.isSourceTrace(event.text)) violations.push({ rule: 'source-trace', where: 'main', entry: event.index, status: event.status });
  }
  if (input.timing) {
    const { sentenceEndsAt, limitMs } = input.timing;
    for (const slot of slots.filter((s) => s.kind === 'failed')) {
      const first = input.timeline.find((event) => event.id === slot.id && isMarkedFailed(event));
      const endedAt = sentenceEndsAt[slot.sentence - 1];
      if (!first) {
        violations.push({ rule: 'failed-untimed', sentence: slot.sentence, reason: 'no-failed-event' });
        continue;
      }
      if (endedAt === undefined) {
        violations.push({ rule: 'failed-untimed', sentence: slot.sentence, reason: 'no-sentence-end' });
        continue;
      }
      const late = first.at - endedAt - limitMs;
      if (late > 0) violations.push({ rule: 'failed-late', sentence: slot.sentence, lateByMs: late });
    }
  }
  if (input.stability) {
    for (const index of failedIndexes) {
      const events = input.timeline.filter((event) => event.index === index);
      const firstFailed = events.findIndex((event) => isMarkedFailed(event));
      const changes = events.length - firstFailed - 1;
      if (changes <= 0) continue;
      const id = events[firstFailed]!.id;
      const sentence = slots.find((slot) => slot.id === id)?.sentence ?? 0;
      violations.push({ rule: 'failed-changed', sentence, changes });
    }
  }
  return violations;
}

/**
 * Speaking order (TD-1306): anchor k appears only in settled entry k+1, which is a Chinese final; when entry k+1 is a
 * failed sentence (or a notice) the anchor appears nowhere.
 */
export function judgeOrder(slots: Slot[], anchors: RegExp[]): Violation[] {
  const violations: Violation[] = [];
  anchors.forEach((anchor, k) => {
    const positions = slots.flatMap((slot) => (slot.kind === 'final' && new RegExp(anchor.source, anchor.flags.replace('g', '')).test(slot.text) ? [slot.sentence] : []));
    const own = slots[k];
    const expected = own === undefined || own.kind === 'final' ? [k + 1] : [];
    if (JSON.stringify(positions) !== JSON.stringify(expected)) violations.push({ rule: 'order', sentence: k + 1, positions });
  });
  return violations;
}

/**
 * Meaning and key points (FR-007): `check(text, sentence)` runs for Chinese finals only, against the sentence of their
 * position, and returns the failed checks.
 */
export function judgeMeaning(slots: Slot[], check: (text: string, sentence: number) => ('anchor' | 'key-point' | 'han-ratio')[]): Violation[] {
  return slots
    .filter((slot) => slot.kind === 'final')
    .flatMap((slot) => check(slot.text, slot.sentence).map((name): Violation => ({ rule: 'meaning', sentence: slot.sentence, check: name })));
}

/** A caption-window sample row `[segmentId, status, text, kind]` as a {@link ShownRow}. */
function sampleRow(row: string[]): ShownRow {
  const [id = '', status = '', text = '', kind = ''] = row;
  const marked = status === 'failed' && text.startsWith(FAILED_LABEL);
  return { id, status, kind, text, label: marked ? FAILED_LABEL : null, source: marked ? text.slice(FAILED_LABEL.length) : null };
}

/**
 * Caption window (FR-010): every sample since `since` equal to the main page; no unmarked source text in the window;
 * the last sample's settled entries counted like the main page's, its Chinese finals Chinese.
 */
export function judgePip(
  samples: { at: number; main: string[][]; pip: string[][] }[],
  since: number,
  input: Pick<VerdictInput, 'sentenceCount' | 'isSourceTrace'>,
): Violation[] {
  const violations: Violation[] = [];
  const open = samples.filter((sample) => sample.at >= since);
  const mismatches = open.filter((sample) => JSON.stringify(sample.pip) !== JSON.stringify(sample.main)).length;
  if (mismatches > 0) violations.push({ rule: 'pip-mismatch', samples: mismatches });
  const traced = new Set<string>();
  for (const sample of open) {
    sample.pip.forEach((raw, r) => {
      const row = sampleRow(raw);
      if (isMarkedFailed(row) || !input.isSourceTrace(row.text)) return;
      const key = `${r + 1}\u0000${row.status}`;
      if (traced.has(key)) return;
      traced.add(key);
      violations.push({ rule: 'source-trace', where: 'pip', entry: r + 1, status: row.status });
    });
  }
  const last = open[open.length - 1];
  if (last) {
    const slots = settledSlots(last.pip.map(sampleRow));
    violations.push(...countViolation(slots, input.sentenceCount));
    for (const slot of slots) {
      if (slot.kind === 'final' && !isChineseTranslation(slot.text)) violations.push({ rule: 'non-chinese-final', sentence: slot.sentence });
    }
  }
  return violations;
}

/**
 * Export (FR-013): line k (caption lines only, clock time removed) is settled entry k without notices — a Chinese
 * final word for word (line breaks as one space), a failed sentence as {@link EXPORT_FAILED_PREFIX} + recognized text.
 */
export function judgeExport(lines: string[], rows: ShownRow[]): Violation[] {
  const expected = settledSlots(rows)
    .filter((slot) => slot.kind !== 'notice')
    .map((slot) => {
      const row = rows.find((r) => r.id === slot.id)!;
      return slot.kind === 'failed'
        ? { kind: 'failed' as const, text: `${EXPORT_FAILED_PREFIX}${(row.source ?? '').replace(LINE_BREAKS, ' ')}` }
        : { kind: 'final' as const, text: row.text.replace(LINE_BREAKS, ' ') };
    });
  const kindOf = (line: string) => (line.startsWith(EXPORT_FAILED_PREFIX) ? ('failed' as const) : ('final' as const));
  const violations: Violation[] = [];
  for (let i = 0; i < Math.max(lines.length, expected.length); i += 1) {
    const line = lines[i];
    const want = expected[i];
    if (want === undefined) {
      violations.push({ rule: 'export', line: i + 1, expected: 'none', actual: kindOf(line!) });
    } else if (line === undefined) {
      violations.push({ rule: 'export', line: i + 1, expected: want.kind, actual: 'missing' });
    } else if (line !== want.text) {
      const actual = kindOf(line);
      violations.push({ rule: 'export', line: i + 1, expected: want.kind, actual: actual === want.kind ? 'different' : actual });
    }
  }
  return violations;
}

function occurrences(haystack: string, needle: string): number {
  let count = 0;
  for (let at = haystack.indexOf(needle); at >= 0; at = haystack.indexOf(needle, at + needle.length)) count += 1;
  return count;
}

/**
 * streaming's source-text check (TD-1309): the number of `size`-word windows of the spoken sentences that appear in
 * the page text more often than in the marked failed sentences' recognized texts together. Lower-cased, words by
 * `[a-z']+` joined with one space, as the former check.
 */
export function unexplainedSourceWindows(pageText: string, failedSources: string[], sentences: string[], size: number): number {
  const page = pageText.toLowerCase();
  const sources = failedSources.map((source) => source.toLowerCase());
  let unexplained = 0;
  for (const sentence of sentences) {
    const words = sentence.toLowerCase().match(/[a-z']+/g) ?? [];
    for (let i = 0; i + size <= words.length; i += 1) {
      const window = words.slice(i, i + size).join(' ');
      const explained = sources.reduce((sum, source) => sum + occurrences(source, window), 0);
      if (occurrences(page, window) > explained) unexplained += 1;
    }
  }
  return unexplained;
}
