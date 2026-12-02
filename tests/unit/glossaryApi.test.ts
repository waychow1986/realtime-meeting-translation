import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp, DEFAULT_LIMITS, type RateLimits } from '../../src/server/http/app.js';
import { loadConfig } from '../../src/server/config.js';
import { createLogger } from '../../src/server/logger.js';
import { createGlossaryService } from '../../src/server/glossary/service.js';
import type { Translator, TranslateOptions } from '../../src/server/translation/translator.js';
import type { TranslationRequest } from '../../src/shared/contracts.js';
import type { GlossaryTerm } from '../../src/shared/glossary.js';
import { MemoryLogSink } from '../support/memoryLogSink.js';
import { MemoryStore } from '../support/memoryGlossaryStore.js';

const SECRET = 'unit-glossary-secret-key-123';
const SAME = { origin: 'http://app.test', host: 'app.test', 'sec-fetch-site': 'same-origin' };
const READ_SAME = { host: 'app.test', 'sec-fetch-site': 'same-origin' };
const JSON_HEADERS = { ...SAME, 'content-type': 'application/json' };
const TERM_TEXTS = ['Apollo', '日神号', 'Helix', '盘龙', 'Zephyr', '和风'];

let webRoot: string;
beforeAll(async () => {
  webRoot = await mkdtemp(path.join(os.tmpdir(), 'web-root-'));
  await writeFile(path.join(webRoot, 'index.html'), '<!doctype html><title>t</title>');
});
afterAll(async () => {
  await rm(webRoot, { recursive: true, force: true });
});

interface Harness {
  app: FastifyInstance;
  sink: MemoryLogSink;
  store: MemoryStore;
  calls: Array<{ request: TranslationRequest; options: TranslateOptions }>;
}

async function harness(limits: Partial<RateLimits> = {}, output = '日神号发布了'): Promise<Harness> {
  const sink = new MemoryLogSink();
  const store = new MemoryStore();
  const calls: Harness['calls'] = [];
  const translator: Translator = {
    async translate(request, options) {
      calls.push({ request, options });
      options.onDelta(output);
      const glossary = options.glossary ?? [];
      return {
        ok: true,
        deltaCount: 1,
        ttfbMs: 5,
        model: 'gpt-5.1-2025-11-13',
        ...(request.kind === 'final' && glossary.length > 0
          ? { glossaryMissed: glossary.filter((t) => !output.includes(t.target)).length }
          : {}),
      };
    },
  };
  const app = await buildApp({
    config: loadConfig({
      AIDH_DEP_SPEECH_ENDPOINT: 'speech.example:443',
      AIDH_DEP_SPEECH_STT_HOST: 'eastus2.stt.speech.microsoft.com:443',
      AIDH_DEP_SPEECH_REGION: 'eastus2',
      AIDH_DEP_SPEECH_AUTH_MODE: 'credential',
      AIDH_DEP_SPEECH_KEY: SECRET,
      AIDH_DEP_CHAT_MODEL_ENDPOINT: 'llm.example:443',
      AIDH_DEP_CHAT_MODEL_DEPLOYMENT: 'gpt-5.1',
      AIDH_DEP_CHAT_MODEL_AUTH_MODE: 'credential',
      AIDH_DEP_CHAT_MODEL_KEY: SECRET,
      AIDH_DEP_GLOSSARY_STORE_ENDPOINT: 'glossary.blob.example:443',
      AIDH_DEP_GLOSSARY_STORE_ACCOUNT: 'glossaryunit',
      AIDH_DEP_GLOSSARY_STORE_CONTAINER: 'glossary',
      AIDH_DEP_GLOSSARY_STORE_AUTH_MODE: 'platform-identity',
    }),
    logger: createLogger({ level: 'info', destination: sink }),
    tokenService: { getToken: async () => 'speech-token-abc' },
    translator,
    webRoot,
    glossary: createGlossaryService({ store, matchTimeoutMs: 100 }),
    limits: { ...DEFAULT_LIMITS, ...limits },
  });
  await app.ready();
  return { app, sink, store, calls };
}

const create = (app: FastifyInstance, payload: unknown, headers: Record<string, string> = JSON_HEADERS) =>
  app.inject({ method: 'POST', url: '/api/glossary/terms', headers, payload: payload as object });

const expectNoTermContents = (sink: MemoryLogSink) => {
  for (const text of TERM_TEXTS) expect(sink.raw()).not.toContain(text);
};

