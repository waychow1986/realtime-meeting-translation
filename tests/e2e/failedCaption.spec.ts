import { readFile, writeFile } from 'node:fs/promises';
import type { Page, TestInfo } from '@playwright/test';
import { ensureSpeechAudio, type SpeechAudio } from '../support/tts.js';
import { audioPath } from './audio.js';
import {
  ERROR,
  RUNNING,
  STATUS_LOG,
  UNTRANSLATED_NOTICE,
  captionEntries,
  captionTimeline,
  captureStartedAt,
  chooseCaptionDisplay,
  expect,
  hanCount,
  startButton,
  startSystemAudio,
  statusLog,
  statusText,
  stopButton,
  test,
  type Harness,
} from './fixtures.js';
import { overrideTranslations, translationCalls, type OverrideRule, type TranslationCall } from './translationOverride.js';

/**
 * Feature 012 (AC-1～AC-5, AC-8, AC-9): a sentence whose final translation fails — first request and the automatic
 * retry, or rejected outright — stays in the caption area between its neighbours, shows its recognized text and is
 * marked “这句没能翻译”; it stays after stopping, is mirrored to the caption window and is written to the export.
 *
 * The real Speech and chat-model services translate every sentence except the chosen one: an init script answers only
 * that sentence's final requests with an NDJSON error line (TD-1210, same technique as IR-003 AC-7). Sentence numbers
 * are the order in which recognized texts reach a final request; neighbours are judged by page position only.
 */

const LABEL = '⚠ 这句没能翻译';
const EXPORT_PREFIX = '【这句没能翻译】原文：';
const INTERRUPTED = '翻译已中断，请稍后重新开始。';
const FAILED = '#captions > li.caption[data-status="failed"]';
const LINE = /^(\d{2}):(\d{2}):(\d{2}) (.+)$/;
const LINE_BREAKS = /\r\n|[\r\n\u2028\u2029]/g;

/** One caption entry with text, as shown on the main page or in the caption window. */
interface Row {
  id: string;
  status: string;
  kind: string;
  text: string;
  /** Failed captions only: label text, recognized text and its `lang`. */
  label: string | null;
  source: string | null;
  lang: string | null;
}

function rowsScript(root: string): string {
  return `[...${root}.querySelectorAll('li.caption')].filter((li) => (li.textContent || '').trim()).map((li) => {
    const label = li.querySelector('.caption-failed-label');
    const source = li.querySelector('.caption-failed-source');
    return {
      id: li.dataset.segmentId || '',
      status: li.dataset.status || '',
      kind: li.dataset.kind || '',
      text: li.textContent || '',
      label: label ? label.textContent : null,
      source: source ? source.textContent : null,
      lang: source ? source.getAttribute('lang') : null,
    };
  })`;
}

function pageRows(page: Page): Promise<Row[]> {
  return page.evaluate<Row[]>(rowsScript("document.getElementById('captions')"));
}

function pipRows(page: Page): Promise<Row[]> {
  return page.evaluate<Row[]>(`(() => {
    const win = window.documentPictureInPicture && documentPictureInPicture.window;
    if (!win) return [];
    return ${rowsScript("win.document.getElementById('pip-captions')")};
  })()`);
}

const isFinal = (row: Row) => row.status === 'final' && row.kind === '';
const isFailed = (row: Row) => row.status === 'failed';

/** The export lines the page shows: Chinese finals as they are, failed sentences with the prefix; notices left out. */
function expectedExport(rows: Row[]): string[] {
  return rows.flatMap((row) => {
    if (isFinal(row)) return [row.text.replace(LINE_BREAKS, ' ')];
    if (isFailed(row)) return [`${EXPORT_PREFIX}${(row.source ?? '').replace(LINE_BREAKS, ' ')}`];
    return [];
  });
}

interface ExportFile {
  times: string[];
  texts: string[];
}

