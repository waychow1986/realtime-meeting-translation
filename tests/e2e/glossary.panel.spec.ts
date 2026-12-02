import type { Page } from '@playwright/test';
import { RUNNING, expect, startButton, stopButton, test, waitForFinalCaptions } from './fixtures.js';
import {
  addTermInPanel,
  glossaryApi,
  glossaryButton,
  glossaryPanel,
  isReserved,
  runStatus,
  listedSources,
  openGlossary,
  sourceBox,
  speechContexts,
  targetBox,
  termRow,
  termTable,
  toast,
  type GlossaryApi,
  type Term,
} from './glossaryHelpers.js';

/** Team glossary panel: GL-01~GL-04, GL-07, GL-11, GL-13 (plan §7.3). */

let api: GlossaryApi;

test.beforeEach(async ({ server }) => {
  api = glossaryApi(server.baseURL);
  await api.removeReserved();
});

test.afterEach(async () => {
  await api.removeReserved();
});

const panel = glossaryPanel;
const save = (page: Page) => panel(page).getByRole('button', { name: '保存', exact: true });

test.describe('GL-01 empty glossary (AC1, AC11, FR-004, LF-007)', () => {
  test.use({ audioSet: 'single' });

  test('shows the empty state without examples and starts recognition without phrases', async ({ harness }) => {
    const { page, frames } = harness;
    // The glossary is shared: back it up, empty it, and restore it afterwards (plan §6.5).
    const backup: Term[] = await api.list();
    try {
      for (const term of backup) await api.remove(term.id);
      await page.goto('/');
      await openGlossary(page);
      await expect(panel(page).getByRole('heading', { name: '术语表还没有术语' })).toBeVisible();
      await expect(panel(page).getByRole('button', { name: '新增第一条术语' })).toBeVisible();
      await expect(termTable(page)).toHaveCount(0);
      await expect(panel(page).getByRole('searchbox', { name: '查找术语' })).toBeHidden();
      await expect(page.locator('#glossary-count')).toHaveText('共 0 条（最多 500 条）');

      await page.getByRole('button', { name: '关闭术语表' }).click();
      await startButton(page).click();
      await expect(runStatus(page)).toHaveText(RUNNING, { timeout: 20_000 });
      await waitForFinalCaptions(page, 1);
      const contexts = speechContexts(frames);
      expect(contexts.length).toBeGreaterThanOrEqual(1);
      expect(contexts.every((c) => c.phrases === undefined)).toBe(true);
      await stopButton(page).click();
    } finally {
      for (const term of backup) {
        if ((await api.find(term.source)) === undefined) await api.create(term.source, term.target);
      }
    }
  });
});

