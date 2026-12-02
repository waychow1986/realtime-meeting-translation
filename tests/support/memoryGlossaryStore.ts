import type { GlossaryTerm } from '../../src/shared/glossary.js';
import {
  GlossaryConflictError,
  GlossaryStoreError,
  type GlossaryDocument,
  type GlossaryStore,
  type StoredGlossary,
} from '../../src/server/glossary/store.js';

/** Unit-level stand-in for the blob document with ETag semantics (never used as integration evidence). */
export class MemoryStore implements GlossaryStore {
  doc: GlossaryDocument | null = null;
  etag: string | null = null;
  version = 0;
  reads = 0;
  writes = 0;
  failReads = false;
  failWrites = false;
  /** Number of upcoming writes that fail as if another instance had written first. */
  conflicts = 0;
  readDelayMs = 0;

  async read(signal: AbortSignal): Promise<StoredGlossary> {
    this.reads += 1;
    if (this.readDelayMs > 0) {
      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(resolve, this.readDelayMs);
        signal.addEventListener('abort', () => {
          clearTimeout(t);
          reject(new GlossaryStoreError('timeout'));
        });
      });
    }
    if (this.failReads) throw new GlossaryStoreError('upstream_unavailable', 503);
    return { doc: structuredClone(this.doc ?? { schemaVersion: 1, terms: [] }), etag: this.etag };
  }

  async write(doc: GlossaryDocument, expected: string | null): Promise<string> {
    if (this.failWrites) throw new GlossaryStoreError('upstream_unavailable', 500);
    if (this.conflicts > 0) {
      this.conflicts -= 1;
      this.bump(this.doc ?? { schemaVersion: 1, terms: [] });
      throw new GlossaryConflictError();
    }
    if (expected !== this.etag) throw new GlossaryConflictError();
    this.writes += 1;
    return this.bump(doc);
  }

  bump(doc: GlossaryDocument): string {
    this.version += 1;
    this.doc = structuredClone(doc);
    this.etag = `"v${this.version}"`;
    return this.etag;
  }

  seed(terms: Array<Pick<GlossaryTerm, 'source' | 'target'>>): GlossaryTerm[] {
    const full = terms.map((t, i) => ({ id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, ...t }));
    this.bump({ schemaVersion: 1, terms: full });
    return full;
  }
}
