import { LANGUAGE_CODE_PATTERN } from '../shared/contracts.js';
import type { TranscriptEntry } from './captionTranscript.js';
import { EXPORT_FAILED_PREFIX, EXPORT_LANGUAGE_NAMES, EXPORT_LANGUAGE_UNKNOWN } from './messages.js';

const LINE_BREAKS = /\r\n|[\r\n\u2028\u2029]/g;

function two(value: number): string {
  return String(value).padStart(2, '0');
}

function localDate(date: Date, separator: string): string {
  return [String(date.getFullYear()).padStart(4, '0'), two(date.getMonth() + 1), two(date.getDate())].join(separator);
}

/** Local 24-hour clock; the fraction of a second is dropped, not rounded (FR-012). */
function localTime(date: Date, separator: string): string {
  return [two(date.getHours()), two(date.getMinutes()), two(date.getSeconds())].join(separator);
}

/**
 * Source language as written in the export (015 TD-1503): 英语 / 中文 / 日语 / 韩语 by the part before the first `-`,
 * any other valid code as itself, and 语言未识别 when there is none. The code is checked against LANGUAGE_CODE_PATTERN
 * again here, so nothing but a well-formed code (no `】`, no line break) ever reaches a line.
 */
export function exportLanguageLabel(sourceLanguage: string | undefined): string {
  if (!sourceLanguage || !LANGUAGE_CODE_PATTERN.test(sourceLanguage)) return EXPORT_LANGUAGE_UNKNOWN;
  const primary = sourceLanguage.split('-', 1)[0]!;
  return Object.hasOwn(EXPORT_LANGUAGE_NAMES, primary) ? EXPORT_LANGUAGE_NAMES[primary]! : sourceLanguage;
}

/**
 * The export file text (TD-903): `导出日期：YYYY-MM-DD`, a blank line, then one `HH:MM:SS 字幕文字` line per caption in
 * page order. A caption that became final after a later one is written with the earliest final time among the
 * captions after it, so the times never go backwards (D-1, TD-911). A failed sentence (012 TD-1207) is written as
 * `HH:MM:SS 【这句没能翻译】原文：识别原文` and takes part in the same ordering and time rule.
 * 015 FR-001～FR-006: every line carries the sentence's source language right after the time, as
 * `HH:MM:SS 【语言】字幕文字` / `HH:MM:SS 【语言】【这句没能翻译】原文：识别原文` (see exportLanguageLabel).
 */
export function formatExport(entries: readonly TranscriptEntry[], exportedAt: Date): string {
  const ordered = [...entries].sort((a, b) => a.id - b.id);
  const shown = new Array<number>(ordered.length);
  for (let i = ordered.length - 1; i >= 0; i -= 1) {
    const own = ordered[i]!.finalizedAt;
    shown[i] = i === ordered.length - 1 ? own : Math.min(own, shown[i + 1]!);
  }
  const lines = ordered.map(
    (entry, i) =>
      `${localTime(new Date(shown[i]!), ':')} 【${exportLanguageLabel(entry.sourceLanguage)}】` +
      `${entry.kind === 'failed' ? EXPORT_FAILED_PREFIX : ''}${entry.text.replace(LINE_BREAKS, ' ')}`,
  );
  return [`导出日期：${localDate(exportedAt, '-')}`, '', ...lines].map((line) => `${line}\n`).join('');
}

export function exportFileName(exportedAt: Date): string {
  return `字幕-${localDate(exportedAt, '')}-${localTime(exportedAt, '')}.txt`;
}
