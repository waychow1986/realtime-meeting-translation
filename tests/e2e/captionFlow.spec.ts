import { readFile, writeFile } from 'node:fs/promises';
import type { Page, TestInfo } from '@playwright/test';
import { annotationsOf, ensureSpeechAudio, type SpeechAudio } from '../support/tts.js';
import { audioPath } from './audio.js';
import {
  NOT_RUNNING,
  RUNNING,
  captionEntries,
  captionTimeline,
  captureStartedAt,
  chooseCaptionDisplay,
  expect,
  hanRatio,
  startButton,
  startSystemAudio,
  statusText,
  stopButton,
  test,
  type CaptionEvent,
  type Harness,
} from './fixtures.js';

/**
 * Feature 011 (AC1～AC7): with the six-sentence meeting material every sentence is finalized after it was spoken,
 * the caption area follows the newest caption while the reader stays at the bottom, earlier captions can be read
 * back, and the caption window and the export show the same final captions.
 *
 * FIN-1 / FIN-2 reproduce the reported defect: in a narrow window (≤ 1099.98 px wide) the caption list grew the
 * caption area instead of scrolling inside it, so new captions were appended below the viewport. "The newest caption
 * is fully visible" is therefore judged against the scroll area ∩ viewport (TD-1105), not the scroll area alone.
 */

/**
 * Records, on every change of the caption list, whether the newest caption with text is completely inside the
 * visible part of the scroll area (scroll area rectangle ∩ viewport, 1 px tolerance). The caption window (Document
 * PiP) gets the same log once it opens: `window.__rtmtFollow = { main: [...], pip: [...], pipSize }`.
 */
// Kept as browser source text: the test tsconfig has no DOM lib.
const FOLLOW_LOG = `(() => {
  const log = { main: [], pip: [], pipSize: null };
  Object.defineProperty(window, '__rtmtFollow', { value: log });
  const probe = (win, scroller, list) => {
    const items = [...list.querySelectorAll('li.caption')].filter((li) => li.textContent.trim());
    const last = items[items.length - 1];
    const s = scroller.getBoundingClientRect();
    const top = Math.max(s.top, 0);
    const bottom = Math.min(s.bottom, win.innerHeight);
    let latestVisible = true;
    if (last) {
      const r = last.getBoundingClientRect();
      latestVisible = r.top >= top - 1 && r.bottom <= bottom + 1;
    }
    return {
      at: Date.now(),
      lastId: last ? last.dataset.segmentId || '' : '',
      lastStatus: last ? last.dataset.status || '' : '',
      latestVisible,
      overflow: scroller.scrollHeight - scroller.clientHeight,
      scrollTop: scroller.scrollTop,
    };
  };
  const observeMain = () => {
    const list = document.getElementById('captions');
    const scroller = document.getElementById('caption-scroll');
    if (!list || !scroller) return;
    new MutationObserver(() => {
      const entry = probe(window, scroller, list);
      const jump = document.getElementById('jump-latest');
      entry.jumpVisible = !!jump && !jump.hidden;
      log.main.push(entry);
    }).observe(list, { subtree: true, childList: true, characterData: true, attributes: true });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', observeMain);
  else observeMain();
  if (window.documentPictureInPicture) {
    window.documentPictureInPicture.addEventListener('enter', (event) => {
      const win = event.window;
      log.pipSize = { w: win.innerWidth, h: win.innerHeight };
      const attach = () => {
        const list = win.document.getElementById('pip-captions');
        const scroller = win.document.querySelector('.pip-scroll');
        if (!list || !scroller) return false;
        new MutationObserver(() => {
          const entry = probe(win, scroller, list);
          log.pip.push({ at: entry.at, latestVisible: entry.latestVisible, overflow: entry.overflow });
        }).observe(list, { subtree: true, childList: true, characterData: true, attributes: true });
        return true;
      };
      if (!attach()) setTimeout(attach, 0);
    });
  }
})();`;

interface FollowEntry {
  at: number;
  lastId: string;
  lastStatus: string;
  latestVisible: boolean;
  overflow: number;
  scrollTop: number;
  jumpVisible: boolean;
}

interface FollowLog {
  main: FollowEntry[];
  pip: { at: number; latestVisible: boolean; overflow: number }[];
  pipSize: { w: number; h: number } | null;
}