async function exportCaptions(page: Page): Promise<ExportFile> {
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 30_000 }),
    page.getByRole('button', { name: '导出字幕', exact: true }).click(),
  ]);
  expect(await download.failure()).toBeNull();
  const rows = (await readFile(await download.path(), 'utf8')).split('\n');
  expect(rows.pop(), 'every line ends with \\n').toBe('');
  expect(rows[0]).toMatch(/^导出日期：\d{4}-\d{2}-\d{2}$/);
  expect(rows[1]).toBe('');
  const times: string[] = [];
  const texts: string[] = [];
  for (const row of rows.slice(2)) {
    const match = LINE.exec(row);
    expect(match, `caption line: ${row}`).not.toBeNull();
    times.push(`${match![1]}:${match![2]}:${match![3]}`);
    texts.push(match![4]!);
  }
  // Times never go backwards (FR-015); HH:MM:SS compares as text within one run.
  for (let i = 1; i < times.length; i += 1) expect(times[i]! >= times[i - 1]!, `time of line ${i + 1}`).toBe(true);
  return { times, texts };
}

/** Final requests of one sentence ordinal, in order. */
function finalsOf(calls: TranslationCall[], sentence: number): TranslationCall[] {
  return calls.filter((call) => call.kind === 'final' && call.sentence === sentence);
}

/** The label, the recognized text (as sent for translation) and nothing Chinese besides the label (AC-1). */
function expectFailedRow(row: Row, source: string, message: string): void {
  expect(row.status, message).toBe('failed');
  expect(row.label, `${message}: label`).toBe(LABEL);
  expect(row.source, `${message}: recognized text`).toBe(source);
  expect(row.text, `${message}: label followed by the recognized text`).toBe(`${LABEL}${source}`);
  expect(hanCount(row.source ?? ''), `${message}: no Chinese translation, no interim caption`).toBe(0);
  expect(row.lang ?? '', `${message}: lang of the recognized text`).toMatch(/^en\b/i);
}

/** The failed row sits between two Chinese final captions (AC-1 position). */
function expectBetweenFinals(rows: Row[], index: number): void {
  expect(index, 'a caption before the failed sentence').toBeGreaterThan(0);
  expect(index, 'a caption after the failed sentence').toBeLessThan(rows.length - 1);
  expect(isFinal(rows[index - 1]!), `before the failed sentence: ${JSON.stringify(rows[index - 1])}`).toBe(true);
  expect(isFinal(rows[index + 1]!), `after the failed sentence: ${JSON.stringify(rows[index + 1])}`).toBe(true);
}

async function attachJson(testInfo: TestInfo, name: string, value: unknown): Promise<void> {
  const file = testInfo.outputPath(name);
  await writeFile(file, JSON.stringify(value, null, 2));
  await testInfo.attach(name, { path: file, contentType: 'application/json' });
}

async function attachEvidence(page: Page, testInfo: TestInfo, t0: number): Promise<void> {
  const timeline = await captionTimeline(page).catch(() => []);
  await attachJson(
    testInfo,
    'caption-timeline.json',
    timeline.map((event) => ({ ...event, at: event.at - t0 })),
  );
  const calls = await translationCalls(page).catch(() => []);
  await attachJson(
    testInfo,
    'translation-calls.json',
    calls.map((call) => ({ ...call, at: call.at - t0 })),
  );
  await attachJson(testInfo, 'status-log.json', await statusLog(page).catch(() => []));
}

async function waitUntil(page: Page, epochMs: number): Promise<void> {
  const remaining = epochMs - Date.now();
  if (remaining > 0) await page.waitForTimeout(remaining);
}

async function openCaptionWindow(page: Page): Promise<void> {
  const button = page.locator('#pip-button');
  await expect(button).toBeEnabled();
  await expect(button).toHaveText('弹出字幕小窗');
  await button.click();
  await expect.poll(() => page.evaluate<boolean>('!!(window.documentPictureInPicture && documentPictureInPicture.window)')).toBe(true);
  await expect(button).toHaveText('关闭字幕小窗');
}

/** Opens the page with the failure rules, the status log and the given viewport. */
async function openApp(harness: Harness, rules: OverrideRule[], viewport: { width: number; height: number }): Promise<void> {
  const { page, context } = harness;
  await overrideTranslations(context, rules);
  await context.addInitScript({ content: STATUS_LOG });
  await page.setViewportSize(viewport);
  await page.goto('/');
}

