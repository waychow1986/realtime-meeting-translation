import { writeFile } from 'node:fs/promises';
import type { Page, Request, TestInfo } from '@playwright/test';
import { annotationsOf, ensureSpeechAudio } from '../support/tts.js';
import { audioPath } from './audio.js';
import { failSentence, mainRows, pipRows, waitForSettledCaptions } from './captionRows.js';
import { EXPORT_FAILED_PREFIX, FAILED_LABEL, judgeExport, judgeOrder, settledSlots, type ShownRow } from './captionVerdict.js';
import { languageLabelOf, readExportFile, type ExportFileContent } from './exportLines.js';
import { RUNNING, captionTimeline, captureStartedAt, expect, startButton, statusText, stopButton, test, type Harness } from './fixtures.js';
import { overrideTranslations, translationCalls, type OverrideRule, type TranslationCall } from './translationOverride.js';

/**
 * Feature 015 (plan §7.3): after a meeting in which English, Japanese, Korean and Chinese are spoken in turn, every
 * line of the export carries the sentence's source language — the language its final translation was requested with —
 * right after the time; failed sentences too. The page and the caption window never show it.
 *
 * Real Speech and chat-model services (`mix-languages`, one sentence per language, each in its own TTS voice). An init
 * script only records the translation requests (and, in LANG-2, answers sentence 2's final requests with an error).
 * Assertion messages hold line numbers, language names and rule names only — never caption or recognized text.
 */

const SENTENCES = 4;
const LANGUAGES = ['英语', '日语', '韩语', '中文'];
const LABELS = [...LANGUAGES, '语言未识别'].map((name) => `【${name}】`);
const ANCHORS = annotationsOf('mix-languages').map((annotation) => new RegExp(annotation.anchor));
const PIP_WINDOW = '(window.documentPictureInPicture && documentPictureInPicture.window) || null';

/** innerHTML and textContent of the main caption list and of the caption window's list ('' when not open). */
function captionMarkup(page: Page): Promise<{ main: string; pip: string; mainText: string; pipText: string }> {
  return page.evaluate(`(() => {
    const main = document.getElementById('captions');
    const win = ${PIP_WINDOW};
    const pip = win ? win.document.getElementById('pip-captions') : null;
    return {
      main: main ? main.innerHTML : '',
      pip: pip ? pip.innerHTML : '',
      mainText: main ? main.textContent || '' : '',
      pipText: pip ? pip.textContent || '' : '',
    };
  })()`);
}

/** Deep equality that prints nothing of the compared values when it fails (013 TD-1313). */
function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

async function openCaptionWindow(page: Page): Promise<void> {
  const button = page.locator('#pip-button');
  await expect(button).toBeEnabled();
  await button.click();
  await expect.poll(() => page.evaluate<boolean>(`!!(${PIP_WINDOW})`)).toBe(true);
  await expect(button).toHaveText('关闭字幕小窗');
}

async function openApp(harness: Harness, rules: OverrideRule[]): Promise<void> {
  await overrideTranslations(harness.context, rules);
  await harness.page.setViewportSize({ width: 1280, height: 800 });
  await harness.page.goto('/');
}

/**
 * Starts, waits for the four settled entries and until the material (played once) is over, then stops. Returns the
 * main-page rows after stopping.
 */
async function runMeeting(page: Page): Promise<ShownRow[]> {
  const audio = await ensureSpeechAudio('mix-languages');
  await startButton(page).click();
  await expect(statusText(page)).toHaveText(RUNNING, { timeout: 15_000 });
  const t0 = await captureStartedAt(page);
  await waitForSettledCaptions(page, SENTENCES, audio.durationMs + 90_000);
  const remaining = t0 + audio.durationMs + 5_000 - Date.now();
  if (remaining > 0) await page.waitForTimeout(remaining);
  await stopButton(page).click();
  await expect(statusText(page)).toHaveText(/已停止/);
  const rows = await mainRows(page);
  const slots = settledSlots(rows);
  expect(slots.length, 'one settled entry per spoken sentence').toBe(SENTENCES);
  expect(slots.filter((slot) => slot.kind === 'notice').length, 'no notice entry').toBe(0);
  return rows;
}