/** Current state of the main caption area, measured the same way as {@link FOLLOW_LOG}. */
interface ScrollState {
  overflow: number;
  scrollTop: number;
  latestVisible: boolean;
  jumpVisible: boolean;
  finals: number;
  /** Segment ids of the captions completely inside scroll area ∩ viewport (or covering all of it). */
  visibleIds: string[];
  firstVisible: boolean;
}

const SCROLL_STATE = `(() => {
  const scroller = document.getElementById('caption-scroll');
  const items = [...document.querySelectorAll('#captions li.caption')].filter((li) => li.textContent.trim());
  const s = scroller.getBoundingClientRect();
  const top = Math.max(s.top, 0);
  const bottom = Math.min(s.bottom, window.innerHeight);
  const inside = (li) => {
    const r = li.getBoundingClientRect();
    return (r.top >= top - 1 && r.bottom <= bottom + 1) || (r.top <= top + 1 && r.bottom >= bottom - 1);
  };
  const last = items[items.length - 1];
  const jump = document.getElementById('jump-latest');
  return {
    overflow: scroller.scrollHeight - scroller.clientHeight,
    scrollTop: scroller.scrollTop,
    latestVisible: !last || inside(last),
    jumpVisible: !jump.hidden,
    finals: items.filter((li) => li.dataset.status === 'final').length,
    visibleIds: items.filter(inside).map((li) => li.dataset.segmentId || ''),
    firstVisible: items.length > 0 && inside(items[0]),
  };
})()`;

function scrollState(page: Page): Promise<ScrollState> {
  return page.evaluate<ScrollState>(SCROLL_STATE);
}

function followLog(page: Page): Promise<FollowLog> {
  return page.evaluate<FollowLog>('JSON.parse(JSON.stringify(window.__rtmtFollow))');
}

function timelineLength(page: Page): Promise<number> {
  return page.evaluate<number>('window.__rtmt.timeline.length');
}

const FINAL_CAPTIONS = '#captions li.caption[data-status="final"]:not([data-kind])';
const PENDING_CAPTIONS = '#captions li.caption[data-status="interim"], #captions li.caption[data-status="finalizing"]';
const LINE = /^\d{2}:\d{2}:\d{2} (.+)$/;

/** Page-order Chinese final captions (line breaks written as one space, as the export does). */
async function pageFinals(page: Page): Promise<string[]> {
  const texts = await page.locator(FINAL_CAPTIONS).allTextContents();
  return texts.map((text) => text.replace(/\r\n|[\r\n\u2028\u2029]/g, ' ')).filter((text) => text.trim());
}

/** Clicks “导出字幕” and returns the caption texts of the downloaded file (date line and clock times removed). */
async function exportedTexts(page: Page): Promise<string[]> {
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 30_000 }),
    page.getByRole('button', { name: '导出字幕', exact: true }).click(),
  ]);
  expect(await download.failure()).toBeNull();
  const rows = (await readFile(await download.path(), 'utf8')).split(/\r?\n/);
  if (rows.at(-1) === '') rows.pop();
  expect(rows[0]).toMatch(/^导出日期：\d{4}-\d{2}-\d{2}$/);
  expect(rows[1]).toBe('');
  return rows.slice(2).map((row) => {
    const match = LINE.exec(row);
    expect(match, `caption line: ${row}`).not.toBeNull();
    return match![1]!;
  });
}

async function openCaptionWindow(page: Page): Promise<void> {
  const button = page.locator('#pip-button');
  await expect(button).toBeEnabled();
  await expect(button).toHaveText('弹出字幕小窗');
  await button.click();
  await expect.poll(() => page.evaluate<boolean>('!!(window.documentPictureInPicture && documentPictureInPicture.window)')).toBe(true);
  await expect(button).toHaveText('关闭字幕小窗');
}

/** Chinese final captions shown in the caption window, in order (line breaks written as one space). */
function pipFinals(page: Page): Promise<string[]> {
  return page.evaluate<string[]>(`(() => {
    const win = documentPictureInPicture.window;
    if (!win) return [];
    return [...win.document.querySelectorAll('#pip-captions > li.caption[data-status="final"]:not([data-kind])')]
      .map((li) => (li.textContent || '').replace(/\\r\\n|[\\r\\n\\u2028\\u2029]/g, ' '))
      .filter((text) => text.trim());
  })()`);
}