async function startMicrophone(page: Page): Promise<number> {
  await startButton(page).click();
  await expect(statusText(page)).toHaveText(RUNNING, { timeout: 15_000 });
  return captureStartedAt(page);
}

/** Status entries from the first “正在听” up to `until`: the run never left 正在听 and showed no notice (AC-2). */
async function expectStayedRunning(page: Page, until: number): Promise<void> {
  const log = await statusLog(page);
  const since = log.findIndex((entry) => RUNNING.test(entry.status));
  expect(since, 'the run reached 正在听').toBeGreaterThanOrEqual(0);
  const after = log.slice(since).filter((entry) => entry.at <= until);
  expect(after.filter((entry) => !RUNNING.test(entry.status) || entry.notice !== ''), 'always 正在听, no notice').toEqual([]);
}

/** Whether the caption with `id` lies completely inside the visible part of the caption area (scroll area ∩ viewport). */
function fullyVisible(page: Page, id: string): Promise<{ visible: boolean; scrollTop: number }> {
  return page.evaluate<{ visible: boolean; scrollTop: number }>(`(() => {
    const scroller = document.getElementById('caption-scroll');
    const item = document.querySelector('#captions > li.caption[data-segment-id="${id}"]');
    const s = scroller.getBoundingClientRect();
    const r = item.getBoundingClientRect();
    const top = Math.max(s.top, 0);
    const bottom = Math.min(s.bottom, window.innerHeight);
    return { visible: r.top >= top - 1 && r.bottom <= bottom + 1, scrollTop: scroller.scrollTop };
  })()`);
}

async function wheelOverCaptions(page: Page, deltaY: number): Promise<void> {
  const point = await page.evaluate<{ x: number; y: number }>(`(() => {
    const r = document.getElementById('caption-scroll').getBoundingClientRect();
    const top = Math.max(r.top, 0);
    const bottom = Math.min(r.bottom, window.innerHeight);
    return { x: r.left + r.width / 3, y: (top + bottom) / 2 };
  })()`);
  await page.mouse.move(point.x, point.y);
  await page.mouse.wheel(0, deltaY);
}

async function settled(page: Page, id: string): Promise<{ visible: boolean; scrollTop: number }> {
  let previous = -1;
  let current = await fullyVisible(page, id);
  while (Math.abs(current.scrollTop - previous) > 0.5) {
    previous = current.scrollTop;
    await page.waitForTimeout(250);
    current = await fullyVisible(page, id);
  }
  return current;
}

/** AC-4: like a reader, from the bottom wheel up 200 px at a time; the failed caption is fully seen on the way. */
async function readBackFinds(page: Page, id: string): Promise<boolean> {
  await page.locator('#caption-panel').scrollIntoViewIfNeeded();
  await wheelOverCaptions(page, 100_000);
  let state = await settled(page, id);
  for (let steps = 0; !state.visible && state.scrollTop > 0.5 && steps < 200; steps += 1) {
    await wheelOverCaptions(page, -200);
    state = await settled(page, id);
  }
  return state.visible;
}

interface Look {
  failedFontSize: number;
  finalFontSize: number;
  failedBorder: string;
  failedColor: string;
  sourceColor: string;
  labelColor: string;
  labelRects: number;
  noticeBorder: string | null;
  mainOverflowX: number;
  pipOverflowX: number | null;
  pipFailedBorder: string | null;
  pipLabelRects: number | null;
}