describe('GET /api/glossary (AC1, AC12)', () => {
  it('returns an empty list with the limits and no-store', async () => {
    const { app } = await harness();
    const res = await app.inject({ method: 'GET', url: '/api/glossary', headers: READ_SAME });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ terms: [], maxTerms: 500, maxChars: 100 });
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    await app.close();
  });

  it('accepts same-origin page reads without Origin and requests with a matching Origin (TD-1017)', async () => {
    const { app } = await harness();
    for (const headers of [READ_SAME, { host: 'app.test', origin: 'http://app.test' }]) {
      expect((await app.inject({ method: 'GET', url: '/api/glossary', headers })).statusCode).toBe(200);
    }
    await app.close();
  });

  it.each([
    { host: 'app.test' },
    { host: 'app.test', 'sec-fetch-site': 'cross-site' },
    { host: 'app.test', 'sec-fetch-site': 'same-site', origin: 'http://app.test' },
    { host: 'app.test', origin: 'http://evil.test' },
  ])('rejects other callers with 403: %o', async (headers) => {
    const { app } = await harness();
    const res = await app.inject({ method: 'GET', url: '/api/glossary', headers });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: 'forbidden_origin' });
    await app.close();
  });

  it('rate limits reads with Retry-After (TD-1016)', async () => {
    const { app } = await harness({ glossaryReadPerMinute: 2 });
    for (let i = 0; i < 2; i += 1) await app.inject({ method: 'GET', url: '/api/glossary', headers: READ_SAME });
    const res = await app.inject({ method: 'GET', url: '/api/glossary', headers: READ_SAME });
    expect(res.statusCode).toBe(429);
    expect(res.json()).toEqual({ error: 'rate_limited' });
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    await app.close();
  });

  it('returns 502 and logs upstream_error when the store cannot be read', async () => {
    const { app, sink, store } = await harness();
    store.failReads = true;
    const res = await app.inject({ method: 'GET', url: '/api/glossary', headers: READ_SAME });
    expect(res.statusCode).toBe(502);
    expect(res.json()).toEqual({ error: 'upstream_unavailable' });
    const record = sink.records().find((r) => r.event === 'upstream_error');
    expect(record).toMatchObject({ level: 'warn', upstream: 'glossary-store', errorCode: 'upstream_unavailable', upstreamStatus: 503 });
    await app.close();
  });
});

describe('POST /api/glossary/terms (AC2, AC19, FR-052)', () => {
  it('creates a term and returns it with the whole list; no login needed (AC12)', async () => {
    const { app, sink } = await harness();
    const res = await create(app, { source: ' Apollo ', target: '日神号' });
    expect(res.statusCode).toBe(201);
    const body = res.json() as { term: GlossaryTerm; terms: GlossaryTerm[] };
    expect(body.term).toMatchObject({ source: 'Apollo', target: '日神号' });
    expect(body.terms).toEqual([body.term]);
    const list = await app.inject({ method: 'GET', url: '/api/glossary', headers: READ_SAME });
    expect((list.json() as { terms: GlossaryTerm[] }).terms).toEqual([body.term]);
    expect(sink.records().find((r) => r.route === '/api/glossary/terms')).toMatchObject({ method: 'POST', status: 201 });
    expectNoTermContents(sink);
    await app.close();
  });

  it.each([
    ['extra field', { source: 'a', target: 'b', id: 'x' }],
    ['missing field', { source: 'a' }],
    ['non-string', { source: 1, target: 'b' }],
    ['over 400 code points', { source: 'a'.repeat(401), target: 'b' }],
    ['array body', [{ source: 'a', target: 'b' }]],
  ])('rejects %s with invalid_request', async (_label, payload) => {
    const { app, store } = await harness();
    const res = await create(app, payload);
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: 'invalid_request' });
    expect(store.writes).toBe(0);
    await app.close();
  });

  it('reports empty and too-long values field by field', async () => {
    const { app, store } = await harness();
    const res = await create(app, { source: '　 ', target: '中'.repeat(101) });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({
      error: 'invalid_term',
      problems: [
        { field: 'source', reason: 'empty' },
        { field: 'target', reason: 'too_long', length: 101 },
      ],
    });
    expect(store.writes).toBe(0);
    await app.close();
  });

  it('rejects a duplicate source with the conflicting id and latest list', async () => {
    const { app } = await harness();
    const first = (await create(app, { source: 'Apollo', target: '日神号' })).json() as { term: GlossaryTerm };
    const res = await create(app, { source: 'APOLLO ', target: '另一个' });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: 'duplicate_source', conflictId: first.term.id, terms: [first.term] });
    await app.close();
  });

  it('rejects the 501st term with glossary_full', async () => {
    const { app, store } = await harness();
    store.seed(Array.from({ length: 500 }, (_, i) => ({ source: `T${i}`, target: `译${i}` })));
    const res = await create(app, { source: 'Apollo', target: '日神号' });
    expect(res.statusCode).toBe(409);
    const body = res.json() as { error: string; terms: unknown[] };
    expect(body.error).toBe('glossary_full');
    expect(body.terms).toHaveLength(500);
    await app.close();
  });

  it.each([
    ['no Origin', { host: 'app.test', 'content-type': 'application/json' }],
    ['cross-site', { ...JSON_HEADERS, 'sec-fetch-site': 'cross-site' }],
    ['other origin', { ...JSON_HEADERS, origin: 'http://evil.test' }],
  ])('rejects writes with %s', async (_label, headers) => {
    const { app } = await harness();
    const res = await create(app, { source: 'Apollo', target: '日神号' }, headers);
    expect(res.statusCode).toBe(403);
    await app.close();
  });

  it('returns 502 without changing anything when the store write fails', async () => {
    const { app, sink, store } = await harness();
    store.failWrites = true;
    const res = await create(app, { source: 'Apollo', target: '日神号' });
    expect(res.statusCode).toBe(502);
    expect(res.json()).toEqual({ error: 'upstream_unavailable' });
    expect(store.doc).toBeNull();
    expect(sink.records().some((r) => r.event === 'upstream_error' && r.upstream === 'glossary-store')).toBe(true);
    expectNoTermContents(sink);
    await app.close();
  });

  it('rate limits writes (create, update and delete together)', async () => {
    const { app } = await harness({ glossaryWritePerMinute: 2 });
    const a = (await create(app, { source: 'Apollo', target: '日神号' })).json() as { term: GlossaryTerm };
    await app.inject({ method: 'DELETE', url: `/api/glossary/terms/${a.term.id}`, headers: SAME });
    const res = await create(app, { source: 'Helix', target: '盘龙' });
    expect(res.statusCode).toBe(429);
    expect(res.headers['retry-after']).toBeDefined();
    await app.close();
  });
});

