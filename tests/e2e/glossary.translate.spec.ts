import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import type { TranslationLine } from '../../src/shared/contracts.js';
import {
  RUNNING,
  SEEN_GUIDE,
  captionEntries,
  captionTimeline,
  expect,
  startButton,
  stopButton,
  test,
  type CaptionEvent,
} from './fixtures.js';
import {
  TERM_STRINGS,
  finalCaptions,
  glossaryApi,
  glossaryPanel,
  openGlossary,
  runStatus,
  speechContexts,
  targetBox,
  termRow,
  toast,
  type GlossaryApi,
} from './glossaryHelpers.js';

/** Translation follows the glossary: GL-08, GL-09, GL-10, GL-12 (plan §7.3). */

let api: GlossaryApi;

test.beforeEach(async ({ server }) => {
  api = glossaryApi(server.baseURL);
  await api.removeReserved();
});

test.afterEach(async () => {
  await api.removeReserved();
});

async function translate(baseURL: string, text: string, sourceLanguage = 'en-US'): Promise<string> {
  const response = await fetch(`${baseURL}/api/translations`, {
    method: 'POST',
    headers: { Origin: new URL(baseURL).origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind: 'final', text, sourceLanguage }),
    signal: AbortSignal.timeout(60_000),
  });
  expect(response.status).toBe(200);
  const lines = (await response.text())
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as TranslationLine);
  expect(lines.at(-1)).toEqual({ type: 'done' });
  return lines.map((l) => (l.type === 'delta' ? l.text : '')).join('');
}

const HAN = /\p{Script=Han}/u;

test('GL-08 the public translation API follows the glossary (AC4, AC8, AC15, AC16, FR-021, FR-025)', async ({ server }) => {
  test.setTimeout(180_000);
  const apollo = await api.create('Apollo', '日神号');
  await api.create('Helix', '盘龙');
  await api.create('Kubernetes', 'Kubernetes');
  const base = server.baseURL;

  const twice = await translate(base, 'Apollo is faster than before, and apollo is cheaper too.');
  expect(twice.split('日神号').length - 1).toBeGreaterThanOrEqual(2);
  expect(await translate(base, 'The Helix team will join the call.')).toContain('盘龙');
  expect(await translate(base, 'Helixa is a different product from our partner.')).not.toContain('盘龙');
  const kube = await translate(base, 'Kubernetes makes our deployments much simpler.');
  expect(kube).toContain('Kubernetes');
  expect(HAN.test(kube)).toBe(true);
  expect(await translate(base, '我们下周发布Apollo的新版本。', 'zh-CN')).not.toContain('日神号');

  await api.remove(apollo.id);
  expect(await translate(base, 'The Apollo release is scheduled for next Monday.')).not.toContain('日神号');
});

test('GL-08b Latin terms written directly against Japanese or Korean text follow the glossary (AC4, FR-025)', async ({ server }) => {
  test.setTimeout(180_000);
  await api.create('Apollo', '日神号');
  const base = server.baseURL;
  for (const [text, lang] of [
    ['Apolloのチームは、来週、新しいバージョンをリリースします。', 'ja-JP'],
    ['新しいバージョンはApolloを使います。', 'ja-JP'],
    ['Apollo는 다음 주에 출시됩니다.', 'ko-KR'],
  ] as const) {
    const out = await translate(base, text, lang);
    expect(HAN.test(out)).toBe(true);
    expect(out, `${lang} sentence`).toContain('日神号');
  }
});

/** Caption entries (in order) with the time they first appeared and their final text, if any. */
function entriesOf(timeline: CaptionEvent[]) {
  return captionEntries(timeline).map((events) => {
    const finals = events.filter((e) => e.status === 'final');
    return {
      index: events[0]!.index,
      firstAt: events[0]!.at,
      finalAt: finals[0]?.at,
      finalText: finals.at(-1)?.text,
      changedAfter: (at: number) => events.some((e) => e.at > at && e.status === 'final' && e.text !== finals[0]?.text),
    };
  });
}

async function pipRows(page: Page): Promise<{ main: string[][]; pip: string[][] } | null> {
  return page.evaluate(`(() => {
    const win = window.documentPictureInPicture && documentPictureInPicture.window;
    if (!win) return null;
    const rows = (doc, id) => [...doc.querySelectorAll('#' + id + ' > li.caption[data-status="final"]')].map((li) => [li.dataset.segmentId || '', li.textContent]);
    return { main: rows(document, 'captions'), pip: rows(win.document, 'pip-captions') };
  })()`);
}

