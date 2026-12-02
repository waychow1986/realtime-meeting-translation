import { afterAll, describe, expect, it } from 'vitest';
import { createGlossaryService } from '../../src/server/glossary/service.js';
import { deleteTestBlob, newStore, testBlobName } from '../support/glossaryBlob.js';

/** Real dev instance of glossary-store (TD-1001, TD-1004, TD-1005; AC6, AC7, FR-013, FR-041). */
const created: string[] = [];
function blobName(): string {
  const name = testBlobName();
  created.push(name);
  return name;
}

afterAll(async () => {
  await Promise.all(created.map((name) => deleteTestBlob(name)));
});

const signal = () => AbortSignal.timeout(10_000);

describe('glossary store on the real blob service', () => {
  it('reads a missing document as an empty glossary (FR-004)', async () => {
    const stored = await newStore(blobName()).read(signal());
    expect(stored).toEqual({ doc: { schemaVersion: 1, terms: [] }, etag: null });
  });

  it('keeps saved terms for a new store instance, as after a restart (AC6, FR-041)', async () => {
    const name = blobName();
    const first = createGlossaryService({ store: newStore(name) });
    const created1 = await first.create({ source: 'Apollo', target: '日神号' });
    const created2 = await first.create({ source: 'Helix', target: '盘龙' });
    expect(created1.ok && created2.ok).toBe(true);
    if (!created1.ok) return;
    await first.update(created1.term!.id, { source: 'Apollo', target: '日神计划' });

    const restarted = createGlossaryService({ store: newStore(name) });
    expect((await restarted.list()).map((t) => [t.source, t.target])).toEqual([
      ['Apollo', '日神计划'],
      ['Helix', '盘龙'],
    ]);
  });

  it('does not lose concurrent writes from two instances (TD-1004)', async () => {
    const name = blobName();
    const a = createGlossaryService({ store: newStore(name), operationTimeoutMs: 30_000 });
    const b = createGlossaryService({ store: newStore(name), operationTimeoutMs: 30_000 });
    const settled = await Promise.allSettled([
      ...Array.from({ length: 20 }, (_, i) => a.create({ source: `GLTEST-A${i}`, target: `甲${i}` })),
      ...Array.from({ length: 20 }, (_, i) => b.create({ source: `GLTEST-B${i}`, target: `乙${i}` })),
    ]);
    // Under heavy contention a create may give up after 3 conflicting attempts (502 to the user, nothing changed);
    // every create reported as saved must be in the document, and nothing else.
    const savedSources = settled.flatMap((r) => (r.status === 'fulfilled' && r.value.ok && r.value.term ? [r.value.term.source] : []));
    for (const r of settled) if (r.status === 'rejected') expect((r.reason as Error).name).toBe('GlossaryStoreError');
    console.log(`concurrent creates saved: ${savedSources.length}/40`);
    expect(savedSources.length).toBeGreaterThanOrEqual(30);
    const terms = await createGlossaryService({ store: newStore(name) }).list();
    expect(terms.map((t) => t.source).sort()).toEqual([...savedSources].sort());
  }, 180_000);

  it('makes a write by one instance visible to the next read of another instance (AC7, TD-1005)', async () => {
    const name = blobName();
    const writer = createGlossaryService({ store: newStore(name) });
    const reader = createGlossaryService({ store: newStore(name) });
    const request = { kind: 'final' as const, text: 'Apollo ships today', sourceLanguage: 'en-US' };
    expect(await reader.matchFor(request, signal())).toEqual({ ok: true, terms: [] });
    const created = await writer.create({ source: 'Apollo', target: '日神号' });
    expect(await reader.matchFor(request, signal())).toEqual({ ok: true, terms: [{ source: 'Apollo', target: '日神号' }] });
    if (!created.ok) throw new Error('create failed');
    await writer.update(created.term!.id, { source: 'Apollo', target: '日神计划' });
    expect(await reader.matchFor(request, signal())).toEqual({ ok: true, terms: [{ source: 'Apollo', target: '日神计划' }] });
    await writer.remove(created.term!.id);
    expect(await reader.matchFor(request, signal())).toEqual({ ok: true, terms: [] });
  });

  it('revalidates an unchanged document with a conditional read that returns the cached copy', async () => {
    const name = blobName();
    const store = newStore(name);
    await createGlossaryService({ store }).create({ source: 'Zephyr', target: '和风' });
    const first = await store.read(signal());
    const second = await store.read(signal());
    expect(second.etag).toBe(first.etag);
    expect(second.doc).toEqual(first.doc);
  });

  it('rejects a write based on a stale ETag', async () => {
    const name = blobName();
    const a = newStore(name);
    const b = newStore(name);
    const base = await a.read(signal());
    await b.write({ schemaVersion: 1, terms: [] }, null, signal());
    await expect(a.write({ schemaVersion: 1, terms: [] }, base.etag, signal())).rejects.toMatchObject({
      name: 'GlossaryConflictError',
    });
  });
});
