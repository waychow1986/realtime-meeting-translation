import type { Page } from '@playwright/test';
import { FAILED_LABEL, isMarkedFailed, settledSlots, type ShownRow } from './captionVerdict.js';
import { expect } from './fixtures.js';
import type { OverrideRule, TranslationCall } from './translationOverride.js';

/**
 * Feature 013 (plan §3.3): reads the caption rows of the main page and of the caption window for the shared verdict
 * (captionVerdict.ts), and waits for settled entries instead of Chinese finals only (TD-1304).
 */

// Kept as browser source text: the test tsconfig has no DOM lib.
const ROWS = (listSelector: string, win: string) => `(() => {
  const win = ${win};
  const list = win && win.document.querySelector(${JSON.stringify(listSelector)});
  if (!list) return [];
  return [...list.querySelectorAll('li.caption')]
    .map((li) => {
      const label = li.querySelector('.caption-failed-label');
      const source = li.querySelector('.caption-failed-source');
      return {
        id: li.dataset.segmentId || '',
        status: li.dataset.status || '',
        kind: li.dataset.kind || '',
        text: li.textContent || '',
        label: label ? label.textContent : null,
        source: source ? source.textContent : null,
      };
    })
    .filter((row) => row.text.trim());
})()`;

/** Main-page caption rows with text, in DOM order. */
export function mainRows(page: Page): Promise<ShownRow[]> {
  return page.evaluate<ShownRow[]>(ROWS('#captions', 'window'));
}

/** Caption-window rows with text, in DOM order; [] when the window is not open. */
export function pipRows(page: Page): Promise<ShownRow[]> {
  return page.evaluate<ShownRow[]>(
    ROWS('#pip-captions', '(window.documentPictureInPicture && documentPictureInPicture.window) || null'),
  );
}

/** `innerText` of the recognized text of every marked failed sentence on the main page (TD-1309). */
export function failedSourceTexts(page: Page): Promise<string[]> {
  return page.evaluate<string[]>(`[...document.querySelectorAll('#captions li.caption[data-status="failed"]')]
    .filter((li) => {
      const label = li.querySelector('.caption-failed-label');
      return label && label.textContent === ${JSON.stringify(FAILED_LABEL)};
    })
    .map((li) => { const source = li.querySelector('.caption-failed-source'); return source ? source.innerText : ''; })`);
}

/** Settled entries: finals with text (Chinese finals and notices, as waitForFinalCaptions counts) or marked failed. */
export function settledCount(rows: ShownRow[]): number {
  return rows.filter((row) => (row.status === 'final' && row.text.trim()) || isMarkedFailed(row)).length;
}

/**
 * Waits until the main page holds at least `count` settled entries (TD-1304). Without a failed sentence this is
 * fixtures.ts `waitForFinalCaptions`; with one, the failed sentence counts as its sentence, so the case does not
 * wait for a Chinese final that never comes.
 */
export async function waitForSettledCaptions(page: Page, count: number, timeoutMs = 90_000): Promise<ShownRow[]> {
  await expect.poll(async () => settledCount(await mainRows(page)), { timeout: timeoutMs }).toBeGreaterThanOrEqual(count);
  return mainRows(page);
}

/** TD-1312: the sentence's first final request and every retry fail as the server reports an unavailable model. */
export function failSentence(sentence: number): OverrideRule {
  return { kind: 'final', sentence, attempt: 'all', action: 'error', code: 'upstream_unavailable' };
}

/** Sentences (1-based, ascending) whose final requests were answered by an injected error. */
export function overriddenSentences(calls: TranslationCall[]): number[] {
  return [...new Set(calls.filter((call) => call.overridden === 'error').map((call) => call.sentence ?? 0))].sort((a, b) => a - b);
}

/** Sentence numbers (1-based) of the marked failed sentences among the settled entries. */
export function failedSentences(rows: ShownRow[]): number[] {
  return settledSlots(rows).flatMap((slot) => (slot.kind === 'failed' ? [slot.sentence] : []));
}