test.describe('GL-09 changing a term while listening (AC4, AC5, AC9, AC11, LF-011)', () => {
  test.use({ audioSet: 'glossary' });

  test('new captions use the new target at once, earlier ones stay, caption window and export match', async ({ harness }) => {
    test.setTimeout(360_000);
    const { page, frames } = harness;
    await api.create('Apollo', '日神号');
    const sourcesAtStart = (await api.list()).map((t) => t.source).sort();
    await page.goto('/');
    await startButton(page).click();
    await expect(runStatus(page)).toHaveText(RUNNING, { timeout: 20_000 });

    // AC11: the recognition phrases of this run are all sources at the time of "开始".
    await expect.poll(() => speechContexts(frames).filter((c) => c.phrases).length, { timeout: 15_000 }).toBeGreaterThan(0);
    expect([...speechContexts(frames).find((c) => c.phrases)!.phrases!].sort()).toEqual(sourcesAtStart);

    // AC9: the caption window shows the same captions.
    await page.locator('#pip-button').click();
    await expect.poll(async () => (await pipRows(page)) !== null).toBe(true);

    await expect
      .poll(async () => (await finalCaptions(page)).filter((t) => t.includes('日神号')).length, { timeout: 150_000 })
      .toBeGreaterThanOrEqual(2);

    // Change the target in the panel of the same page, without stopping.
    await openGlossary(page);
    await termRow(page, 'Apollo').getByRole('button', { name: '修改' }).click();
    await targetBox(page).fill('日神计划');
    await glossaryPanel(page).getByRole('button', { name: '保存', exact: true }).click();
    await expect(toast(page)).toContainText('已保存“Apollo → 日神计划”');
    await expect(toast(page)).toContainText('识别提示词从下次点击“开始”起按最新术语表设置。');
    const savedAt = Date.now();
    await expect(runStatus(page)).toHaveText(RUNNING);
    await page.getByRole('button', { name: '关闭术语表' }).click();

    // A sentence that started after saving is translated with the new target (AC5).
    await expect
      .poll(
        async () =>
          entriesOf(await captionTimeline(page)).filter((e) => e.firstAt > savedAt && e.finalText?.includes('日神计划')).length,
        { timeout: 150_000 },
      )
      .toBeGreaterThanOrEqual(1);
    const entries = entriesOf(await captionTimeline(page));
    const after = entries.filter((e) => e.firstAt > savedAt && e.finalText !== undefined);
    for (const e of after) expect(e.finalText).not.toContain('日神号');
    // Captions finalized before saving are not rewritten (FR-024).
    const before = entries.filter((e) => e.finalAt !== undefined && e.finalAt < savedAt);
    expect(before.filter((e) => e.finalText?.includes('日神号')).length).toBeGreaterThanOrEqual(2);
    for (const e of before) {
      expect(e.finalText).not.toContain('日神计划');
      expect(e.changedAfter(savedAt)).toBe(false);
    }

    // LF-011: captions are plain text, no marking of glossary words.
    const marks = await page.evaluate<Array<{ children: number; decoration: string }>>(`[...document.querySelectorAll('#captions li.caption[data-status="final"]')]
      .map((li) => ({ children: li.children.length, decoration: getComputedStyle(li).textDecorationLine }))`);
    for (const m of marks) expect(m).toEqual({ children: 0, decoration: 'none' });

    // AC9: caption window rows equal the main page rows.
    const rows = await pipRows(page);
    expect(rows).not.toBeNull();
    expect(rows!.pip).toEqual(rows!.main);
    expect(rows!.pip.some(([, text]) => text?.includes('日神计划'))).toBe(true);

    await stopButton(page).click();
    await expect(runStatus(page)).toHaveText(/已停止/);
    const shown = (await finalCaptions(page)).map((t) => t.replace(/\r\n|[\r\n\u2028\u2029]/g, ' '));
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '导出字幕', exact: true }).click()]);
    const exported = (await readFile((await download.path())!, 'utf8'))
      .split(/\r?\n/)
      .slice(2)
      .filter((l) => l)
      .map((l) => l.replace(/^\d{2}:\d{2}:\d{2} 【英语】/, ''));
    expect(exported).toEqual(shown);
    expect(exported.some((l) => l.includes('日神计划'))).toBe(true);
    expect(exported.some((l) => l.includes('日神号'))).toBe(true);

    // The next "开始" uses the glossary as it is then (FR-031).
    await api.create('Zephyr', '和风');
    const sourcesNow = (await api.list()).map((t) => t.source).sort();
    const restartAt = Date.now();
    await startButton(page).click();
    await expect(runStatus(page)).toHaveText(RUNNING, { timeout: 20_000 });
    await expect
      .poll(() => speechContexts(frames).filter((c) => c.at >= restartAt && c.phrases).length, { timeout: 15_000 })
      .toBeGreaterThan(0);
    expect([...speechContexts(frames).find((c) => c.at >= restartAt && c.phrases)!.phrases!].sort()).toEqual(sourcesNow);
    await stopButton(page).click();
  });
});

