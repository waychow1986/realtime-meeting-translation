import { writeFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { ensureSpeechAudio } from '../support/tts.js';
import { audioPath } from './audio.js';
import { NOT_RUNNING, RUNNING, captureStartedAt, expect, startButton, statusText, stopButton, test } from './fixtures.js';

/**
 * Feature 012 (AC-6, AC-7): regression guard for TD-1102. The caption window opens at its default size 560×260, which
 * falls into the narrow-window layout (max-width 1099.98 px); after every caption change the newest caption must be
 * completely visible inside the window. Before TD-1102 the caption list grew the window's document instead of
 * scrolling inside `.pip-scroll`, so new captions were appended below the window.
 *
 * Playwright applies the browser context's viewport emulation to the caption window as well (it shows up as a page of
 * the same context), so without TD-1211 the window would be as large as the main page and take the wide layout. The
 * test sets the window page back to the size the app requests (560×260) before anything is shown.
 */

const WINDOW = { width: 560, height: 260 };

/**
 * Installed in the caption window: on every change of `#pip-captions` records whether the newest caption with text lies
 * completely inside `.pip-scroll` ∩ window viewport (1 px tolerance, as FOLLOW_LOG in captionFlow.spec.ts), together
 * with the scroll overflow, the newest caption's height and the scroll area's client height.
 */
const PIP_FOLLOW = `(() => {
  const probe = () => {
    const scroller = document.querySelector('.pip-scroll');
    const items = [...document.querySelectorAll('#pip-captions > li.caption')].filter((li) => (li.textContent || '').trim());
    const last = items[items.length - 1];
    const s = scroller.getBoundingClientRect();
    const top = Math.max(s.top, 0);
    const bottom = Math.min(s.bottom, window.innerHeight);
    let latestVisible = true;
    let lastHeight = 0;
    if (last) {
      const r = last.getBoundingClientRect();
      latestVisible = r.top >= top - 1 && r.bottom <= bottom + 1;
      lastHeight = r.height;
    }
    return {
      at: Date.now(),
      items: items.length,
      lastId: last ? last.dataset.segmentId || '' : '',
      latestVisible,
      overflow: scroller.scrollHeight - scroller.clientHeight,
      documentOverflow: document.documentElement.scrollHeight - window.innerHeight,
      lastHeight,
      scrollerHeight: scroller.clientHeight,
    };
  };
  const log = [];
  window.__rtmtPipProbe = probe;
  window.__rtmtPipFollow = log;
  new MutationObserver(() => log.push(probe())).observe(document.getElementById('pip-captions'), {
    subtree: true, childList: true, characterData: true, attributes: true,
  });
})()`;

interface Probe {
  at: number;
  items: number;
  lastId: string;
  latestVisible: boolean;
  overflow: number;
  documentOverflow: number;
  lastHeight: number;
  scrollerHeight: number;
}

async function openCaptionWindow(page: Page): Promise<Page> {
  const button = page.locator('#pip-button');
  await expect(button).toBeEnabled();
  await expect(button).toHaveText('弹出字幕小窗');
  const [pip] = await Promise.all([page.context().waitForEvent('page'), button.click()]);
  await expect(button).toHaveText('关闭字幕小窗');
  await pip.waitForFunction("!!document.getElementById('pip-captions') && !!document.querySelector('.pip-scroll')");
  return pip;
}

test.describe('字幕小窗默认尺寸（窄窗口布局）', () => {
  // The fake microphone plays the six-sentence meeting material once (`%noloop`, the last flag wins), then silence.
  test.use({ audioSet: 'meeting', extraBrowserArgs: [`--use-file-for-fake-audio-capture=${audioPath('meeting')}%noloop`] });

  test('PIPN-1 小窗以默认 560×260 打开：字幕超出小窗高度后，每次字幕变化时最新一条都完整可见', async ({ harness }, testInfo) => {
    test.setTimeout(240_000);
    const { page } = harness;
    const audio = await ensureSpeechAudio('meeting');
    await page.goto('/');
    // Default caption size 中 (TD-1212): at 特大 one long caption alone is taller than the 260 px window.
    await expect(page.locator('#caption-panel')).toHaveAttribute('data-caption-size', 'm');

    const pip = await openCaptionWindow(page);
    await pip.setViewportSize(WINDOW);
    const size = await pip.evaluate<{ w: number; h: number; narrow: boolean; captionSize: string }>(`({
      w: window.innerWidth,
      h: window.innerHeight,
      narrow: window.matchMedia('(max-width: 1099.98px)').matches,
      captionSize: document.body.dataset.captionSize || '',
    })`);
    expect(size, 'caption window at its default size, in the narrow-window layout, default caption size').toEqual({
      w: 560,
      h: 260,
      narrow: true,
      captionSize: 'm',
    });
    await pip.evaluate(PIP_FOLLOW);

    await startButton(page).click();
    await expect(statusText(page)).toHaveText(RUNNING, { timeout: 15_000 });
    const t0 = await captureStartedAt(page);
    let log: Probe[] = [];
    try {
      const remaining = t0 + audio.durationMs + 30_000 - Date.now();
      if (remaining > 0) await page.waitForTimeout(remaining);
      log = await pip.evaluate<Probe[]>('window.__rtmtPipFollow.slice()');
      const end = await pip.evaluate<Probe>('window.__rtmtPipProbe()');
      await pip.screenshot({ path: testInfo.outputPath('caption-window-560x260.png') });

      const finals = await pip.locator('#pip-captions > li.caption[data-status="final"]').count();
      expect(finals, 'at least 4 Chinese final captions in the caption window').toBeGreaterThanOrEqual(4);
      // Taller than the window: inside .pip-scroll when it scrolls, or as overflow of the window document when the
      // caption list grows the page instead (the TD-1102 regression) — so a regression fails on the visibility check.
      expect(
        Math.max(end.overflow, end.documentOverflow),
        'the captions are taller than the caption window (≥ 100 px)',
      ).toBeGreaterThanOrEqual(100);
      expect(log.length, 'one record per caption change at least').toBeGreaterThanOrEqual(end.items);
      expect(
        log.filter((entry) => entry.lastHeight > entry.scrollerHeight),
        'precondition: every caption fits into the caption area',
      ).toEqual([]);
      expect(
        log.filter((entry) => !entry.latestVisible),
        'after every caption change the newest caption is completely visible in the caption window',
      ).toEqual([]);
      expect(end.latestVisible).toBe(true);
      expect(end.overflow, 'the caption area itself scrolls (≥ 100 px)').toBeGreaterThanOrEqual(100);

      // Sensitivity check (TD-1213): without TD-1102's size containment the same check reports the newest caption as
      // not visible. Only checks the measurement itself; the product is left as it is.
      // The app's CSP (style-src 'self') blocks injected <style> elements; a CSSOM write on the element is allowed.
      const broken = await pip.evaluate<Probe & { contain: string }>(`(() => {
        const scroller = document.querySelector('.pip-scroll');
        scroller.style.setProperty('contain', 'none');
        scroller.scrollTop = scroller.scrollHeight;
        return { ...window.__rtmtPipProbe(), contain: getComputedStyle(scroller).contain };
      })()`);
      expect(broken.contain, 'size containment removed for the self-check').toBe('none');
      expect(broken.latestVisible, 'the check catches the TD-1102 regression').toBe(false);
    } finally {
      const file = testInfo.outputPath('caption-window-follow.json');
      await writeFile(file, JSON.stringify({ size, log: log.map((entry) => ({ ...entry, at: entry.at - t0 })) }, null, 2));
      await testInfo.attach('caption-window-follow.json', { path: file, contentType: 'application/json' });
      if (await stopButton(page).isEnabled().catch(() => false)) {
        await stopButton(page).click().catch(() => undefined);
        await expect(statusText(page)).toHaveText(NOT_RUNNING).catch(() => undefined);
      }
    }
  });
});