/** LF-001～LF-004: computed look of the failed caption next to a Chinese final caption and the notice entry. */
function look(page: Page): Promise<Look> {
  return page.evaluate<Look>(`(() => {
    const css = (el) => getComputedStyle(el);
    const failed = document.querySelector('#captions > li.caption[data-status="failed"]');
    const final = [...document.querySelectorAll('#captions > li.caption[data-status="final"]:not([data-kind])')].find((li) => li.textContent.trim());
    const notice = document.querySelector('#captions > li.caption[data-kind="notice"]');
    const label = failed.querySelector('.caption-failed-label');
    const source = failed.querySelector('.caption-failed-source');
    const scroller = document.getElementById('caption-scroll');
    const win = window.documentPictureInPicture && documentPictureInPicture.window;
    const pipScroll = win ? win.document.querySelector('.pip-scroll') : null;
    const pipFailed = win ? win.document.querySelector('#pip-captions > li.caption[data-status="failed"]') : null;
    const pipLabel = pipFailed ? pipFailed.querySelector('.caption-failed-label') : null;
    return {
      failedFontSize: parseFloat(css(failed).fontSize),
      finalFontSize: parseFloat(css(final).fontSize),
      failedBorder: css(failed).borderLeftStyle,
      failedColor: css(failed).color,
      sourceColor: css(source).color,
      labelColor: css(label).color,
      labelRects: label.getClientRects().length,
      noticeBorder: notice ? css(notice).borderLeftStyle : null,
      mainOverflowX: scroller.scrollWidth - scroller.clientWidth,
      pipOverflowX: pipScroll ? pipScroll.scrollWidth - pipScroll.clientWidth : null,
      pipFailedBorder: pipFailed ? win.getComputedStyle(pipFailed).borderLeftStyle : null,
      pipLabelRects: pipLabel ? pipLabel.getClientRects().length : null,
    };
  })()`);
}

function expectLook(value: Look, captionWindow: boolean): void {
  expect(Math.abs(value.failedFontSize - value.finalFontSize * 0.75), 'failed caption at 0.75 × caption size').toBeLessThanOrEqual(0.5);
  expect(value.failedBorder).toBe('double');
  expect(value.failedColor).toBe('rgb(208, 215, 222)');
  expect(value.sourceColor).toBe('rgb(208, 215, 222)');
  expect(value.labelColor).toBe('rgb(227, 179, 65)');
  expect(value.labelRects, 'the label never breaks into two lines').toBe(1);
  if (value.noticeBorder !== null) expect(value.noticeBorder, 'the notice entry keeps its solid marker').toBe('solid');
  expect(value.mainOverflowX, 'no horizontal scrolling in the caption area').toBeLessThanOrEqual(1);
  if (captionWindow) {
    expect(value.pipOverflowX, 'no horizontal scrolling in the caption window').toBeLessThanOrEqual(1);
    expect(value.pipFailedBorder).toBe('double');
    expect(value.pipLabelRects).toBe(1);
  }
}

/** AC-3 / FR-013: same entries, statuses, texts and kinds in the caption window, and the same `lang`. */
async function expectWindowMirrors(page: Page, openedAt: number): Promise<void> {
  const main = await pageRows(page);
  expect(await pipRows(page)).toEqual(main);
  const samples = await page.evaluate<{ at: number; main: unknown[]; pip: unknown[] }[]>('window.__rtmt.pip.samples.slice()');
  const since = samples.filter((sample) => sample.at >= openedAt);
  expect(since.length, 'caption window samples were taken').toBeGreaterThan(0);
  for (const sample of since) expect(sample.pip).toEqual(sample.main);
}

/** LF-006: nothing of the prototype shows on the page. */
async function expectNoPrototypeMarks(page: Page): Promise<void> {
  const bodyText = await page.locator('body').innerText();
  for (const mark of ['原型控制', '素材第', '待定']) expect(bodyText).not.toContain(mark);
}

async function stopIfRunning(page: Page): Promise<void> {
  if (await stopButton(page).isEnabled().catch(() => false)) await stopButton(page).click().catch(() => undefined);
}

const SENTENCE_FAILS_TWICE = (sentence: number): OverrideRule => ({
  kind: 'final',
  sentence,
  attempt: 'all',
  action: 'error',
  code: 'upstream_unavailable',
});
const SENTENCE_REJECTED = (sentence: number): OverrideRule => ({
  kind: 'final',
  sentence,
  attempt: 'all',
  action: 'error',
  code: 'upstream_rejected',
});

