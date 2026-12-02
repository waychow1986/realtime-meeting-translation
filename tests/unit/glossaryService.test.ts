import { describe, expect, it } from 'vitest';
import { GLOSSARY_MAX_TERMS, TERM_ID_PATTERN } from '../../src/shared/glossary.js';
import { createGlossaryService } from '../../src/server/glossary/service.js';
import { GlossaryStoreError } from '../../src/server/glossary/store.js';
import { MemoryStore } from '../support/memoryGlossaryStore.js';

function setup() {
  const store = new MemoryStore();
  const service = createGlossaryService({ store });
  return { store, service };
}

describe('glossary service: list and create (AC1, AC2, FR-007)', () => {
  it('lists an empty glossary when the document does not exist yet (FR-004)', async () => {
    const { service } = setup();
    expect(await service.list()).toEqual([]);
  });

  it('creates a term with trimmed values and a UUID v4 id, appended at the end', async () => {
    const { service, store } = setup();
    store.seed([{ source: 'Zephyr', target: '和风' }]);
    const result = await service.create({ source: '  Apollo ', target: '　日神号 ' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.term).toMatchObject({ source: 'Apollo', target: '日神号' });
    expect(result.term?.id).toMatch(TERM_ID_PATTERN);
    expect(result.terms.map((t) => t.source)).toEqual(['Zephyr', 'Apollo']);
    expect(await service.list()).toEqual(result.terms);
  });

  it('rejects empty and too long values with all problems and leaves the glossary unchanged', async () => {
    const { service, store } = setup();
    const result = await service.create({ source: ' ', target: '中'.repeat(101) });
    expect(result).toEqual({
      ok: false,
      error: 'invalid_term',
      problems: [
        { field: 'source', reason: 'empty' },
        { field: 'target', reason: 'too_long', length: 101 },
      ],
    });
    expect(store.writes).toBe(0);
  });

  it('rejects a duplicate source ignoring case and surrounding spaces, returning the conflicting id', async () => {
    const { service, store } = setup();
    const [apollo] = store.seed([{ source: 'Apollo', target: '日神号' }]);
    const result = await service.create({ source: 'APOLLO ', target: '别的' });
    expect(result).toEqual({ ok: false, error: 'duplicate_source', conflictId: apollo?.id, terms: [apollo] });
  });

  it('accepts the 500th term and rejects the 501st, while still allowing edits and deletes (FR-010)', async () => {
    const { service, store } = setup();
    const seeded = store.seed(Array.from({ length: GLOSSARY_MAX_TERMS - 1 }, (_, i) => ({ source: `T${i}`, target: `译${i}` })));
    const last = await service.create({ source: 'T-last', target: '最后' });
    expect(last.ok).toBe(true);
    const over = await service.create({ source: 'T-over', target: '超出' });
    expect(over).toMatchObject({ ok: false, error: 'glossary_full' });
    if (!over.ok && over.error === 'glossary_full') expect(over.terms).toHaveLength(GLOSSARY_MAX_TERMS);
    const first = seeded[0]!;
    expect((await service.update(first.id, { source: 'T0', target: '改' })).ok).toBe(true);
    expect((await service.remove(first.id)).ok).toBe(true);
    expect(await service.list()).toHaveLength(GLOSSARY_MAX_TERMS - 1);
  });

  it('checks empty values before the limit, and the limit before duplicates', async () => {
    const { service, store } = setup();
    store.seed(Array.from({ length: GLOSSARY_MAX_TERMS }, (_, i) => ({ source: `T${i}`, target: `译${i}` })));
    expect(await service.create({ source: '', target: 'x' })).toMatchObject({ error: 'invalid_term' });
    expect(await service.create({ source: 'T1', target: 'x' })).toMatchObject({ error: 'glossary_full' });
  });
});

describe('glossary service: update and remove (AC3, AC17, FR-013)', () => {
  it('updates source and target and keeps the id', async () => {
    const { service, store } = setup();
    const [helix] = store.seed([{ source: 'Helix', target: '盘龙' }]);
    const result = await service.update(helix!.id, { source: 'Helix Pro', target: '盘龙专业版' });
    expect(result).toMatchObject({ ok: true, term: { id: helix!.id, source: 'Helix Pro', target: '盘龙专业版' } });
  });

  it('allows changing only the case of its own source', async () => {
    const { service, store } = setup();
    const [apollo] = store.seed([{ source: 'apollo', target: '日神号' }]);
    expect(await service.update(apollo!.id, { source: 'Apollo', target: '日神号' })).toMatchObject({
      ok: true,
      term: { source: 'Apollo' },
    });
  });

  it('rejects a source equal to another term', async () => {
    const { service, store } = setup();
    const [apollo, helix] = store.seed([
      { source: 'Apollo', target: '日神号' },
      { source: 'Helix', target: '盘龙' },
    ]);
    expect(await service.update(helix!.id, { source: 'apollo', target: '盘龙' })).toMatchObject({
      ok: false,
      error: 'duplicate_source',
      conflictId: apollo!.id,
    });
  });

  it('reports term_not_found with the latest list when the term was deleted by someone else', async () => {
    const { service, store } = setup();
    const [apollo, helix] = store.seed([
      { source: 'Apollo', target: '日神号' },
      { source: 'Helix', target: '盘龙' },
    ]);
    await service.remove(apollo!.id);
    expect(await service.update(apollo!.id, { source: 'Apollo', target: '新' })).toEqual({
      ok: false,
      error: 'term_not_found',
      terms: [helix],
    });
    expect(await service.remove(apollo!.id)).toEqual({ ok: false, error: 'term_not_found', terms: [helix] });
  });

  it('lets the last save win when two people edit the same term (FR-013)', async () => {
    const { service, store } = setup();
    const [apollo] = store.seed([{ source: 'Apollo', target: '日神号' }]);
    await service.update(apollo!.id, { source: 'Apollo', target: '甲的译法' });
    await service.update(apollo!.id, { source: 'Apollo', target: '乙的译法' });
    expect(await service.list()).toEqual([{ id: apollo!.id, source: 'Apollo', target: '乙的译法' }]);
  });

  it('removes a term', async () => {
    const { service, store } = setup();
    const [apollo, helix] = store.seed([
      { source: 'Apollo', target: '日神号' },
      { source: 'Helix', target: '盘龙' },
    ]);
    expect(await service.remove(apollo!.id)).toEqual({ ok: true, terms: [helix] });
  });
});

describe('glossary service: concurrency and failures (TD-1004, FR-052)', () => {
  it('serialises concurrent creates so nothing is lost and duplicates are still rejected', async () => {
    const { service } = setup();
    const results = await Promise.all([
      ...Array.from({ length: 10 }, (_, i) => service.create({ source: `W${i}`, target: `词${i}` })),
      service.create({ source: 'w0', target: '重复' }),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(10);
    expect(results.at(-1)).toMatchObject({ ok: false, error: 'duplicate_source' });
    expect(await service.list()).toHaveLength(10);
  });

  it('re-reads and retries when another instance wrote first', async () => {
    const { service, store } = setup();
    store.conflicts = 2;
    expect((await service.create({ source: 'Apollo', target: '日神号' })).ok).toBe(true);
    expect(await service.list()).toHaveLength(1);
  });

  it('gives up after three conflicting attempts with a store error and no change', async () => {
    const { service, store } = setup();
    store.conflicts = 3;
    await expect(service.create({ source: 'Apollo', target: '日神号' })).rejects.toBeInstanceOf(GlossaryStoreError);
    expect(store.writes).toBe(0);
  });

  it('propagates read and write failures as store errors without changing the glossary', async () => {
    const { service, store } = setup();
    store.seed([{ source: 'Apollo', target: '日神号' }]);
    store.failWrites = true;
    await expect(service.create({ source: 'Helix', target: '盘龙' })).rejects.toBeInstanceOf(GlossaryStoreError);
    store.failWrites = false;
    store.failReads = true;
    await expect(service.list()).rejects.toBeInstanceOf(GlossaryStoreError);
    store.failReads = false;
    expect((await service.list()).map((t) => t.source)).toEqual(['Apollo']);
  });

  it('keeps working after a failed operation', async () => {
    const { service, store } = setup();
    store.failWrites = true;
    await expect(service.create({ source: 'A', target: '甲' })).rejects.toThrow();
    store.failWrites = false;
    expect((await service.create({ source: 'A', target: '甲' })).ok).toBe(true);
  });
});

describe('glossary service: matchFor (TD-1005, TD-1006, TD-1008)', () => {
  const final = (text: string, sourceLanguage = 'en-US') => ({ kind: 'final' as const, text, sourceLanguage });

  it('matches against the latest glossary on every call (AC5, AC7, AC8)', async () => {
    const { service, store } = setup();
    const signal = new AbortController().signal;
    expect(await service.matchFor(final('Apollo ships'), signal)).toEqual({ ok: true, terms: [] });
    const [apollo] = store.seed([{ source: 'Apollo', target: '日神号' }]);
    expect(await service.matchFor(final('apollo ships'), signal)).toEqual({
      ok: true,
      terms: [{ source: 'Apollo', target: '日神号' }],
    });
    store.bump({ schemaVersion: 1, terms: [{ ...apollo!, target: '日神计划' }] });
    expect(await service.matchFor(final('Apollo ships'), signal)).toEqual({
      ok: true,
      terms: [{ source: 'Apollo', target: '日神计划' }],
    });
    store.bump({ schemaVersion: 1, terms: [] });
    expect(await service.matchFor(final('Apollo ships'), signal)).toEqual({ ok: true, terms: [] });
  });

  it('does not apply the glossary to Chinese speech (FR-025)', async () => {
    const { service, store } = setup();
    store.seed([{ source: '项目', target: '工程' }]);
    const reads = store.reads;
    expect(await service.matchFor(final('这个项目很好', 'zh-CN'), new AbortController().signal)).toEqual({
      ok: true,
      terms: [],
    });
    expect(store.reads).toBe(reads);
  });

  it('returns not ok when the glossary cannot be read in time', async () => {
    const { store } = setup();
    const service = createGlossaryService({ store, matchTimeoutMs: 50 });
    store.readDelayMs = 500;
    const started = performance.now();
    expect(await service.matchFor(final('Apollo'), new AbortController().signal)).toEqual({ ok: false, errorCode: 'timeout' });
    expect(performance.now() - started).toBeLessThan(400);
    store.readDelayMs = 0;
    store.failReads = true;
    expect(await service.matchFor(final('Apollo'), new AbortController().signal)).toEqual({
      ok: false,
      errorCode: 'upstream_unavailable',
    });
  });
});