describe('PUT and DELETE /api/glossary/terms/:id (AC3, AC17)', () => {
  it('updates a term, allowing a case-only change of its own source', async () => {
    const { app } = await harness();
    const { term } = (await create(app, { source: 'apollo', target: '日神号' })).json() as { term: GlossaryTerm };
    const res = await app.inject({
      method: 'PUT',
      url: `/api/glossary/terms/${term.id}`,
      headers: JSON_HEADERS,
      payload: { source: 'Apollo', target: '日神计划' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      term: { id: term.id, source: 'Apollo', target: '日神计划' },
      terms: [{ id: term.id, source: 'Apollo', target: '日神计划' }],
    });
    expect(
      (await app.inject({ method: 'GET', url: '/api/glossary', headers: READ_SAME })).json(),
    ).toMatchObject({ terms: [{ source: 'Apollo', target: '日神计划' }] });
    await app.close();
  });

  it('rejects a source equal to another term with 409', async () => {
    const { app } = await harness();
    const a = (await create(app, { source: 'Apollo', target: '日神号' })).json() as { term: GlossaryTerm };
    const b = (await create(app, { source: 'Helix', target: '盘龙' })).json() as { term: GlossaryTerm };
    const res = await app.inject({
      method: 'PUT',
      url: `/api/glossary/terms/${b.term.id}`,
      headers: JSON_HEADERS,
      payload: { source: ' apollo', target: '盘龙' },
    });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ error: 'duplicate_source', conflictId: a.term.id });
    await app.close();
  });

  it('deletes a term, and reports term_not_found with the latest list afterwards', async () => {
    const { app } = await harness();
    const a = (await create(app, { source: 'Apollo', target: '日神号' })).json() as { term: GlossaryTerm };
    const b = (await create(app, { source: 'Helix', target: '盘龙' })).json() as { term: GlossaryTerm };
    const del = await app.inject({ method: 'DELETE', url: `/api/glossary/terms/${a.term.id}`, headers: SAME });
    expect(del.statusCode).toBe(200);
    expect(del.json()).toEqual({ terms: [b.term] });
    const again = await app.inject({ method: 'DELETE', url: `/api/glossary/terms/${a.term.id}`, headers: SAME });
    expect(again.statusCode).toBe(404);
    expect(again.json()).toEqual({ error: 'term_not_found', terms: [b.term] });
    const put = await app.inject({
      method: 'PUT',
      url: `/api/glossary/terms/${a.term.id}`,
      headers: JSON_HEADERS,
      payload: { source: 'Apollo', target: '新' },
    });
    expect(put.statusCode).toBe(404);
    expect(put.json()).toEqual({ error: 'term_not_found', terms: [b.term] });
    await app.close();
  });

  it.each(['PUT', 'DELETE'] as const)('%s rejects malformed ids with invalid_request', async (method) => {
    const { app } = await harness();
    const res = await app.inject({
      method,
      url: '/api/glossary/terms/not-a-uuid',
      headers: method === 'PUT' ? JSON_HEADERS : SAME,
      ...(method === 'PUT' ? { payload: { source: 'a', target: 'b' } } : {}),
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: 'invalid_request' });
    await app.close();
  });

  it('logs the route template, never the id', async () => {
    const { app, sink } = await harness();
    const a = (await create(app, { source: 'Apollo', target: '日神号' })).json() as { term: GlossaryTerm };
    await app.inject({ method: 'DELETE', url: `/api/glossary/terms/${a.term.id}`, headers: SAME });
    expect(sink.records().find((r) => r.method === 'DELETE')).toMatchObject({ route: '/api/glossary/terms/:id', status: 200 });
    expect(sink.raw()).not.toContain(a.term.id);
    await app.close();
  });
});

