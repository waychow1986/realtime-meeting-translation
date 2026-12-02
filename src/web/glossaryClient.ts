import type { GlossaryTerm, TermInput, TermProblem } from '../shared/glossary.js';

/** Result of a glossary call as the panel needs it (plan §4 step 5). Anything unexpected is `unavailable`. */
export type GlossaryResult =
  | { kind: 'ok'; terms: GlossaryTerm[]; term?: GlossaryTerm }
  | { kind: 'invalid'; problems: TermProblem[] }
  | { kind: 'duplicate'; conflictId: string; terms: GlossaryTerm[] }
  | { kind: 'full'; terms: GlossaryTerm[] }
  | { kind: 'not-found'; terms: GlossaryTerm[] }
  | { kind: 'unavailable' };

export type GlossaryFetch = (input: string, init?: RequestInit) => Promise<Response>;

export interface GlossaryCallOptions {
  signal?: AbortSignal;
  fetch?: GlossaryFetch;
}

function isTerm(value: unknown): value is GlossaryTerm {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return typeof v.id === 'string' && typeof v.source === 'string' && typeof v.target === 'string';
}

function isTermList(value: unknown): value is GlossaryTerm[] {
  return Array.isArray(value) && value.every(isTerm);
}

function isProblemList(value: unknown): value is TermProblem[] {
  return (
    Array.isArray(value) &&
    value.every((p) => {
      if (typeof p !== 'object' || p === null) return false;
      const v = p as Record<string, unknown>;
      return (v.field === 'source' || v.field === 'target') && (v.reason === 'empty' || v.reason === 'too_long');
    })
  );
}

function mapResponse(status: number, body: unknown): GlossaryResult {
  if (typeof body !== 'object' || body === null) return { kind: 'unavailable' };
  const b = body as Record<string, unknown>;
  if ((status === 200 || status === 201) && isTermList(b.terms)) {
    if (b.term !== undefined) return isTerm(b.term) ? { kind: 'ok', terms: b.terms, term: b.term } : { kind: 'unavailable' };
    return { kind: 'ok', terms: b.terms };
  }
  if (status === 400 && b.error === 'invalid_term' && isProblemList(b.problems)) return { kind: 'invalid', problems: b.problems };
  if (status === 409 && b.error === 'duplicate_source' && typeof b.conflictId === 'string' && isTermList(b.terms)) {
    return { kind: 'duplicate', conflictId: b.conflictId, terms: b.terms };
  }
  if (status === 409 && b.error === 'glossary_full' && isTermList(b.terms)) return { kind: 'full', terms: b.terms };
  if (status === 404 && b.error === 'term_not_found' && isTermList(b.terms)) return { kind: 'not-found', terms: b.terms };
  return { kind: 'unavailable' };
}

async function call(url: string, init: RequestInit, options: GlossaryCallOptions): Promise<GlossaryResult> {
  const fetchImpl = options.fetch ?? ((input: string, i?: RequestInit) => fetch(input, i));
  try {
    // `cache` is a browser fetch option; the Node typings used by unit tests do not declare it.
    const requestInit = {
      ...init,
      credentials: 'same-origin',
      cache: 'no-store',
      ...(options.signal ? { signal: options.signal } : {}),
    } as RequestInit;
    const response = await fetchImpl(url, requestInit);
    const body: unknown = await response.json().catch(() => undefined);
    return mapResponse(response.status, body);
  } catch {
    return { kind: 'unavailable' };
  }
}

const jsonInit = (method: string, input: TermInput): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ source: input.source, target: input.target }),
});

export function fetchGlossary(options: GlossaryCallOptions = {}): Promise<GlossaryResult> {
  return call('/api/glossary', { method: 'GET' }, options);
}

export function createTerm(input: TermInput, options: GlossaryCallOptions = {}): Promise<GlossaryResult> {
  return call('/api/glossary/terms', jsonInit('POST', input), options);
}

export function updateTerm(id: string, input: TermInput, options: GlossaryCallOptions = {}): Promise<GlossaryResult> {
  return call(`/api/glossary/terms/${encodeURIComponent(id)}`, jsonInit('PUT', input), options);
}

export function deleteTerm(id: string, options: GlossaryCallOptions = {}): Promise<GlossaryResult> {
  return call(`/api/glossary/terms/${encodeURIComponent(id)}`, { method: 'DELETE' }, options);
}

/**
 * Recognition hints for a new run (TD-1011): all sources as saved when "开始" is clicked. Any failure or a
 * slow answer (3 s) starts without hints, as before (FR-030, spec "错误与恢复").
 */
export async function phrasesForStart(options: { fetch?: GlossaryFetch; timeoutMs?: number } = {}): Promise<string[]> {
  const signal = AbortSignal.timeout(options.timeoutMs ?? 3_000);
  const result = await fetchGlossary({ signal, ...(options.fetch ? { fetch: options.fetch } : {}) });
  return result.kind === 'ok' ? result.terms.map((t) => t.source) : [];
}
