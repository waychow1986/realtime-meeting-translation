import type { Agent } from 'node:https';
import { RestError, StorageSharedKeyCredential, BlobServiceClient, type BlockBlobClient } from '@azure/storage-blob';
import type { TokenCredential } from '@azure/core-auth';
import type { GlossaryTerm } from '../../shared/glossary.js';
import { sharedDefaultCredential } from '../auth/azureAuth.js';
import type { AuthConfig } from '../config.js';

/** The whole team glossary as one JSON document (TD-1003). */
export interface GlossaryDocument {
  schemaVersion: 1;
  terms: GlossaryTerm[];
}

/** `etag` null = the document does not exist yet (an empty glossary). */
export interface StoredGlossary {
  doc: GlossaryDocument;
  etag: string | null;
}

export interface GlossaryStore {
  /** Latest document, revalidated with If-None-Match against the cached copy (TD-1005). */
  read(signal: AbortSignal): Promise<StoredGlossary>;
  /** Conditional write (If-Match / If-None-Match: *); returns the new ETag. Throws GlossaryConflictError on a lost race. */
  write(doc: GlossaryDocument, expected: string | null, signal: AbortSignal): Promise<string>;
}

export type GlossaryStoreErrorCode = 'upstream_unavailable' | 'timeout' | 'internal_error';

/** Storage failure carrying only metadata, never document contents. */
export class GlossaryStoreError extends Error {
  constructor(
    readonly errorCode: GlossaryStoreErrorCode,
    readonly upstreamStatus?: number,
  ) {
    super(`glossary-store ${errorCode}`);
    this.name = 'GlossaryStoreError';
  }
}

/** Another writer changed the document since it was read (412 / 409). */
export class GlossaryConflictError extends Error {
  constructor() {
    super('glossary document changed concurrently');
    this.name = 'GlossaryConflictError';
  }
}

export const EMPTY_GLOSSARY: GlossaryDocument = { schemaVersion: 1, terms: [] };

/** Validates the stored structure; a damaged document is treated as a read failure and never overwritten. */
export function parseGlossaryDocument(raw: string): GlossaryDocument {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new GlossaryStoreError('internal_error');
  }
  const doc = parsed as { schemaVersion?: unknown; terms?: unknown };
  if (!doc || doc.schemaVersion !== 1 || !Array.isArray(doc.terms)) throw new GlossaryStoreError('internal_error');
  const terms: GlossaryTerm[] = [];
  for (const t of doc.terms as unknown[]) {
    const term = t as Record<string, unknown> | null;
    if (!term || typeof term.id !== 'string' || typeof term.source !== 'string' || typeof term.target !== 'string') {
      throw new GlossaryStoreError('internal_error');
    }
    terms.push({ id: term.id, source: term.source, target: term.target });
  }
  return { schemaVersion: 1, terms };
}

function toStoreError(err: unknown, signal: AbortSignal): Error {
  if (err instanceof GlossaryStoreError || err instanceof GlossaryConflictError) return err;
  if (signal.aborted || (err instanceof Error && err.name === 'AbortError')) return new GlossaryStoreError('timeout');
  if (err instanceof RestError) return new GlossaryStoreError('upstream_unavailable', err.statusCode);
  return new GlossaryStoreError('upstream_unavailable');
}

const READ_TIMEOUT_MS = 5_000;

export interface BlobGlossaryStoreOptions {
  endpointHost: string;
  account: string;
  container: string;
  auth: AuthConfig;
  /** Defaults to 'glossary.json'; integration tests use their own blob names. */
  blobName?: string;
  /** For tests: a credential to use in platform-identity mode instead of the shared DefaultAzureCredential. */
  tokenCredential?: TokenCredential;
  /** Shared, capped keep-alive connections to the store (014 TD-1402); absent = the SDK's own agent. */
  agent?: Agent;
}

export function createBlobGlossaryStore(options: BlobGlossaryStoreOptions): GlossaryStore {
  const url = `https://${options.endpointHost}`;
  const retryOptions = { maxTries: 2 };
  let blobPromise: Promise<BlockBlobClient> | undefined;
  const blob = (): Promise<BlockBlobClient> => {
    blobPromise ??= (async () => {
      const credential =
        options.auth.mode === 'credential'
          ? new StorageSharedKeyCredential(options.account, options.auth.key)
          : (options.tokenCredential ?? ((await sharedDefaultCredential()) as TokenCredential));
      const service = new BlobServiceClient(url, credential, { retryOptions, ...(options.agent ? { agent: options.agent } : {}) });
      return service.getContainerClient(options.container).getBlockBlobClient(options.blobName ?? 'glossary.json');
    })();
    return blobPromise;
  };

  let cache: StoredGlossary = { doc: EMPTY_GLOSSARY, etag: null };
  /** Bumped by every local write so an older in-flight read never replaces a newer cached document. */
  let generation = 0;
  let inflight: { generation: number; promise: Promise<StoredGlossary> } | undefined;

  const fetchLatest = async (): Promise<StoredGlossary> => {
    const startedAt = generation;
    const signal = AbortSignal.timeout(READ_TIMEOUT_MS);
    try {
      const client = await blob();
      const conditions = cache.etag ? { ifNoneMatch: cache.etag } : undefined;
      let result: StoredGlossary;
      try {
        const response = await client.download(0, undefined, { conditions, abortSignal: signal });
        const body = await streamToString(response.readableStreamBody, signal);
        result = { doc: parseGlossaryDocument(body), etag: response.etag ?? null };
      } catch (err) {
        if (err instanceof RestError && err.statusCode === 304) result = cache;
        else if (err instanceof RestError && err.statusCode === 404) result = { doc: EMPTY_GLOSSARY, etag: null };
        else throw err;
      }
      if (generation === startedAt) cache = result;
      return result;
    } catch (err) {
      throw toStoreError(err, signal);
    }
  };

  return {
    async read(signal) {
      if (!inflight || inflight.generation !== generation) {
        const entry = { generation, promise: fetchLatest() };
        inflight = entry;
        void entry.promise.then(
          () => (inflight === entry ? (inflight = undefined) : undefined),
          () => (inflight === entry ? (inflight = undefined) : undefined),
        );
      }
      return raceAbort(inflight.promise, signal);
    },

    async write(doc, expected, signal) {
      try {
        const client = await blob();
        const body = Buffer.from(JSON.stringify(doc), 'utf8');
        const response = await client.uploadData(body, {
          blobHTTPHeaders: { blobContentType: 'application/json; charset=utf-8' },
          conditions: expected === null ? { ifNoneMatch: '*' } : { ifMatch: expected },
          abortSignal: signal,
        });
        const etag = response.etag ?? null;
        generation += 1;
        cache = { doc: structuredClone(doc), etag };
        return etag ?? '';
      } catch (err) {
        if (err instanceof RestError && (err.statusCode === 412 || err.statusCode === 409)) throw new GlossaryConflictError();
        throw toStoreError(err, signal);
      }
    },
  };
}

async function streamToString(stream: NodeJS.ReadableStream | undefined, signal: AbortSignal): Promise<string> {
  if (!stream) return '';
  const chunks: Buffer[] = [];
  for await (const chunk of stream as AsyncIterable<Buffer | string>) {
    if (signal.aborted) throw new GlossaryStoreError('timeout');
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function raceAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new GlossaryStoreError('timeout'));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new GlossaryStoreError('timeout'));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (v) => {
        signal.removeEventListener('abort', onAbort);
        resolve(v);
      },
      (e: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(e instanceof Error ? e : new GlossaryStoreError('upstream_unavailable'));
      },
    );
  });
}