/** Clicks “导出字幕” and returns the parsed file plus every request the context sent meanwhile (AC-5). */
async function exportWithRequests(page: Page): Promise<{ file: ExportFileContent; requests: string[] }> {
  const requests: Request[] = [];
  const onRequest = (request: Request) => requests.push(request);
  page.context().on('request', onRequest);
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 30_000 }),
    page.getByRole('button', { name: '导出字幕', exact: true }).click(),
  ]);
  const file = await readExportFile(download);
  page.context().off('request', onRequest);
  return { file, requests: requests.map((request) => request.url()) };
}

/**
 * FR-003: the language of sentence k's line is the one its final translation requests used (all of them the same).
 * Sentence ordinals of the requests follow speaking order, which is page order.
 */
function expectLanguagesFromRequests(file: ExportFileContent, calls: TranslationCall[]): void {
  const finals = calls.filter((call) => call.kind === 'final');
  const ordinals = [...new Set(finals.map((call) => call.sentence))].sort((a, b) => (a ?? 0) - (b ?? 0));
  expect(ordinals, 'final requests for exactly the four sentences').toEqual([1, 2, 3, 4]);
  file.lines.forEach((line, i) => {
    const used = [...new Set(finals.filter((call) => call.sentence === i + 1).map((call) => call.sourceLanguage))];
    expect(used.length, `sentence ${i + 1}: one language over all its final requests`).toBe(1);
    expect(line.language, `line ${i + 1}: label = language of its final translation request`).toBe(languageLabelOf(used[0]));
  });
}

/** Non-decreasing HH:MM:SS within one run (AC-5). */
function expectTimesInOrder(file: ExportFileContent): void {
  for (let i = 1; i < file.lines.length; i += 1) {
    expect(file.lines[i]!.time >= file.lines[i - 1]!.time, `time of line ${i + 1} not before line ${i}`).toBe(true);
  }
}

/** AC-6: no language label anywhere in the caption area or the caption window. */
function expectNoLabels(markup: { mainText: string; pipText: string }): void {
  for (const label of LABELS) {
    expect(markup.mainText.includes(label), `main page shows ${label}`).toBe(false);
    expect(markup.pipText.includes(label), `caption window shows ${label}`).toBe(false);
  }
}

async function attachJson(testInfo: TestInfo, name: string, value: unknown): Promise<void> {
  const file = testInfo.outputPath(name);
  await writeFile(file, JSON.stringify(value, null, 2));
  await testInfo.attach(name, { path: file, contentType: 'application/json' });
}

/** Evidence without caption text: request kinds, sentence ordinals, languages and the export's language column. */
async function attachEvidence(page: Page, testInfo: TestInfo, file?: ExportFileContent): Promise<void> {
  const calls = await translationCalls(page).catch(() => []);
  await attachJson(
    testInfo,
    'final-requests.json',
    calls
      .filter((call) => call.kind === 'final')
      .map((call) => ({ sentence: call.sentence, retranslate: call.retranslate, overridden: call.overridden, sourceLanguage: call.sourceLanguage })),
  );
  if (file) await attachJson(testInfo, 'export-languages.json', file.lines.map((line) => ({ time: line.time, language: line.language })));
  const t0 = await captureStartedAt(page).catch(() => 0);
  const timeline = await captionTimeline(page).catch(() => []);
  await attachJson(
    testInfo,
    'caption-timeline.json',
    timeline.map((event) => ({ at: event.at - t0, index: event.index, status: event.status, kind: event.kind, length: event.text.length })),
  );
}

async function stopIfRunning(page: Page): Promise<void> {
  if (await stopButton(page).isEnabled().catch(() => false)) await stopButton(page).click().catch(() => undefined);
}