test.describe('GL-02 add, edit, delete, sort and search (AC1~AC3, AC12~AC14)', () => {
  test('manages terms in the panel without login and without changing the run state', async ({ harness }) => {
    const { page } = harness;
    await page.goto('/');
    const stateBefore = await page.evaluate<string>('document.body.dataset.state');
    await openGlossary(page);
    await expect(page.locator('#glossary-panel .glossary-intro')).toHaveText(
      '全团队共用一份。翻译时遇到“原文”，字幕使用这里的“中文译法”。保存后，之后新出现的字幕马上按新译法翻译；已经显示的字幕不变。',
    );
    const others = (await api.list()).filter((t) => !isReserved(t.source)).length;

    await addTermInPanel(page, 'Zephyr', '和风');
    await expect(toast(page)).toContainText('已保存“Zephyr → 和风”。之后新出现的字幕按此译法翻译，已显示的字幕不变。');
    await expect(toast(page)).not.toContainText('识别提示词');
    await addTermInPanel(page, 'apollo', '日神号');
    await expect(termRow(page, 'apollo')).toBeVisible();
    await addTermInPanel(page, 'Helix', '盘龙');
    await expect(termRow(page, 'Helix')).toBeVisible();

    const ours = (await listedSources(page)).filter(isReserved);
    expect(ours).toEqual(['apollo', 'Helix', 'Zephyr']);
    await expect(page.locator('#glossary-count')).toHaveText(`共 ${others + 3} 条（最多 500 条）`);
    await expect(termRow(page, 'Zephyr').getByRole('cell').nth(1)).toHaveText('和风');

    // Edit target, then source (AC3).
    await termRow(page, 'Helix').getByRole('button', { name: '修改' }).click();
    await expect(sourceBox(page)).toHaveValue('Helix');
    await expect(panel(page).getByText('按完整的词匹配，例如 “Helix” 不会匹配 “Helixa” 中的一部分。', { exact: false })).toBeVisible();
    await targetBox(page).fill('盘龙系统');
    await save(page).click();
    await expect(toast(page)).toContainText('已保存“Helix → 盘龙系统”');
    await expect(termRow(page, 'Helix').getByRole('cell').nth(1)).toHaveText('盘龙系统');
    await termRow(page, 'Helix').getByRole('button', { name: '修改' }).click();
    await sourceBox(page).fill('Helix Pro');
    await save(page).click();
    await expect(termRow(page, 'Helix Pro')).toBeVisible();
    await expect(termRow(page, 'Helix')).toHaveCount(0);
    expect((await api.find('Helix Pro'))?.target).toBe('盘龙系统');
    // Clean-up name is reserved via prefix check below.
    await api.remove((await api.find('Helix Pro'))!.id);
    await page.getByRole('button', { name: '刷新' }).click();
    await expect(toast(page)).toContainText('已刷新，术语表已是最新内容。');
    await expect(termRow(page, 'Helix Pro')).toHaveCount(0);

    // Delete: cancel keeps it, confirm removes it (AC13).
    await termRow(page, 'Zephyr').getByRole('button', { name: '删除' }).click();
    const dialog = page.getByRole('dialog', { name: '删除这条术语？' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('“Zephyr → 和风”');
    await expect(dialog).toContainText('删除后不能撤销');
    await dialog.getByRole('button', { name: '取消' }).click();
    await expect(termRow(page, 'Zephyr')).toBeVisible();
    await termRow(page, 'Zephyr').getByRole('button', { name: '删除' }).click();
    await dialog.getByRole('button', { name: '删除' }).click();
    await expect(termRow(page, 'Zephyr')).toHaveCount(0);
    await expect(toast(page)).toContainText('已删除“Zephyr”。之后的新字幕不再按此译法翻译，已显示的字幕不变。');
    expect(await api.find('Zephyr')).toBeUndefined();

    // Search (AC14).
    await api.create('Zephyr', '和风');
    await page.getByRole('button', { name: '刷新' }).click();
    const search = panel(page).getByRole('searchbox', { name: '查找术语' });
    await search.fill('和');
    await expect(termRow(page, 'Zephyr')).toBeVisible();
    await expect(termRow(page, 'apollo')).toHaveCount(0);
    await expect(page.locator('#glossary-count')).toContainText(/^找到 \d+ 条，共 \d+ 条（最多 500 条）/);
    await search.fill('APOL');
    await expect(termRow(page, 'apollo')).toBeVisible();
    await search.fill('无此词GLTEST');
    await expect(panel(page).getByText('没有找到包含“无此词GLTEST”的术语。')).toBeVisible();
    await search.fill('');
    await expect(termRow(page, 'Zephyr')).toBeVisible();

    expect(await page.evaluate<string>('document.body.dataset.state')).toBe(stateBefore);
  });
});

test.describe('GL-03 save rules (AC2, AC19, FR-010, FR-052)', () => {
  test('explains why a term cannot be saved, keeps the input, and the API enforces the same rules', async ({ harness, server }) => {
    const { page } = harness;
    await api.create('Apollo', '日神号');
    await page.goto('/');
    await openGlossary(page);
    const before = await api.list();

    await page.getByRole('button', { name: '新增术语', exact: true }).click();
    await sourceBox(page).fill('　 ');
    await targetBox(page).fill('');
    await save(page).click();
    await expect(panel(page).getByText('请填写原文（不能为空或只有空格）')).toBeVisible();
    await expect(panel(page).getByText('请填写中文译法（不能为空或只有空格）')).toBeVisible();
    await expect(sourceBox(page)).toHaveAttribute('aria-invalid', 'true');

    await sourceBox(page).fill('APOLLO ');
    await targetBox(page).fill('另一个');
    await save(page).click();
    await expect(panel(page).getByText('该原文已存在：“Apollo → 日神号”（英文字母不区分大小写），同一原文只能有一条')).toBeVisible();
    await expect(targetBox(page)).toHaveValue('另一个');

    await sourceBox(page).fill(`GLTEST-${'a'.repeat(94)}`);
    await expect(panel(page).getByText('101 / 100')).toBeVisible();
    await save(page).click();
    await expect(panel(page).getByText('原文最多 100 个字符，现在是 101 个')).toBeVisible();
    await sourceBox(page).fill(`GLTEST-${'a'.repeat(93)}`);
    await targetBox(page).fill('中'.repeat(100));
    await save(page).click();
    await expect(termRow(page, `GLTEST-${'a'.repeat(93)}`)).toBeVisible();

    // Changing only the case of its own source is not a duplicate.
    await termRow(page, 'Apollo').getByRole('button', { name: '修改' }).click();
    await sourceBox(page).fill('apollo');
    await save(page).click();
    await expect(termRow(page, 'apollo')).toBeVisible();

    // The same rules through the public API (FR-052).
    const afterUi = await api.list();
    expect(afterUi.length).toBe(before.length + 1);
    const empty = await api.call('POST', '/api/glossary/terms', { source: ' ', target: '　' });
    expect(empty.status).toBe(400);
    expect(empty.body).toMatchObject({ error: 'invalid_term' });
    const dup = await api.call('POST', '/api/glossary/terms', { source: 'APOLLO', target: 'x' });
    expect(dup.status).toBe(409);
    expect(dup.body).toMatchObject({ error: 'duplicate_source' });
    const long = await api.call('POST', '/api/glossary/terms', { source: 'GLTEST-x', target: '中'.repeat(101) });
    expect(long.body).toMatchObject({ error: 'invalid_term', problems: [{ field: 'target', reason: 'too_long', length: 101 }] });
    expect(await api.list()).toEqual(afterUi);
    expect(server.baseURL).toBeTruthy();
  });
});

test.describe('GL-04 500-term limit (AC19, FR-010)', () => {
  test('cannot add the 501st term but can still edit and delete', async ({ harness }) => {
    test.setTimeout(420_000);
    const { page } = harness;
    const existing = (await api.list()).length;
    for (let i = existing; i < 500; i += 1) await api.create(`GLTEST-${String(i).padStart(3, '0')}`, `测试${i}`);
    await page.goto('/');
    await openGlossary(page);
    await expect(page.locator('#glossary-count')).toHaveText('共 500 条（最多 500 条）。已达上限，不能再新增；请先删除不再使用的术语。');
    await expect(page.getByRole('button', { name: '新增术语', exact: true })).toBeDisabled();
    const full = await api.call('POST', '/api/glossary/terms', { source: 'GLTEST-over', target: '超出' });
    expect(full.status).toBe(409);
    expect(full.body).toMatchObject({ error: 'glossary_full' });

    const ours = (await api.list()).filter((t) => t.source.startsWith('GLTEST-'));
    const first = ours[0]!;
    await panel(page).getByRole('searchbox', { name: '查找术语' }).fill(first.source);
    await termRow(page, first.source).getByRole('button', { name: '修改' }).click();
    await targetBox(page).fill('已修改');
    await save(page).click();
    await expect(termRow(page, first.source).getByRole('cell').nth(1)).toHaveText('已修改');
    await termRow(page, first.source).getByRole('button', { name: '删除' }).click();
    await page.getByRole('dialog', { name: '删除这条术语？' }).getByRole('button', { name: '删除' }).click();
    await expect(termRow(page, first.source)).toHaveCount(0);
    await expect(page.getByRole('button', { name: '新增术语', exact: true })).toBeEnabled();
  });
});

test.describe('GL-07 discard confirmation (AC18, FR-014, LF-010)', () => {
  test('asks before closing with unsaved input; Esc behaves like the close button', async ({ harness }) => {
    const { page } = harness;
    await page.goto('/');
    await openGlossary(page);
    const before = await api.list();
    await page.getByRole('button', { name: '新增术语', exact: true }).click();
    await sourceBox(page).fill('Zephyr');
    await page.getByRole('button', { name: '关闭术语表' }).click();
    const dialog = page.getByRole('dialog', { name: '放弃未保存的修改？' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('关闭后，填写的内容不会保留。');
    await dialog.getByRole('button', { name: '继续编辑' }).click();
    await expect(dialog).toBeHidden();
    await expect(sourceBox(page)).toHaveValue('Zephyr');

    await sourceBox(page).press('Escape');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: '放弃并关闭' }).click();
    await expect(panel(page)).toBeHidden();
    await expect(glossaryButton(page)).toHaveAttribute('aria-expanded', 'false');
    expect(await api.list()).toEqual(before);

    // Nothing typed: closes at once, by button and by Esc.
    await openGlossary(page);
    await page.getByRole('button', { name: '新增术语', exact: true }).click();
    await page.getByRole('button', { name: '关闭术语表' }).click();
    await expect(panel(page)).toBeHidden();
    await openGlossary(page);
    await page.keyboard.press('Escape');
    await expect(panel(page)).toBeHidden();
  });
});

test.describe('GL-11 layout (FR-015, LF-001, LF-002)', () => {
  const topbarRows = (page: Page) =>
    page.evaluate<number>(`(() => {
      const ids = ['h1', '#input-source', '#start-button', '#stop-button', '.status-box', '#display-button', '#pip-button', '#glossary-button', '#guide-open'];
      const mids = [];
      for (const id of ids) {
        const el = document.querySelector(id);
        if (!el || !el.getClientRects().length) continue;
        const r = el.getBoundingClientRect();
        const mid = r.top + r.height / 2;
        if (!mids.some((m) => Math.abs(m - mid) < 12)) mids.push(mid);
      }
      return mids.length;
    })()`);

  for (const [width, height, maxRows] of [
    [1366, 768, 1],
    [1920, 1080, 1],
    [480, 800, 2],
  ] as const) {
    test(`${width}px: the glossary button sits in the control bar (≤ ${maxRows} rows) and the panel fits`, async ({ harness }) => {
      const { page } = harness;
      await page.setViewportSize({ width, height });
      await page.goto('/');
      await expect(glossaryButton(page)).toBeVisible();
      expect(await topbarRows(page)).toBeLessThanOrEqual(maxRows);
      const topbar = await page.locator('.topbar').boundingBox();
      const button = await glossaryButton(page).boundingBox();
      expect(button!.y).toBeGreaterThanOrEqual(topbar!.y);
      expect(button!.y + button!.height).toBeLessThanOrEqual(topbar!.y + topbar!.height);

      await openGlossary(page);
      const box = (await panel(page).boundingBox())!;
      expect(Math.round(box.x + box.width)).toBe(width);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.y).toBeGreaterThanOrEqual(Math.floor(topbar!.y + topbar!.height) - 1);
      const scroll = await page.evaluate<number>('document.scrollingElement.scrollWidth - window.innerWidth');
      expect(scroll).toBeLessThanOrEqual(0);
      if (width >= 1366) {
        // The captions stay visible to the left of the panel (LF-002).
        const captions = (await page.locator('#caption-panel').boundingBox())!;
        expect(box.x - captions.x).toBeGreaterThanOrEqual(780);
        await expect(page.locator('#caption-panel')).toBeVisible();
      }
    });
  }
});

test.describe('GL-13 read and save failures (spec 错误与恢复, LF-008)', () => {
  test.use({ audioSet: 'glossary-short' });

  test('shows the load error with retry, keeps input on a failed save, and captions keep working', async ({ harness }) => {
    const { page } = harness;
    await page.goto('/');
    let failReads = true;
    await page.route('**/api/glossary', (route) => (failReads ? route.abort() : route.continue()));
    await openGlossary(page);
    await expect(panel(page).getByRole('heading', { name: '术语表读取失败' })).toBeVisible();
    await expect(panel(page)).toContainText('网络或服务暂时不可用。字幕照常翻译，不受影响。');
    await panel(page).getByRole('button', { name: '重试' }).click();
    await expect(toast(page)).toContainText('术语表仍然读取失败，请稍后重试。');

    // Captions are not affected while the glossary cannot be read (recognition starts without phrases).
    await startButton(page).click();
    await expect(runStatus(page)).toHaveText(RUNNING, { timeout: 20_000 });
    await waitForFinalCaptions(page, 1);
    await stopButton(page).click();

    failReads = false;
    await panel(page).getByRole('button', { name: '重试' }).click();
    await expect(page.getByRole('button', { name: '新增术语', exact: true })).toBeVisible();

    let failWrites = 1;
    await page.route('**/api/glossary/terms', (route) => {
      if (failWrites > 0) {
        failWrites -= 1;
        return route.abort();
      }
      return route.continue();
    });
    await addTermInPanel(page, 'Zephyr', '和风');
    await expect(panel(page).getByText('保存失败：网络或服务暂时不可用。填写的内容已保留，请再点“保存”重试。')).toBeVisible();
    await expect(sourceBox(page)).toHaveValue('Zephyr');
    await expect(targetBox(page)).toHaveValue('和风');
    await save(page).click();
    await expect(termRow(page, 'Zephyr')).toBeVisible();
    expect((await api.find('Zephyr'))?.target).toBe('和风');
  });
});
