import { describe, expect, it } from 'vitest';
import { createTerm, deleteTerm, fetchGlossary, phrasesForStart, updateTerm, type GlossaryFetch } from '../../src/web/glossaryClient.js';

const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const APOLLO = { id: ID, source: 'Apollo', target: '日神号' };

function respond(status: number, body: unknown): { fetch: GlossaryFetch; calls: Array<{ url: string; init?: RequestInit }> } {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  return {
    calls,
    fetch: async (url, init) => {
      calls.push({ url, init });
      return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
    },
  };
}

describe('glossaryClient requests', () => {
  it('reads the glossary without caching', async () => {
    const { fetch, calls } = respond(200, { terms: [APOLLO], maxTerms: 500, maxChars: 100 });
    expect(await fetchGlossary({ fetch })).toEqual({ kind: 'ok', terms: [APOLLO] });
    expect(calls[0]).toMatchObject({ url: '/api/glossary', init: { method: 'GET', cache: 'no-store', credentials: 'same-origin' } });
  });

  it('sends create, update and delete to the right URLs with JSON bodies', async () => {
    const created = respond(201, { term: APOLLO, terms: [APOLLO] });
    expect(await createTerm({ source: 'Apollo', target: '日神号' }, { fetch: created.fetch })).toEqual({
      kind: 'ok',
      term: APOLLO,
      terms: [APOLLO],
    });
    expect(created.calls[0]?.url).toBe('/api/glossary/terms');
    expect(created.calls[0]?.init?.method).toBe('POST');
    expect(JSON.parse(String(created.calls[0]?.init?.body))).toEqual({ source: 'Apollo', target: '日神号' });
    expect((created.calls[0]?.init?.headers as Record<string, string>)['Content-Type']).toBe('application/json');

    const updated = respond(200, { term: APOLLO, terms: [APOLLO] });
    await updateTerm(ID, { source: 'Apollo', target: '日神号' }, { fetch: updated.fetch });
    expect(updated.calls[0]).toMatchObject({ url: `/api/glossary/terms/${ID}`, init: { method: 'PUT' } });

    const deleted = respond(200, { terms: [] });
    expect(await deleteTerm(ID, { fetch: deleted.fetch })).toEqual({ kind: 'ok', terms: [] });
    expect(deleted.calls[0]).toMatchObject({ url: `/api/glossary/terms/${ID}`, init: { method: 'DELETE' } });
    expect(deleted.calls[0]?.init?.body).toBeUndefined();
  });
});

describe('glossaryClient result mapping', () => {
  it.each([
    [400, { error: 'invalid_term', problems: [{ field: 'source', reason: 'empty' }] }, { kind: 'invalid', problems: [{ field: 'source', reason: 'empty' }] }],
    [409, { error: 'duplicate_source', conflictId: ID, terms: [APOLLO] }, { kind: 'duplicate', conflictId: ID, terms: [APOLLO] }],
    [409, { error: 'glossary_full', terms: [APOLLO] }, { kind: 'full', terms: [APOLLO] }],
    [404, { error: 'term_not_found', terms: [] }, { kind: 'not-found', terms: [] }],
  ])('maps HTTP %i %o', async (status, body, expected) => {
    expect(await createTerm({ source: 'a', target: 'b' }, { fetch: respond(status, body).fetch })).toEqual(expected);
  });

  it.each([
    [502, { error: 'upstream_unavailable' }],
    [429, { error: 'rate_limited' }],
    [403, { error: 'forbidden_origin' }],
    [400, { error: 'invalid_request' }],
    [200, 'not json'],
    [200, { terms: [{ id: 1 }] }],
    [404, { error: 'not_found' }],
  ])('treats HTTP %i %o as unavailable', async (status, body) => {
    expect(await fetchGlossary({ fetch: respond(status, body).fetch })).toEqual({ kind: 'unavailable' });
  });

  it('treats network failures and aborts as unavailable', async () => {
    const fetch: GlossaryFetch = async () => {
      throw new TypeError('network');
    };
    expect(await fetchGlossary({ fetch })).toEqual({ kind: 'unavailable' });
    expect(await deleteTerm(ID, { fetch })).toEqual({ kind: 'unavailable' });
  });
});

describe('phrasesForStart (TD-1011, FR-030, FR-031)', () => {
  it('returns all sources as saved', async () => {
    const { fetch } = respond(200, { terms: [APOLLO, { id: 'x', source: 'Helix Pro', target: '盘龙' }], maxTerms: 500, maxChars: 100 });
    expect(await phrasesForStart({ fetch })).toEqual(['Apollo', 'Helix Pro']);
  });

  it('returns no phrases when the glossary is empty or cannot be read', async () => {
    expect(await phrasesForStart({ fetch: respond(200, { terms: [] }).fetch })).toEqual([]);
    expect(await phrasesForStart({ fetch: respond(502, { error: 'upstream_unavailable' }).fetch })).toEqual([]);
  });

  it('gives up after the time limit', async () => {
    const fetch: GlossaryFetch = (_url, init) =>
      new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('a', 'AbortError'))));
    const started = performance.now();
    expect(await phrasesForStart({ fetch, timeoutMs: 50 })).toEqual([]);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});
