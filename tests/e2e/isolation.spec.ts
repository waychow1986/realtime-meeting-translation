import { NOT_RUNNING, RUNNING, captionTexts, expect, startButton, statusText, test, trackStates, waitForFinalCaptions } from './fixtures.js';

test.use({ audioSet: 'single' });

const NO_ENTRY = /历史|导出|下载|录音|保存/;
/**
 * "导出字幕" was added on purpose by DLV-20261125-7D9E684D4E7C (export this session's captions) and is the only
 * entry exempted; every other history/export/download/recording/save entry stays forbidden.
 */
const ALLOWED_ENTRIES = new Set(['导出字幕']);

test('IQA-011 字幕只在当前页面可见，刷新后清空且不保留，页面没有历史入口（“导出字幕”除外）', async ({ harness }) => {
  const { page } = harness;
  await page.goto('/');
  await startButton(page).click();
  await expect(statusText(page)).toHaveText(RUNNING, { timeout: 10_000 });
  const captionsA = await waitForFinalCaptions(page, 1, 40_000);

  const pageB = await harness.newPage();
  await pageB.goto('/');
  await pageB.waitForTimeout(8_000);
  const textB = await pageB.locator('body').innerText();
  for (const caption of captionsA) expect(textB).not.toContain(caption);
  expect((await captionTexts(pageB)).filter((text) => text.trim())).toEqual([]);
  await expect(statusText(pageB)).toHaveText(NOT_RUNNING);

  await page.reload();
  await expect(statusText(page)).toHaveText(NOT_RUNNING);
  await page.waitForTimeout(8_000);
  expect((await captionTexts(page)).filter((text) => text.trim())).toEqual([]);
  expect((await trackStates(page)).gumCalls).toBe(0);
  // Only interface preferences (rtmt.guideSeen / rtmt.captionSize, FR-144) may be stored; never caption content.
  const storage = await page.evaluate(() => ({ local: { ...localStorage }, sessionLength: sessionStorage.length }));
  expect(storage.sessionLength).toBe(0);
  for (const [key, value] of Object.entries(storage.local)) {
    expect(key).toMatch(/^rtmt\.(guideSeen|captionSize)$/);
    expect(value).toMatch(/^(1|s|m|l|xl)$/);
  }

  for (const target of [page, pageB]) {
    const entries = await target.locator('button, a, [role="button"], [role="link"]').allInnerTexts();
    for (const entry of entries) {
      if (ALLOWED_ENTRIES.has(entry.trim())) continue;
      expect(entry).not.toMatch(NO_ENTRY);
    }
  }
});