/** Moves the mouse over the caption area (the visible part of it) and turns the wheel like a reader would. */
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

/** Waits until scrollTop stops changing (wheel scrolling may be animated). */
async function settledScrollTop(page: Page): Promise<number> {
  let previous = -1;
  let current = (await scrollState(page)).scrollTop;
  while (Math.abs(current - previous) > 0.5) {
    previous = current;
    await page.waitForTimeout(250);
    current = (await scrollState(page)).scrollTop;
  }
  return current;
}

/**
 * AC4 / FR-007: from the bottom, wheel up 200 px at a time to the top and collect every caption seen inside the
 * visible part of the caption area. Returns the ids seen and whether the first caption was fully visible at the top.
 */
async function readBack(page: Page): Promise<{ seen: Set<string>; firstVisibleAtTop: boolean; steps: number }> {
  const seen = new Set<string>();
  // After 停止 in 系统声音 mode the instructions unfold again (above the captions in a narrow window): like a reader,
  // first bring the caption area into view, then start at its bottom (that layout change keeps scrollTop).
  await page.locator('#caption-panel').scrollIntoViewIfNeeded();
  await wheelOverCaptions(page, 100_000);
  await settledScrollTop(page);
  let state = await scrollState(page);
  state.visibleIds.forEach((id) => seen.add(id));
  let steps = 0;
  while (state.scrollTop > 0.5 && steps < 200) {
    await wheelOverCaptions(page, -200);
    await settledScrollTop(page);
    state = await scrollState(page);
    state.visibleIds.forEach((id) => seen.add(id));
    steps += 1;
  }
  return { seen, firstVisibleAtTop: state.scrollTop <= 0.5 && state.firstVisible, steps };
}

/** Returns to the newest caption (the way back down is the “回到最新字幕 ↓” button when it shows). */
async function backToLatest(page: Page): Promise<void> {
  const jump = page.getByRole('button', { name: '回到最新字幕 ↓' });
  if (await jump.isVisible()) await jump.click();
  else await page.evaluate(`(() => { const s = document.getElementById('caption-scroll'); s.scrollTop = s.scrollHeight; })()`);
  await expect.poll(async () => (await scrollState(page)).latestVisible).toBe(true);
}

/** Caption timeline (status and Chinese text only, times relative to the material start) and the follow log. */
async function attachEvidence(page: Page, testInfo: TestInfo, t0: number): Promise<void> {
  const timeline = await captionTimeline(page);
  await attachJson(
    testInfo,
    'caption-timeline.json',
    timeline.map((event) => ({ at: event.at - t0, index: event.index, status: event.status, kind: event.kind, text: event.text })),
  );
  await attachJson(testInfo, 'follow-log.json', await followLog(page));
}

/** Written next to the screenshots (kept on disk with the list reporter) and attached to the result. */
async function attachJson(testInfo: TestInfo, name: string, value: unknown): Promise<void> {
  const file = testInfo.outputPath(name);
  await writeFile(file, JSON.stringify(value, null, 2));
  await testInfo.attach(name, { path: file, contentType: 'application/json' });
}

/** Latin spellings a correct translation may keep (names, quarter abbreviations). */
const ALLOWED_LATIN = /Michael|Q3/gi;

interface FlowOptions {
  source: '麦克风' | '系统声音';
  viewport: { width: number; height: number };
  captionWindow: boolean;
}

async function startSource(harness: Harness, options: FlowOptions): Promise<number> {
  const { page } = harness;
  if (options.source === '系统声音') return startSystemAudio(harness, 'meeting');
  await startButton(page).click();
  await expect(statusText(page)).toHaveText(RUNNING, { timeout: 15_000 });
  return captureStartedAt(page);
}

async function waitUntil(page: Page, epochMs: number): Promise<void> {
  const remaining = epochMs - Date.now();
  if (remaining > 0) await page.waitForTimeout(remaining);
}