describe('POST /api/translations with the glossary (AC4, AC5, AC8, AC10, TD-1006)', () => {
  const translate = (app: FastifyInstance, payload: object) =>
    app.inject({ method: 'POST', url: '/api/translations', headers: JSON_HEADERS, payload });

  it('passes only the matched terms read at request time, and logs counts only', async () => {
    const { app, sink, calls } = await harness();
    await create(app, { source: 'Apollo', target: '日神号' });
    await create(app, { source: 'Helix', target: '盘龙' });
    const res = await translate(app, { kind: 'final', text: 'apollo ships today', sourceLanguage: 'en-US' });
    expect(res.statusCode).toBe(200);
    expect(calls[0]?.options.glossary).toEqual([{ source: 'Apollo', target: '日神号' }]);
    const done = sink.records().find((r) => r.event === 'translation_completed');
    expect(done).toMatchObject({ glossaryTerms: 1, glossaryMissed: 0 });
    expectNoTermContents(sink);
    await app.close();
  });

  it('uses a change saved just before the request, and stops after deletion (AC5, AC8)', async () => {
    const { app, calls } = await harness();
    const { term } = (await create(app, { source: 'Apollo', target: '日神号' })).json() as { term: GlossaryTerm };
    await app.inject({
      method: 'PUT',
      url: `/api/glossary/terms/${term.id}`,
      headers: JSON_HEADERS,
      payload: { source: 'Apollo', target: '日神计划' },
    });
    await translate(app, { kind: 'partial', text: 'Apollo', sourceLanguage: 'en-US' });
    expect(calls.at(-1)?.options.glossary).toEqual([{ source: 'Apollo', target: '日神计划' }]);
    await app.inject({ method: 'DELETE', url: `/api/glossary/terms/${term.id}`, headers: SAME });
    await translate(app, { kind: 'final', text: 'Apollo', sourceLanguage: 'en-US' });
    expect(calls.at(-1)?.options.glossary).toEqual([]);
    await app.close();
  });

  it('records zero matched terms when nothing matched', async () => {
    const { app, sink } = await harness();
    await translate(app, { kind: 'final', text: 'Hello', sourceLanguage: 'en-US' });
    const done = sink.records().find((r) => r.event === 'translation_completed');
    expect(done).toMatchObject({ glossaryTerms: 0 });
    expect(done).not.toHaveProperty('glossaryMissed');
    await app.close();
  });

  it('still translates without the glossary when it cannot be read, logging a warning (TD-1006)', async () => {
    const { app, sink, store, calls } = await harness();
    await create(app, { source: 'Apollo', target: '日神号' });
    store.failReads = true;
    const res = await translate(app, { kind: 'final', text: 'Apollo ships', sourceLanguage: 'en-US' });
    expect(res.statusCode).toBe(200);
    expect(res.payload.trim().split('\n').map((l) => JSON.parse(l))).toEqual([
      { type: 'delta', text: '日神号发布了' },
      { type: 'done' },
    ]);
    expect(calls.at(-1)?.options.glossary).toEqual([]);
    const warn = sink.records().find((r) => r.event === 'upstream_error');
    expect(warn).toMatchObject({ level: 'warn', upstream: 'glossary-store', errorCode: 'upstream_unavailable' });
    expectNoTermContents(sink);
    await app.close();
  });

  it('times out a slow glossary read and translates anyway', async () => {
    const { app, sink, store, calls } = await harness();
    store.readDelayMs = 1_000;
    const started = performance.now();
    const res = await translate(app, { kind: 'final', text: 'Apollo', sourceLanguage: 'en-US' });
    expect(res.statusCode).toBe(200);
    expect(performance.now() - started).toBeLessThan(800);
    expect(calls).toHaveLength(1);
    expect(sink.records().find((r) => r.event === 'upstream_error')).toMatchObject({ errorCode: 'timeout' });
    await app.close();
  });
});
