import type { BrowserContext, Page } from '@playwright/test';
import { SEEN_GUIDE, expect, test } from './fixtures.js';
import {
  addTermInPanel,
  glossaryApi,
  glossaryPanel,
  openGlossary,
  sourceBox,
  targetBox,
  termRow,
  type GlossaryApi,
} from './glossaryHelpers.js';

/** Shared glossary across browsers: GL-05 (AC6, AC12, FR-006, FR-041) and GL-06 (AC17, FR-013). */

let api: GlossaryApi;
let other: BrowserContext | undefined;

test.beforeEach(async ({ server }) => {
  api = glossaryApi(server.baseURL);
  await api.removeReserved();
});

test.afterEach(async () => {
  await other?.close();
  other = undefined;
  await api.removeReserved();
});

/** A brand-new browser profile (no cookies or storage), like another computer or cleared browser data. */
async function otherBrowser(harness: { browser: import('@playwright/test').Browser }, baseURL: string): Promise<Page> {
  other = await harness.browser.newContext({ baseURL, locale: 'zh-CN' });
  await other.addInitScript({ content: SEEN_GUIDE });
  const page = await other.newPage();
  await page.goto('/');
  return page;
}

const save = (page: Page) => glossaryPanel(page).getByRole('button', { name: '保存', exact: true });

test('GL-05 a change made in one browser is what another browser sees (AC6, AC12)', async ({ harness, server }) => {
  const a = harness.page;
  await a.goto('/');
  await openGlossary(a);
  await addTermInPanel(a, 'Zephyr', '和风');
  await expect(termRow(a, 'Zephyr')).toBeVisible();
  await addTermInPanel(a, 'Helix', '盘龙');
  await expect(termRow(a, 'Helix')).toBeVisible();
  await termRow(a, 'Helix').getByRole('button', { name: '修改' }).click();
  await targetBox(a).fill('盘龙平台');
  await save(a).click();
  await expect(termRow(a, 'Helix').getByRole('cell').nth(1)).toHaveText('盘龙平台');
  await termRow(a, 'Zephyr').getByRole('button', { name: '删除' }).click();
  await a.getByRole('dialog', { name: '删除这条术语？' }).getByRole('button', { name: '删除' }).click();
  await expect(termRow(a, 'Zephyr')).toHaveCount(0);

  const b = await otherBrowser(harness, server.baseURL);
  expect(await b.evaluate<number>('localStorage.length + sessionStorage.length')).toBeLessThanOrEqual(1);
  await openGlossary(b);
  await expect(termRow(b, 'Helix').getByRole('cell').nth(1)).toHaveText('盘龙平台');
  await expect(termRow(b, 'Zephyr')).toHaveCount(0);

  // B edits; A sees it after "刷新" (FR-006).
  await termRow(b, 'Helix').getByRole('button', { name: '修改' }).click();
  await targetBox(b).fill('盘龙二代');
  await save(b).click();
  await expect(termRow(b, 'Helix').getByRole('cell').nth(1)).toHaveText('盘龙二代');
  await expect(termRow(a, 'Helix').getByRole('cell').nth(1)).toHaveText('盘龙平台');
  await a.getByRole('button', { name: '刷新' }).click();
  await expect(termRow(a, 'Helix').getByRole('cell').nth(1)).toHaveText('盘龙二代');
  // Reload of the page itself also shows the stored content (nothing is kept in the browser).
  await a.reload();
  await openGlossary(a);
  await expect(termRow(a, 'Helix').getByRole('cell').nth(1)).toHaveText('盘龙二代');
});

test('GL-06 edits of a term deleted by someone else, and last save wins (AC17, FR-013)', async ({ harness, server }) => {
  await api.create('Apollo', '日神号');
  await api.create('Helix', '盘龙');
  await api.create('Zephyr', '和风');
  const a = harness.page;
  await a.goto('/');
  await openGlossary(a);
  const b = await otherBrowser(harness, server.baseURL);
  await openGlossary(b);

  // A is editing Apollo while B deletes it.
  await termRow(a, 'Apollo').getByRole('button', { name: '修改' }).click();
  await targetBox(a).fill('日神计划');
  await termRow(b, 'Apollo').getByRole('button', { name: '删除' }).click();
  await b.getByRole('dialog', { name: '删除这条术语？' }).getByRole('button', { name: '删除' }).click();
  await expect(termRow(b, 'Apollo')).toHaveCount(0);
  await save(a).click();
  await expect(glossaryPanel(a).getByRole('alert').filter({ hasText: '这条术语已被别人删除' })).toHaveText(
    '这条术语已被别人删除，你的修改没有保存。术语表已刷新为最新内容。',
  );
  await expect(termRow(a, 'Apollo')).toHaveCount(0);
  await expect(sourceBox(a)).toHaveCount(0);
  expect(await api.find('Apollo')).toBeUndefined();

  // A deletes a term B has already deleted.
  await termRow(b, 'Helix').getByRole('button', { name: '删除' }).click();
  await b.getByRole('dialog', { name: '删除这条术语？' }).getByRole('button', { name: '删除' }).click();
  await expect(termRow(b, 'Helix')).toHaveCount(0);
  await termRow(a, 'Helix').getByRole('button', { name: '删除' }).click();
  await a.getByRole('dialog', { name: '删除这条术语？' }).getByRole('button', { name: '删除' }).click();
  await expect(glossaryPanel(a).getByRole('alert').filter({ hasText: '已被别人删除' })).toHaveText(
    '“Helix”已被别人删除。术语表已刷新为最新内容。',
  );
  await expect(termRow(a, 'Helix')).toHaveCount(0);

  // A and B both edit Zephyr: the later save wins.
  await termRow(a, 'Zephyr').getByRole('button', { name: '修改' }).click();
  await termRow(b, 'Zephyr').getByRole('button', { name: '修改' }).click();
  await targetBox(a).fill('甲的译法');
  await targetBox(b).fill('乙的译法');
  await save(a).click();
  await expect(termRow(a, 'Zephyr').getByRole('cell').nth(1)).toHaveText('甲的译法');
  await save(b).click();
  await expect(termRow(b, 'Zephyr').getByRole('cell').nth(1)).toHaveText('乙的译法');
  expect((await api.find('Zephyr'))?.target).toBe('乙的译法');
  await a.getByRole('button', { name: '刷新' }).click();
  await expect(termRow(a, 'Zephyr').getByRole('cell').nth(1)).toHaveText('乙的译法');
});