async function runFlow(harness: Harness, testInfo: TestInfo, options: FlowOptions): Promise<void> {
  test.setTimeout(240_000);
  const { page, context } = harness;
  const audio: SpeechAudio = await ensureSpeechAudio('meeting');
  const anchors = annotationsOf('meeting').map((annotation) => new RegExp(annotation.anchor, 'i'));
  expect(audio.timings).toHaveLength(6);
  const jump = page.getByRole('button', { name: '回到最新字幕 ↓' });

  await context.addInitScript({ content: FOLLOW_LOG });
  await page.setViewportSize(options.viewport);
  await page.goto('/');
  // Extra-large captions (as in IQA-119) so the six sentences overflow the caption area at both window sizes.
  await chooseCaptionDisplay(page, '特大');
  const t0 = await startSource(harness, options);
  if (options.captionWindow) await openCaptionWindow(page);
  let attached = false;

  try {
    // Stage A (AC3, FR-006): while the reader stays at the bottom every new caption is fully visible.
    const sixthEnd = t0 + audio.timings[5]!.endMs;
    await expect
      .poll(
        async () => {
          const state = await scrollState(page);
          return state.finals >= 2 && state.overflow >= 100;
        },
        {
          timeout: Math.max(sixthEnd + 30_000 - Date.now(), 30_000),
          message: 'precondition: at least 2 final captions and a caption area that scrolls (≥ 100 px) — it never scrolled',
        },
      )
      .toBe(true);
    const atStageA = await scrollState(page);
    expect(atStageA.finals, 'precondition: the sixth sentence is not final yet').toBeLessThan(6);
    const followA = (await followLog(page)).main;
    expect(followA.length).toBeGreaterThan(0);
    expect(
      followA.filter((entry) => !entry.latestVisible),
      'every caption change while at the bottom leaves the newest caption fully visible',
    ).toEqual([]);
    await page.screenshot({ path: testInfo.outputPath('stage-a-follow.png') });

    // Stage B (AC4, FR-008): reading earlier captions is not interrupted; “回到最新字幕 ↓” brings the newest back.
    await wheelOverCaptions(page, -10_000);
    const scrolledTop = await settledScrollTop(page);
    expect(scrolledTop, 'wheel scrolled to the top').toBeLessThanOrEqual(1);
    const changesBefore = await timelineLength(page);
    await expect.poll(() => timelineLength(page), { timeout: 60_000 }).toBeGreaterThan(changesBefore);
    expect(Math.abs((await scrollState(page)).scrollTop - scrolledTop), 'new captions do not pull the view down').toBeLessThanOrEqual(1);
    await expect(jump).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('stage-b-reading.png') });
    const jumpedAt = Date.now();
    await jump.click();
    await expect(jump).toBeHidden();
    expect((await scrollState(page)).latestVisible, 'newest caption visible after “回到最新字幕 ↓”').toBe(true);

    // Stage C (AC1, AC2, FR-001～FR-004): 30 s after the material ended every sentence is final, in order.
    await waitUntil(page, t0 + audio.durationMs + 30_000);
    const finals = await pageFinals(page);
    const timeline = await captionTimeline(page);
    await attachEvidence(page, testInfo, t0);
    attached = true;
    await page.screenshot({ path: testInfo.outputPath('end.png') });

    expect(await page.locator(PENDING_CAPTIONS).count(), 'no interim caption 30 s after the material ended').toBe(0);
    const shown = (await page.locator('#captions li.caption').allTextContents()).filter((text) => text.trim());
    expect(shown, 'every caption with text is a Chinese final caption').toHaveLength(finals.length);
    expect(finals, 'one final caption per sentence').toHaveLength(6);
    anchors.forEach((anchor, index) => {
      expect(
        finals.flatMap((text, at) => (anchor.test(text) ? [at] : [])),
        `sentence ${index + 1} (${anchor.source}) appears once, in its place`,
      ).toEqual([index]);
    });
    for (const text of finals) expect(hanRatio(text.replace(ALLOWED_LATIN, ''))).toBeGreaterThanOrEqual(0.7);

    const finalEntries = captionEntries(timeline).filter((events) => {
      const last = events[events.length - 1]!;
      return last.status === 'final' && last.kind === '' && last.text.trim();
    });
    expect(finalEntries).toHaveLength(6);
    finalEntries.forEach((events, index) => {
      const firstFinal = events.find((event: CaptionEvent) => event.status === 'final')!;
      expect(
        firstFinal.at - t0,
        `sentence ${index + 1} final within 30 s after it was spoken (ended at ${audio.timings[index]!.endMs} ms)`,
      ).toBeLessThanOrEqual(audio.timings[index]!.endMs + 30_000);
    });
    // The material is played once: nothing new starts after it ended (+10 s for the last translation).
    const lateStarts = captionEntries(timeline).filter((events) => events[0]!.at > t0 + audio.durationMs + 10_000);
    expect(lateStarts, 'no caption started after the material ended').toEqual([]);

    const followAfterJump = (await followLog(page)).main.filter((entry) => entry.at > jumpedAt);
    expect(followAfterJump.filter((entry) => !entry.latestVisible), 'follows again after “回到最新字幕 ↓”').toEqual([]);

    // Stage E, caption window (AC7, FR-009): same final captions, and it always showed the newest one.
    if (options.captionWindow) {
      expect(await pipFinals(page)).toEqual(finals);
      const log = await followLog(page);
      await attachJson(testInfo, 'caption-window-size.json', log.pipSize);
      expect(log.pip.length).toBeGreaterThan(0);
      expect(log.pip.filter((entry) => !entry.latestVisible), 'caption window always shows the newest caption').toEqual([]);
    }

    // Stage D (AC4, FR-007): every final caption can be read back, while running and after stopping.
    const ids = await page.locator(FINAL_CAPTIONS).evaluateAll((items) =>
      items.map((item) => (item as unknown as { dataset: { segmentId?: string } }).dataset.segmentId ?? ''),
    );
    const running = await readBack(page);
    expect([...ids].filter((id) => !running.seen.has(id)), 'all final captions seen while scrolling back (running)').toEqual([]);
    expect(running.firstVisibleAtTop, 'first caption fully visible at the top (running)').toBe(true);
    await page.screenshot({ path: testInfo.outputPath('stage-d-top.png') });
    await backToLatest(page);

    await stopButton(page).click();
    await expect(statusText(page)).toHaveText(/已停止/);
    const stopped = await readBack(page);
    expect([...ids].filter((id) => !stopped.seen.has(id)), 'all final captions seen while scrolling back (stopped)').toEqual([]);
    expect(stopped.firstVisibleAtTop, 'first caption fully visible at the top (stopped)').toBe(true);

    // Stage E, export (AC7, FR-010): the exported captions are the page's final captions.
    expect(await exportedTexts(page)).toEqual(finals);

    // LF-006: nothing of the prototype shows on the page.
    const bodyText = await page.locator('body').innerText();
    expect(bodyText).not.toContain('原型控制');
    expect(bodyText).not.toContain('素材第');
  } finally {
    if (!attached) await attachEvidence(page, testInfo, t0).catch(() => undefined);
    if (await stopButton(page).isEnabled().catch(() => false)) {
      await stopButton(page).click().catch(() => undefined);
      await expect(statusText(page)).toHaveText(NOT_RUNNING).catch(() => undefined);
    }
  }
}

