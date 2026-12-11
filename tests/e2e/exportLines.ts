import { readFile } from 'node:fs/promises';
import type { Download } from '@playwright/test';
import { expect } from './fixtures.js';

/**
 * Feature 015 (plan §4 step 4): reads a downloaded export file — `导出日期：YYYY-MM-DD`, a blank line, then one
 * `HH:MM:SS 【语言】<text>` line per sentence, every line ending in `\n`. Shared by the export-related end-to-end cases.
 * Failure messages name line numbers and rules only, never caption or recognized text (013 TD-1313).
 */

/** Source-language label as written after the time: a Chinese name, 语言未识别, or a language code (015 §3.2). */
const LABEL = '(英语|中文|日语|韩语|语言未识别|[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,2})';
const LINE = new RegExp(`^(\\d{2}):(\\d{2}):(\\d{2}) 【${LABEL}】(.+)$`);

export interface ExportLine {
  /** `HH:MM:SS` */
  time: string;
  /** The source-language label without the brackets, e.g. `英语`. */
  language: string;
  /** Everything after the label: the Chinese caption, or `【这句没能翻译】原文：<recognized text>`. */
  body: string;
}

export interface ExportFileContent {
  fileName: string;
  /** `YYYY-MM-DD` from the first line. */
  date: string;
  lines: ExportLine[];
  raw: string;
}

/** Parses the text of an export file; every rule violation fails the test with the line number only. */
export function parseExportText(raw: string): Omit<ExportFileContent, 'fileName'> {
  expect(raw.endsWith('\n'), 'the export ends with \\n').toBe(true);
  const rows = raw.split('\n');
  rows.pop();
  expect(rows.some((row) => row.endsWith('\r')), 'lines end with \\n only').toBe(false);
  const header = /^导出日期：(\d{4}-\d{2}-\d{2})$/.exec(rows[0] ?? '');
  expect(header === null, 'line 1 is `导出日期：YYYY-MM-DD`').toBe(false);
  expect(rows[1] === '', 'line 2 is empty').toBe(true);
  const lines = rows.slice(2).map((row, i) => {
    const match = LINE.exec(row);
    expect(match === null, `export line ${i + 3} is \`HH:MM:SS 【语言】text\``).toBe(false);
    return { time: `${match![1]}:${match![2]}:${match![3]}`, language: match![4]!, body: match![5]! };
  });
  return { date: header![1]!, lines, raw };
}

export async function readExportFile(download: Download): Promise<ExportFileContent> {
  expect(await download.failure()).toBeNull();
  const raw = await readFile(await download.path(), 'utf8');
  return { fileName: download.suggestedFilename(), ...parseExportText(raw) };
}

/**
 * Test-side copy of the language-name table (015 §3.2), written independently of the product so both cannot be wrong
 * the same way: 英语 / 中文 / 日语 / 韩语 by the part before the first `-`, any other valid code as itself, 语言未识别
 * when there is none.
 */
export function languageLabelOf(code: string | null | undefined): string {
  if (!code || !/^[a-z]{2,3}(-[A-Za-z0-9]{2,8}){0,2}$/.test(code)) return '语言未识别';
  const names: Record<string, string> = { en: '英语', zh: '中文', ja: '日语', ko: '韩语' };
  return names[code.split('-')[0]!] ?? code;
}

/** Every line's label is `language` (English-only materials of the existing cases). */
export function expectAllLanguage(lines: ExportLine[], language: string): void {
  const others = lines.flatMap((line, i) => (line.language === language ? [] : [i + 1]));
  expect(others, `export lines not labelled 【${language}】`).toEqual([]);
}