/** The failed sentence's final requests: first request plus exactly one retry, both answered with the error. */
async function failedTwice(page: Page, sentence: number): Promise<string> {
  const calls = finalsOf(await translationCalls(page), sentence);
  expect(calls.map((call) => [call.retranslate, call.overridden]), `final requests of sentence ${sentence}`).toEqual([
    [false, 'error'],
    [false, 'error'],
  ]);
  expect(calls[1]!.text).toBe(calls[0]!.text);
  return calls[0]!.text!;
}

/**
 * AC-2: captions that were already final when the sentence was judged failed never change afterwards, and a later
 * sentence still becomes a Chinese final caption.
 */
async function expectNeighboursUndisturbed(page: Page): Promise<void> {
  const timeline = await captionTimeline(page);
  const failedEvent = timeline.find((event) => event.status === 'failed');
  expect(failedEvent, 'the failed caption shows in the timeline').toBeDefined();
  const entries = captionEntries(timeline);
  for (const events of entries) {
    const index = events[0]!.index;
    if (index >= failedEvent!.index) continue;
    const finalAt = events.find((event) => event.status === 'final')?.at;
    if (finalAt === undefined || finalAt > failedEvent!.at) continue;
    expect(events.filter((event) => event.at > failedEvent!.at), `caption #${index} unchanged after the failure`).toEqual([]);
  }
  const later = entries.filter(
    (events) =>
      events[0]!.index > failedEvent!.index &&
      events.some((event) => event.status === 'final' && event.kind === '' && hanCount(event.text) > 0),
  );
  expect(later.length, 'later sentences are still finalized in Chinese').toBeGreaterThan(0);
}