const NARROW = { width: 900, height: 600 };
const WIDE = { width: 1280, height: 600 };

test.describe('会议 6 句：逐句定稿，字幕区跟随、可往回翻看', () => {
  test.describe('麦克风', () => {
    // The fake microphone plays the material once (`%noloop`, the last flag wins), then silence.
    test.use({ audioSet: 'meeting', extraBrowserArgs: [`--use-file-for-fake-audio-capture=${audioPath('meeting')}%noloop`] });

    test('FIN-1 麦克风·窄窗口：会议 6 句逐句定稿，字幕区跟随到最新、可往回翻看，小窗与导出一致', async ({ harness }, testInfo) => {
      await runFlow(harness, testInfo, { source: '麦克风', viewport: NARROW, captionWindow: true });
    });

    test('FIN-3 麦克风·宽窗口：会议 6 句逐句定稿，字幕区跟随到最新、可往回翻看，导出一致', async ({ harness }, testInfo) => {
      await runFlow(harness, testInfo, { source: '麦克风', viewport: WIDE, captionWindow: false });
    });
  });

  test.describe('系统声音', () => {
    test.use({ audioSet: 'meeting' });

    test('FIN-2 系统声音·窄窗口：会议 6 句逐句定稿，字幕区跟随到最新、可往回翻看，小窗与导出一致', async ({ harness }, testInfo) => {
      await runFlow(harness, testInfo, { source: '系统声音', viewport: NARROW, captionWindow: true });
    });

    test('FIN-4 系统声音·宽窗口：会议 6 句逐句定稿，字幕区跟随到最新、可往回翻看，导出一致', async ({ harness }, testInfo) => {
      await runFlow(harness, testInfo, { source: '系统声音', viewport: WIDE, captionWindow: false });
    });
  });
});
