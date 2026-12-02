import { randomUUID } from 'node:crypto';
import type { TranslationRequest } from '../../shared/contracts.js';
import {
  GLOSSARY_MAX_TERMS,
  checkTermInput,
  sourceKey,
  trimTermText,
  type GlossaryTerm,
  type TermInput,
  type TermProblem,
} from '../../shared/glossary.js';
import { isChineseSource } from '../translation/translator.js';
import { compileMatcher, type GlossaryMatcher, type MatchedTerm } from './matcher.js';
import {
  GlossaryConflictError,
  GlossaryStoreError,
  type GlossaryDocument,
  type GlossaryStore,
  type GlossaryStoreErrorCode,
} from './store.js';

export type MutationResult =
  | { ok: true; term?: GlossaryTerm; terms: GlossaryTerm[] }
  | { ok: false; error: 'invalid_term'; problems: TermProblem[] }
  | { ok: false; error: 'duplicate_source'; conflictId: string; terms: GlossaryTerm[] }
  | { ok: false; error: 'glossary_full' | 'term_not_found'; terms: GlossaryTerm[] };

export type MatchResult = { ok: true; terms: MatchedTerm[] } | { ok: false; errorCode: GlossaryStoreErrorCode };

export interface GlossaryService {
  list(): Promise<GlossaryTerm[]>;
  create(input: TermInput): Promise<MutationResult>;
  update(id: string, input: TermInput): Promise<MutationResult>;
  remove(id: string): Promise<MutationResult>;
  /** Called before each translation: reads the latest glossary within the time limit and returns the matched pairs. */
  matchFor(request: TranslationRequest, signal: AbortSignal): Promise<MatchResult>;
}

export interface GlossaryServiceOptions {
  store: GlossaryStore;
  /** Interface read/write budget (TD-1005): 5 s. */
  operationTimeoutMs?: number;
  /** Read budget before a translation (TD-1005): 1.5 s. */
  matchTimeoutMs?: number;
}

const MAX_WRITE_ATTEMPTS = 3;

type Mutation = (terms: GlossaryTerm[]) => { result: MutationResult; next?: GlossaryTerm[] };

export function createGlossaryService(options: GlossaryServiceOptions): GlossaryService {
  const { store } = options;
  const operationTimeoutMs = options.operationTimeoutMs ?? 5_000;
  const matchTimeoutMs = options.matchTimeoutMs ?? 1_500;

  // TD-1004: one write at a time inside this process; ETag conditions protect against other instances.
  let queue: Promise<unknown> = Promise.resolve();
  const serialise = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task, task);
    queue = run.catch(() => undefined);
    return run;
  };

  const mutate = (mutation: Mutation): Promise<MutationResult> =>
    serialise(async () => {
      const signal = AbortSignal.timeout(operationTimeoutMs);
      for (let attempt = 1; attempt <= MAX_WRITE_ATTEMPTS; attempt += 1) {
        const current = await store.read(signal);
        const { result, next } = mutation(current.doc.terms);
        if (!next) return result;
        const doc: GlossaryDocument = { schemaVersion: 1, terms: next };
        try {
          await store.write(doc, current.etag, signal);
          return result;
        } catch (err) {
          if (!(err instanceof GlossaryConflictError)) throw err;
          // Another instance wrote first: back off briefly with jitter so the two writers stop colliding.
          if (attempt < MAX_WRITE_ATTEMPTS) await new Promise((r) => setTimeout(r, 20 + Math.random() * 80 * attempt));
        }
      }
      throw new GlossaryStoreError('upstream_unavailable');
    });

  const findDuplicate = (terms: GlossaryTerm[], source: string, exceptId?: string) => {
    const key = sourceKey(source);
    return terms.find((t) => t.id !== exceptId && sourceKey(t.source) === key);
  };

  let compiled: { etag: string | null; matcher: GlossaryMatcher } | undefined;

  return {
    async list() {
      const { doc } = await store.read(AbortSignal.timeout(operationTimeoutMs));
      return doc.terms;
    },

    async create(input) {
      const problems = checkTermInput(input);
      if (problems.length > 0) return { ok: false, error: 'invalid_term', problems };
      const source = trimTermText(input.source);
      const target = trimTermText(input.target);
      return mutate((terms) => {
        if (terms.length >= GLOSSARY_MAX_TERMS) return { result: { ok: false, error: 'glossary_full', terms } };
        const dup = findDuplicate(terms, source);
        if (dup) return { result: { ok: false, error: 'duplicate_source', conflictId: dup.id, terms } };
        const term: GlossaryTerm = { id: randomUUID(), source, target };
        const next = [...terms, term];
        return { result: { ok: true, term, terms: next }, next };
      });
    },

    async update(id, input) {
      const problems = checkTermInput(input);
      if (problems.length > 0) return { ok: false, error: 'invalid_term', problems };
      const source = trimTermText(input.source);
      const target = trimTermText(input.target);
      return mutate((terms) => {
        const index = terms.findIndex((t) => t.id === id);
        if (index < 0) return { result: { ok: false, error: 'term_not_found', terms } };
        const dup = findDuplicate(terms, source, id);
        if (dup) return { result: { ok: false, error: 'duplicate_source', conflictId: dup.id, terms } };
        const term: GlossaryTerm = { id, source, target };
        const current = terms[index];
        if (current && current.source === source && current.target === target) {
          return { result: { ok: true, term, terms } };
        }
        const next = terms.map((t, i) => (i === index ? term : t));
        return { result: { ok: true, term, terms: next }, next };
      });
    },

    async remove(id) {
      return mutate((terms) => {
        if (!terms.some((t) => t.id === id)) return { result: { ok: false, error: 'term_not_found', terms } };
        const next = terms.filter((t) => t.id !== id);
        return { result: { ok: true, terms: next }, next };
      });
    },

    async matchFor(request, signal) {
      if (isChineseSource(request)) return { ok: true, terms: [] };
      try {
        const stored = await store.read(AbortSignal.any([signal, AbortSignal.timeout(matchTimeoutMs)]));
        if (!compiled || compiled.etag !== stored.etag || stored.etag === null) {
          compiled = { etag: stored.etag, matcher: compileMatcher(stored.doc.terms) };
        }
        return { ok: true, terms: compiled.matcher.match(request.text) };
      } catch (err) {
        return { ok: false, errorCode: err instanceof GlossaryStoreError ? err.errorCode : 'internal_error' };
      }
    },
  };
}