test.describe('GL-10 someone else changes a term while I am listening (AC7, AC8)', () => {
  test.use({ audioSet: 'glossary' });

  test('new captions follow the other person’s change and deletion without reloading', async ({ harness, server }) => {
    test.setTimeout(360_000);
    const { page: listener, browser } = harness;
    await api.create('Apollo', '日神号');
    await listener.goto('/');
    await startButton(listener).click();
    await expect(runStatus(listener)).toHaveText(RUNNING, { timeout: 20_000 });
    await expect
      .poll(async () => (await finalCaptions(listener)).filter((t) => t.includes('日神号')).length, { timeout: 150_000 })
      .toBeGreaterThanOrEqual(1);

    // Another computer edits the term in its own page.
    const otherContext = await browser.newContext({ baseURL: server.baseURL, locale: 'zh-CN' });
    try {
      await otherContext.addInitScript({ content: SEEN_GUIDE });
      const editor = await otherContext.newPage();
      await editor.goto('/');
      await openGlossary(editor);
      await termRow(editor, 'Apollo').getByRole('button', { name: '修改' }).click();
      await targetBox(editor).fill('日神计划');
      await glossaryPanel(editor).getByRole('button', { name: '保存', exact: true }).click();
      await expect(toast(editor)).toContainText('已保存“Apollo → 日神计划”');
      const changedAt = Date.now();

      await expect
        .poll(
          async () =>
            entriesOf(await captionTimeline(listener)).filter((e) => e.firstAt > changedAt && e.finalText?.includes('日神计划')).length,
          { timeout: 150_000 },
        )
        .toBeGreaterThanOrEqual(1);
      for (const e of entriesOf(await captionTimeline(listener)).filter((x) => x.firstAt > changedAt && x.finalText)) {
        expect(e.finalText).not.toContain('日神号');
      }

      // Then the other person deletes it: later captions no longer use either target (AC8).
      await termRow(editor, 'Apollo').getByRole('button', { name: '删除' }).click();
      await editor.getByRole('dialog', { name: '删除这条术语？' }).getByRole('button', { name: '删除' }).click();
      await expect(termRow(editor, 'Apollo')).toHaveCount(0);
      const deletedAt = Date.now();
      await expect
        .poll(
          async () => entriesOf(await captionTimeline(listener)).filter((e) => e.firstAt > deletedAt && e.finalText && HAN.test(e.finalText)).length,
          { timeout: 150_000 },
        )
        .toBeGreaterThanOrEqual(2);
      for (const e of entriesOf(await captionTimeline(listener)).filter((x) => x.firstAt > deletedAt && x.finalText)) {
        expect(e.finalText).not.toContain('日神计划');
        expect(e.finalText).not.toContain('日神号');
      }
      await expect(runStatus(listener)).toHaveText(RUNNING);
    } finally {
      await otherContext.close();
    }
    await stopButton(listener).click();
  });
});

test('GL-12 term contents never reach the server log (AC10)', async ({ server }) => {
  test.skip(server.remote, 'the deployed service log is not available through public endpoints');
  const apollo = await api.create('Apollo', '日神号');
  await api.update(apollo.id, 'Apollo', '日神计划');
  await api.create('Helix', '盘龙');
  await api.create('Zephyr', '和风');
  await api.create('Kubernetes', 'Kubernetes');
  await translate(server.baseURL, 'Apollo and Helix run on Kubernetes.');
  await api.call('POST', '/api/glossary/terms', { source: 'APOLLO', target: '重复' });
  await api.removeReserved();
  const testLog = await server.readTestLog();
  expect(testLog).toContain('"route":"/api/glossary/terms"');
  expect(testLog).toContain('"glossaryTerms":3');
  // Everything this worker's server wrote, including GL-08~GL-10 and the panel cases run before.
  const log = await server.readLog();
  for (const s of TERM_STRINGS) expect(log, s).not.toContain(s);
});