test.describe('导出字幕标明原文语言', () => {
  // The fake microphone plays the four-language material once (`%noloop`, the last flag wins), then silence.
  test.use({
    audioSet: 'mix-languages',
    extraBrowserArgs: [`--use-file-for-fake-audio-capture=${audioPath('mix-languages')}%noloop`],
  });

  test('LANG-1 依次说英、日、韩、中四种语言，导出每句都标原文语言，页面与小窗不显示', async ({ harness }, testInfo) => {
    test.setTimeout(240_000);
    const { page } = harness;
    await openApp(harness, []);
    let file: ExportFileContent | undefined;
    try {
      await openCaptionWindow(page);
      const rows = await runMeeting(page);
      const slots = settledSlots(rows);
      expect(slots.filter((slot) => slot.kind === 'failed').length, 'no failed sentence').toBe(0);
      expect(judgeOrder(slots, ANCHORS), 'sentences in speaking order').toEqual([]);

      const before = await captionMarkup(page);
      const beforeRows = { main: rows, pip: await pipRows(page) };
      expect(same(beforeRows.pip, beforeRows.main), 'caption window mirrors the page').toBe(true);

      const first = await exportWithRequests(page);
      file = first.file;
      expect(first.requests, 'export sends no network request').toEqual([]);
      expect(file.fileName).toMatch(/^字幕-\d{8}-\d{6}\.txt$/);

      // AC-1, AC-3, AC-4: four lines, each with the language actually spoken.
      expect(file.lines.map((line) => line.language), 'language of each line').toEqual(LANGUAGES);
      expectLanguagesFromRequests(file, await translationCalls(page));
      // AC-5: apart from the label, the lines are what they were before (page text, order, times).
      expect(judgeExport(file.lines.map((line) => line.body), rows), 'export lines match the page').toEqual([]);
      expectTimesInOrder(file);

      // AC-6: the page and the caption window are unchanged and never show a language label.
      const after = await captionMarkup(page);
      expect(after.main === before.main, 'main caption area unchanged by the export').toBe(true);
      expect(after.pip === before.pip, 'caption window unchanged by the export').toBe(true);
      expect(same(await mainRows(page), beforeRows.main), 'main caption rows unchanged').toBe(true);
      expect(same(await pipRows(page), beforeRows.pip), 'caption window rows unchanged').toBe(true);
      expectNoLabels(after);

      // Exporting again gives the same content (only the file name's seconds may differ).
      const second = await exportWithRequests(page);
      expect(second.requests, 'second export sends no network request').toEqual([]);
      expect(second.file.date).toBe(file.date);
      expect(same(second.file.lines, file.lines), 'second export has the same lines').toBe(true);
    } finally {
      await attachEvidence(page, testInfo, file);
      await stopIfRunning(page);
    }
  });

  test('LANG-2 日语句翻译失败，导出该句仍标“日语”，页面与小窗不显示', async ({ harness }, testInfo) => {
    test.setTimeout(240_000);
    const { page } = harness;
    await openApp(harness, [failSentence(2)]);
    let file: ExportFileContent | undefined;
    try {
      await openCaptionWindow(page);
      const rows = await runMeeting(page);
      const slots = settledSlots(rows);
      expect(slots.map((slot) => slot.kind), 'only sentence 2 failed').toEqual(['final', 'failed', 'final', 'final']);
      const failedRow = rows.find((row) => row.id === slots[1]!.id)!;
      expect(failedRow.label, 'failed sentence keeps its label on the page').toBe(FAILED_LABEL);

      const calls = await translationCalls(page);
      const sentence2 = calls.filter((call) => call.kind === 'final' && call.sentence === 2);
      expect(sentence2.length, 'sentence 2 had final requests').toBeGreaterThan(0);
      expect(sentence2.every((call) => call.overridden === 'error'), 'every final request of sentence 2 failed').toBe(true);
      expect(failedRow.source === sentence2[0]!.text, 'page shows the recognized text sent for translation').toBe(true);

      const markup = await captionMarkup(page);
      const exported = await exportWithRequests(page);
      file = exported.file;
      expect(exported.requests, 'export sends no network request').toEqual([]);

      // AC-2: the failed line is `HH:MM:SS 【日语】【这句没能翻译】原文：<recognized text>`.
      expect(file.lines.map((line) => line.language), 'language of each line').toEqual(LANGUAGES);
      expect(file.lines[1]!.body.startsWith(EXPORT_FAILED_PREFIX), 'line 2 is the failed sentence').toBe(true);
      expect(file.lines[1]!.body === `${EXPORT_FAILED_PREFIX}${failedRow.source ?? ''}`, 'line 2 holds the recognized text').toBe(true);
      expect(file.lines.filter((line) => line.body.startsWith(EXPORT_FAILED_PREFIX)).length, 'one failed line').toBe(1);
      expectLanguagesFromRequests(file, calls);
      expect(judgeExport(file.lines.map((line) => line.body), rows), 'export lines match the page').toEqual([]);
      expectTimesInOrder(file);

      // AC-6.
      const after = await captionMarkup(page);
      expect(after.main === markup.main, 'main caption area unchanged by the export').toBe(true);
      expect(after.pip === markup.pip, 'caption window unchanged by the export').toBe(true);
      expect(same(await pipRows(page), await mainRows(page)), 'caption window mirrors the page').toBe(true);
      expectNoLabels(after);
    } finally {
      await attachEvidence(page, testInfo, file);
      await stopIfRunning(page);
    }
  });
});