test.describe('翻译失败的句子留在字幕区', () => {
  test.describe('麦克风', () => {
    // The fake microphone plays the six-sentence meeting material once (`%noloop`, the last flag wins), then silence.
    test.use({ audioSet: 'meeting', extraBrowserArgs: [`--use-file-for-fake-audio-capture=${audioPath('meeting')}%noloop`] });

    test('FAIL-1 麦克风·重试也失败：失败句留在前后两句之间，显示原文与“这句没能翻译”，小窗一致，停止后可翻看，导出含该句', async ({
      harness,
    }, testInfo) => {
      test.setTimeout(300_000);
      const { page } = harness;
      const audio: SpeechAudio = await ensureSpeechAudio('meeting');
      await openApp(
        harness,
        [
          SENTENCE_FAILS_TWICE(3),
          { kind: 'final', sentence: 5, attempt: 'first', action: 'hangul' },
          { kind: 'final', sentence: 5, attempt: 'retranslate', action: 'hangul' },
        ],
        { width: 900, height: 600 },
      );
      // Extra-large captions (as in FIN-1) so the caption area scrolls and reading back is needed.
      await chooseCaptionDisplay(page, '特大');
      const t0 = await startMicrophone(page);
      try {
        await expect(page.locator(FAILED)).toHaveCount(1, { timeout: audio.durationMs + 30_000 });
        const source = await failedTwice(page, 3);

        // The caption window opens after the failure was judged: the failed caption is copied with the rest.
        const openedAt = Date.now();
        await openCaptionWindow(page);
        await waitUntil(page, t0 + audio.durationMs + 30_000);

        // AC-1: one failed caption, between two Chinese finals, its recognized text and the label, nothing Chinese.
        const rows = await pageRows(page);
        expect(rows.filter(isFailed)).toHaveLength(1);
        const index = rows.findIndex(isFailed);
        expectFailedRow(rows[index]!, source, 'failed caption');
        expectBetweenFinals(rows, index);
        for (const row of rows.filter(isFinal)) expect(hanCount(row.text), `Chinese final: ${row.text}`).toBeGreaterThan(0);

        // AC-2: still 正在听; captions before it untouched; later sentences finalized.
        await expectStayedRunning(page, Date.now());
        await expect(statusText(page)).toHaveText(RUNNING);
        await expectNeighboursUndisturbed(page);

        // AC-8: the non-Chinese sentence still shows the notice, never its recognized text.
        const notices = rows.filter((row) => row.kind === 'notice');
        expect(notices.map((row) => row.text)).toEqual([UNTRANSLATED_NOTICE]);
        expect(notices[0]!.text).not.toMatch(/[A-Za-z]{2,}/);

        // AC-3: the caption window shows the same entries (copied on open, then every change mirrored).
        await expectWindowMirrors(page, openedAt);

        // LF-001～LF-004, LF-006.
        expectLook(await look(page), true);
        await expectNoPrototypeMarks(page);
        await page.locator(FAILED).scrollIntoViewIfNeeded();
        await page.screenshot({ path: testInfo.outputPath('failed-caption.png') });

        // AC-4: after 停止 the failed caption is still there and can be read back.
        await stopButton(page).click();
        await expect(statusText(page)).toHaveText(/已停止/);
        const stopped = await pageRows(page);
        expect(stopped.filter(isFailed)).toEqual([rows[index]]);
        expect(await readBackFinds(page, rows[index]!.id), 'failed caption fully seen while reading back').toBe(true);

        // AC-9 / AC-8: export holds the failed line between its neighbours, the finals as shown, no notice.
        const file = await exportCaptions(page);
        expect(file.texts).toEqual(expectedExport(stopped));
        expect(file.texts.filter((text) => text.startsWith(EXPORT_PREFIX))).toEqual([`${EXPORT_PREFIX}${source}`]);
        expect(file.texts).not.toContain(UNTRANSLATED_NOTICE);
      } finally {
        await attachEvidence(page, testInfo, t0);
        await stopIfRunning(page);
      }
    });

    test('FAIL-3 麦克风·直接拒绝：不重试，该句同样保留并标明，运行继续', async ({ harness }, testInfo) => {
      test.setTimeout(240_000);
      const { page } = harness;
      const audio = await ensureSpeechAudio('meeting');
      await openApp(harness, [SENTENCE_REJECTED(2)], { width: 1280, height: 720 });
      const t0 = await startMicrophone(page);
      try {
        await expect(page.locator(FAILED)).toHaveCount(1, { timeout: audio.durationMs + 30_000 });
        const calls = finalsOf(await translationCalls(page), 2);
        expect(calls.map((call) => [call.retranslate, call.overridden]), 'rejected: no retry').toEqual([[false, 'error']]);
        await waitUntil(page, t0 + audio.durationMs + 30_000);
        expect(finalsOf(await translationCalls(page), 2), 'still no retry later').toHaveLength(1);

        const rows = await pageRows(page);
        expect(rows.filter(isFailed)).toHaveLength(1);
        const index = rows.findIndex(isFailed);
        expectFailedRow(rows[index]!, calls[0]!.text!, 'rejected caption');
        expectBetweenFinals(rows, index);
        await expectStayedRunning(page, Date.now());
        await expectNeighboursUndisturbed(page);
      } finally {
        await attachEvidence(page, testInfo, t0);
        await stopIfRunning(page);
      }
    });

    test('FAIL-4 连续 3 句失败：照旧“出错”并提示翻译中断，3 句都留在字幕区并写进导出', async ({ harness }, testInfo) => {
      test.setTimeout(240_000);
      const { page } = harness;
      const audio = await ensureSpeechAudio('meeting');
      await openApp(harness, [SENTENCE_FAILS_TWICE(2), SENTENCE_FAILS_TWICE(3), SENTENCE_FAILS_TWICE(4)], {
        width: 1280,
        height: 720,
      });
      const t0 = await startMicrophone(page);
      try {
        await expect(statusText(page)).toHaveText(ERROR, { timeout: audio.durationMs + 60_000 });
        await expect(page.locator('#notice')).toHaveText(INTERRUPTED);
        const sources = [await failedTwice(page, 2), await failedTwice(page, 3), await failedTwice(page, 4)];

        const rows = await pageRows(page);
        expect(isFinal(rows[0]!), `first caption is the Chinese final of sentence 1: ${JSON.stringify(rows[0])}`).toBe(true);
        expect(rows.filter(isFailed)).toHaveLength(3);
        rows.slice(1, 4).forEach((row, i) => expectFailedRow(row, sources[i]!, `failed caption ${i + 1}`));

        const file = await exportCaptions(page);
        expect(file.texts).toEqual([rows[0]!.text.replace(LINE_BREAKS, ' '), ...sources.map((text) => `${EXPORT_PREFIX}${text}`)]);
        await expect(statusText(page)).toHaveText(ERROR);
      } finally {
        await attachEvidence(page, testInfo, t0);
        await stopIfRunning(page);
      }
    });

    test('FAIL-5 只有没能翻译的句子时也能导出', async ({ harness }, testInfo) => {
      test.setTimeout(240_000);
      const { page } = harness;
      const audio = await ensureSpeechAudio('meeting');
      // Rejections are not counted, so the run goes on; ten rules leave room for the recognizer splitting sentences.
      await openApp(harness, Array.from({ length: 10 }, (_, i) => SENTENCE_REJECTED(i + 1)), { width: 1280, height: 720 });
      const exportButton = page.getByRole('button', { name: '导出字幕', exact: true });
      await expect(exportButton).toBeDisabled();
      const t0 = await startMicrophone(page);
      try {
        await expect(page.locator(FAILED).first()).toBeAttached({ timeout: audio.durationMs + 30_000 });
        expect(await page.locator('#captions > li.caption[data-status="final"]:not([data-kind])').count()).toBe(0);
        await expect(exportButton).toBeEnabled();
        await expect(page.locator('#export-hint')).toBeHidden();

        await waitUntil(page, t0 + audio.durationMs + 30_000);
        await stopButton(page).click();
        await expect(statusText(page)).toHaveText(/已停止/);
        const rows = await pageRows(page);
        expect(rows.length).toBeGreaterThanOrEqual(4);
        expect(rows.filter((row) => !isFailed(row)), 'every sentence failed').toEqual([]);
        const sent = (await translationCalls(page)).filter((call) => call.kind === 'final').map((call) => call.text!);
        expect(rows.map((row) => row.source)).toEqual(sent);

        const file = await exportCaptions(page);
        expect(file.texts).toEqual(sent.map((text) => `${EXPORT_PREFIX}${text.replace(LINE_BREAKS, ' ')}`));
      } finally {
        await attachEvidence(page, testInfo, t0);
        await stopIfRunning(page);
      }
    });
  });

  test.describe('系统声音', () => {
    test.use({ audioSet: 'meeting' });

    test('FAIL-2 系统声音·重试也失败：失败句留在原位，小窗（先打开）同步一致，正在听时导出含该句', async ({ harness }, testInfo) => {
      test.setTimeout(300_000);
      const { page } = harness;
      const audio = await ensureSpeechAudio('meeting');
      await openApp(harness, [SENTENCE_FAILS_TWICE(3)], { width: 1280, height: 720 });
      // The caption window is open before anything is recognized: the failed caption reaches it by mirroring.
      const openedAt = Date.now();
      await openCaptionWindow(page);
      const t0 = await startSystemAudio(harness, 'meeting');
      try {
        await expect(page.locator(FAILED)).toHaveCount(1, { timeout: audio.durationMs + 30_000 });
        const source = await failedTwice(page, 3);
        await waitUntil(page, t0 + audio.durationMs + 30_000);

        const rows = await pageRows(page);
        expect(rows.filter(isFailed)).toHaveLength(1);
        const index = rows.findIndex(isFailed);
        expectFailedRow(rows[index]!, source, 'failed caption');
        expectBetweenFinals(rows, index);
        await expectStayedRunning(page, Date.now());
        await expectNeighboursUndisturbed(page);
        await expectWindowMirrors(page, openedAt);
        // Window styles are checked in FAIL-1 only: with Playwright routing on (the player tab), the caption window's
        // stylesheet may not apply in tests (README, known limitation).
        expectLook(await look(page), false);

        // AC-9 while 正在听.
        await expect(statusText(page)).toHaveText(RUNNING);
        const file = await exportCaptions(page);
        expect(file.texts).toEqual(expectedExport(rows));
        expect(file.texts.filter((text) => text.startsWith(EXPORT_PREFIX))).toEqual([`${EXPORT_PREFIX}${source}`]);
        await expect(statusText(page)).toHaveText(RUNNING);
      } finally {
        await attachEvidence(page, testInfo, t0);
        await stopIfRunning(page);
      }
    });
  });
});
