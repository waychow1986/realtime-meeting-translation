import type { Page } from '@playwright/test';
import { phrasesInContext } from '../support/phraseList.js';
import { expect, type FrameRecord } from './fixtures.js';

/**
 * Glossary end-to-end helpers (plan §6.5). The glossary is one document shared by everyone using the environment, so
 * tests only create the reserved sources below, remove leftovers of them first and remove them again afterwards.
 */
export interface Term {
  id: string;
  source: string;
  target: string;
}

export const RESERVED_SOURCES = ['apollo', 'helix', 'kubernetes', 'zephyr', 'apollo plus'];
export const isReserved = (source: string): boolean => {
  const key = source.trim().toLowerCase();
  return RESERVED_SOURCES.includes(key) || key.startsWith('gltest-');
};

export interface ApiResult<T = Record<string, unknown>> {
  status: number;
  body: T;
}

/** Calls the public glossary API as the page would (same Origin); waits and retries on 429. */
export function glossaryApi(baseURL: string) {
  const origin = new URL(baseURL).origin;
  const call = async <T = Record<string, unknown>>(method: string, path: string, body?: unknown): Promise<ApiResult<T>> => {
    for (let attempt = 0; ; attempt += 1) {
      const response = await fetch(`${baseURL}${path}`, {
        method,
        headers: { Origin: origin, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(30_000),
      });
      if (response.status === 429 && attempt < 5) {
        const wait = Number(response.headers.get('retry-after') ?? '1');
        await new Promise((r) => setTimeout(r, Math.min(Math.max(wait, 1), 30) * 1000));
        continue;
      }
      const text = await response.text();
      return { status: response.status, body: (text ? JSON.parse(text) : {}) as T };
    }
  };
  const api = {
    call,
    async list(): Promise<Term[]> {
      const res = await call<{ terms: Term[] }>('GET', '/api/glossary');
      expect(res.status, 'GET /api/glossary').toBe(200);
      return res.body.terms;
    },
    async create(source: string, target: string): Promise<Term> {
      const res = await call<{ term: Term }>('POST', '/api/glossary/terms', { source, target });
      expect(res.status, `create ${source}`).toBe(201);
      return res.body.term;
    },
    async update(id: string, source: string, target: string): Promise<Term> {
      const res = await call<{ term: Term }>('PUT', `/api/glossary/terms/${id}`, { source, target });
      expect(res.status, `update ${source}`).toBe(200);
      return res.body.term;
    },
    async remove(id: string): Promise<void> {
      const res = await call('DELETE', `/api/glossary/terms/${id}`);
      expect([200, 404], `delete ${id}`).toContain(res.status);
    },
    /** Removes every reserved test term (leftovers of earlier runs included). */
    async removeReserved(): Promise<void> {
      for (const term of await api.list()) if (isReserved(term.source)) await api.remove(term.id);
    },
    async find(source: string): Promise<Term | undefined> {
      const key = source.trim().toLowerCase();
      return (await api.list()).find((t) => t.source.trim().toLowerCase() === key);
    },
  };
  return api;
}

export type GlossaryApi = ReturnType<typeof glossaryApi>;

/** The run status text; `getByRole('status')` would also match the glossary toast (also a status region). */
export const runStatus = (page: Page) => page.locator('#status');
export const glossaryButton = (page: Page) => page.getByRole('button', { name: '术语表', exact: true });
export const glossaryPanel = (page: Page) => page.getByRole('complementary', { name: '术语表' });
export const termTable = (page: Page) => page.getByRole('table', { name: '术语列表' });
export const termRow = (page: Page, source: string) =>
  termTable(page)
    .getByRole('row')
    .filter({ has: page.getByRole('cell', { name: source, exact: true }) });
export const toast = (page: Page) => page.locator('#glossary-toast');
export const sourceBox = (page: Page) => page.getByRole('textbox', { name: '外语原文' });
export const targetBox = (page: Page) => page.getByRole('textbox', { name: '希望的中文译法' });

/** Opens the panel and waits until the list (or the empty / error state) is shown. */
export async function openGlossary(page: Page): Promise<void> {
  if ((await glossaryButton(page).getAttribute('aria-expanded')) !== 'true') await glossaryButton(page).click();
  await expect(glossaryPanel(page)).toBeVisible();
  await expect(page.locator('#glossary-body .glossary-loading')).toHaveCount(0, { timeout: 15_000 });
}

/** Sources of the rows in display order. */
export async function listedSources(page: Page): Promise<string[]> {
  return page.locator('#glossary-body tbody tr[data-id] td.src').allTextContents();
}

export async function addTermInPanel(page: Page, source: string, target: string): Promise<void> {
  await page.getByRole('button', { name: '新增术语', exact: true }).click();
  await sourceBox(page).fill(source);
  await targetBox(page).fill(target);
  await glossaryPanel(page).getByRole('button', { name: '保存', exact: true }).click();
}

/** `speech.context` messages the page sent to the Speech service, parsed from the recorded WebSocket frames. */
export function speechContexts(frames: readonly FrameRecord[]): Array<{ at: number; phrases: string[] | undefined }> {
  const out: Array<{ at: number; phrases: string[] | undefined }> = [];
  for (const frame of frames) {
    if (frame.direction !== 'sent' || typeof frame.payload !== 'string') continue;
    if (!/^path:\s*speech\.context\s*$/im.test(frame.payload.split('\r\n\r\n')[0] ?? '')) continue;
    const body = frame.payload.slice(frame.payload.indexOf('\r\n\r\n') + 4);
    try {
      out.push({ at: frame.at, phrases: phrasesInContext(JSON.parse(body)) });
    } catch {
      out.push({ at: frame.at, phrases: undefined });
    }
  }
  return out;
}

/** Final (non-notice) caption texts of the main page in order. */
export async function finalCaptions(page: Page): Promise<string[]> {
  return page.locator('#captions li.caption[data-status="final"]:not([data-kind="notice"])').allTextContents();
}

/** Strings that must never appear in the server log (AC10). */
export const TERM_STRINGS = ['Apollo', '日神号', '日神计划', 'Helix', '盘龙', 'Zephyr', '和风', 'Kubernetes'];
