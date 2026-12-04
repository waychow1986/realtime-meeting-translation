import { readFileSync } from 'node:fs';
import { Agent, fetch as undiciFetch } from 'undici';

/**
 * Simulated meetings for the load acceptance ML-1 (014 TD-1411, plan §7.4), pure Node (no page). Every meeting is
 * its own client (own connections), gets a speech token like a page entering “正在听”, then says one sentence per
 * interval: a final translation per sentence, and on every `partialEvery`-th sentence an interim request first that
 * is aborted after its first delta (as when a sentence is finished while its interim translation is still running).
 * Only counts and timings are recorded, never texts.
 */

export interface Sentence {
  text: string;
  language: string;
}

interface SentenceFile {
  locale: string;
  sets: Record<string, { sentences: string[] }>;
}

/** English, Japanese and Korean test sentences of 15–25 words (or the CJK equivalent length), interleaved. */
export function loadSentences(): Sentence[] {
  const byLanguage = ['en', 'ja', 'ko'].map((code) => {
    const file = JSON.parse(readFileSync(`tests/fixtures/sentences.${code}.json`, 'utf8')) as SentenceFile;
    const all = Object.values(file.sets).flatMap((set) => set.sentences);
    const fitting = code === 'en' ? all.filter((s) => wordCount(s) >= 15 && wordCount(s) <= 25) : all.filter((s) => s.length >= 20);
    return (fitting.length > 0 ? fitting : all).map((text) => ({ text, language: file.locale }));
  });
  const out: Sentence[] = [];
  for (let i = 0; out.length < byLanguage.reduce((n, l) => n + l.length, 0); i += 1) {
    for (const list of byLanguage) if (i < list.length) out.push(list[i]!);
  }
  return out;
}

function wordCount(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

export interface PlanOptions {
  /** Meeting number 0..n-1; the first sentence is at index × firstOffsetMs. */
  index: number;
  firstOffsetMs: number;
  intervalMs: number;
  /** Every n-th sentence (1-based: n, 2n, …) also sends an interim request that is aborted. */
  partialEvery: number;
  durationMs: number;
}

export interface PlannedSentence {
  /** 1-based sentence number within the meeting. */
  number: number;
  /** Offset from the load start. */
  atMs: number;
  partial: boolean;
}

/** When each sentence of a meeting is said (UT-17). */
export function sentencePlan(options: PlanOptions): PlannedSentence[] {
  const plan: PlannedSentence[] = [];
  for (let n = 1; ; n += 1) {
    const atMs = options.index * options.firstOffsetMs + (n - 1) * options.intervalMs;
    if (atMs >= options.durationMs) break;
    plan.push({ number: n, atMs, partial: options.partialEvery > 0 && n % options.partialEvery === 0 });
  }
  return plan;
}

export interface RequestRecord {
  meeting: number;
  kind: 'partial' | 'final' | 'token';
  /** Sentence number (finals and partials). */
  sentence?: number;
  /** Planned time of the sentence (offset from load start); the request's own start for tokens. */
  plannedMs: number;
  startedMs: number;
  endedMs: number;
  /** 'done' for a successful final, the error code otherwise (HTTP status as http_<n>, network errors as network). */
  outcome: string;
  /** A final that succeeded only on its retry. */
  retried?: boolean;
  /** The upstream throttled (429) at least once for this sentence, retry included. */
  throttled?: boolean;
}

export interface MeetingContext {
  baseURL: string;
  /** Epoch ms of the load start. */
  loadStartedAt: number;
  /** Stop flag: no new sentence is started once it returns true. */
  stopped(): boolean;
  record(entry: RequestRecord): void;
}

const RETRY_DELAY_MS = 1_000;
const MAX_RETRY_AFTER_MS = 2_000;
const RETRYABLE = new Set(['upstream_throttled', 'upstream_unavailable', 'timeout', 'network', 'http_429', 'http_500', 'http_502', 'http_503', 'http_504']);

interface Outcome {
  outcome: string;
  retryAfterMs?: number;
}

function sameOriginHeaders(baseURL: string): Record<string, string> {
  return { Origin: new URL(baseURL).origin, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json' };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));

/** One simulated meeting: returns the first token status (200 = entered “正在听”). */
export async function simulateMeeting(ctx: MeetingContext, plan: PlanOptions, sentences: Sentence[]): Promise<number> {
  const agent = new Agent({ keepAliveTimeout: 60_000 });
  const headers = sameOriginHeaders(ctx.baseURL);
  const now = () => Date.now() - ctx.loadStartedAt;
  // Like the page: the token request has no body (and so no JSON content type), translations a JSON body.
  const post = (path: string, body?: unknown, signal?: AbortSignal) =>
    undiciFetch(new URL(path, ctx.baseURL), {
      method: 'POST',
      headers: body === undefined ? { Origin: headers.Origin!, 'Sec-Fetch-Site': 'same-origin' } : headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      dispatcher: agent,
      signal,
    });

  const token = async (): Promise<number> => {
    const startedMs = now();
    let status: number;
    try {
      const response = await post('/api/speech-token');
      await response.arrayBuffer();
      status = response.status;
    } catch {
      status = 0;
    }
    ctx.record({ meeting: plan.index, kind: 'token', plannedMs: startedMs, startedMs, endedMs: now(), outcome: status === 200 ? 'done' : `http_${status}` });
    return status;
  };

  const final = async (sentence: Sentence): Promise<Outcome> => {
    let response;
    try {
      response = await post('/api/translations', { kind: 'final', text: sentence.text, sourceLanguage: sentence.language });
    } catch {
      return { outcome: 'network' };
    }
    if (response.status !== 200) {
      const retryAfter = Number(response.headers.get('retry-after'));
      await response.arrayBuffer().catch(() => undefined);
      return { outcome: `http_${response.status}`, ...(retryAfter > 0 ? { retryAfterMs: Math.min(retryAfter * 1000, MAX_RETRY_AFTER_MS) } : {}) };
    }
    let text: string;
    try {
      text = await response.text();
    } catch {
      return { outcome: 'network' };
    }
    const lines = text
      .split('\n')
      .filter((l) => l.trim().startsWith('{'))
      .map((l) => JSON.parse(l) as { type: string; code?: string });
    const last = lines.at(-1);
    if (last?.type === 'done' && lines.some((l) => l.type === 'delta')) return { outcome: 'done' };
    if (last?.type === 'error') return { outcome: last.code ?? 'error' };
    return { outcome: 'incomplete' };
  };

  const abortedPartial = async (sentence: Sentence, number: number, plannedMs: number): Promise<void> => {
    const startedMs = now();
    const controller = new AbortController();
    let outcome = 'aborted';
    try {
      const half = sentence.text.slice(0, Math.max(1, Math.floor(sentence.text.length / 2)));
      const response = await post('/api/translations', { kind: 'partial', text: half, sourceLanguage: sentence.language }, controller.signal);
      if (response.status !== 200 || !response.body) {
        outcome = `http_${response.status}`;
        await response.arrayBuffer().catch(() => undefined);
      } else {
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        for (;;) {
          const { value, done } = await reader.read();
          if (done) {
            outcome = 'ended-before-delta';
            break;
          }
          buffer += decoder.decode(value, { stream: true });
          if (buffer.includes('"type":"delta"')) {
            controller.abort();
            break;
          }
        }
      }
    } catch {
      if (!controller.signal.aborted) outcome = 'network';
    }
    ctx.record({ meeting: plan.index, kind: 'partial', sentence: number, plannedMs, startedMs, endedMs: now(), outcome });
  };

  const firstStatus = await token();
  if (firstStatus !== 200) {
    await agent.close();
    return firstStatus;
  }
  let nextRefresh = now() + 240_000;
  const pending: Promise<void>[] = [];
  for (const planned of sentencePlan(plan)) {
    await sleep(planned.atMs - now());
    if (ctx.stopped()) break;
    if (now() >= nextRefresh) {
      nextRefresh = now() + 240_000;
      pending.push(token().then(() => undefined));
    }
    const sentence = sentences[(plan.index * 7 + planned.number) % sentences.length]!;
    pending.push(
      (async () => {
        if (planned.partial) await abortedPartial(sentence, planned.number, planned.atMs);
        const startedMs = now();
        let first = await final(sentence);
        let throttled = first.outcome === 'upstream_throttled';
        let retried = false;
        if (first.outcome !== 'done' && RETRYABLE.has(first.outcome)) {
          await sleep(first.retryAfterMs ?? RETRY_DELAY_MS);
          retried = true;
          first = await final(sentence);
          throttled ||= first.outcome === 'upstream_throttled';
        }
        ctx.record({
          meeting: plan.index,
          kind: 'final',
          sentence: planned.number,
          plannedMs: planned.atMs,
          startedMs,
          endedMs: now(),
          outcome: first.outcome,
          ...(retried ? { retried } : {}),
          ...(throttled ? { throttled } : {}),
        });
      })(),
    );
  }
  await Promise.all(pending);
  await agent.close();
  return firstStatus;
}

export interface LoadSummary {
  finals: { total: number; failed: number; timeouts: number; throttled: number };
  /** meeting × window: successful finals of the meeting's sentences planned in that window. */
  windows: number[][];
  perMinute: Array<{ minute: number; partial: number; final: number; finalOk: number; finalFailed: Record<string, number>; throttled: number }>;
}

/**
 * Statistics of a run (UT-17). Windows are per meeting, starting at that meeting's first sentence; a final counts
 * in the window of its planned time. Per-minute counts use the request start (from the load start).
 */
export function summarize(
  records: RequestRecord[],
  options: { meetings: number; firstOffsetMs: number; windowMs: number; windowCount: number },
): LoadSummary {
  const finals = records.filter((r) => r.kind === 'final');
  const windows = Array.from({ length: options.meetings }, () => Array<number>(options.windowCount).fill(0));
  for (const r of finals) {
    if (r.outcome !== 'done') continue;
    const w = Math.floor((r.plannedMs - r.meeting * options.firstOffsetMs) / options.windowMs);
    const row = windows[r.meeting];
    if (row && w >= 0 && w < options.windowCount) row[w] = (row[w] ?? 0) + 1;
  }
  const perMinute = new Map<number, LoadSummary['perMinute'][number]>();
  const minuteOf = (minute: number) => {
    let entry = perMinute.get(minute);
    if (!entry) {
      entry = { minute, partial: 0, final: 0, finalOk: 0, finalFailed: {}, throttled: 0 };
      perMinute.set(minute, entry);
    }
    return entry;
  };
  for (const r of records) {
    if (r.kind === 'token') continue;
    const entry = minuteOf(Math.floor(r.startedMs / 60_000));
    if (r.kind === 'partial') entry.partial += 1;
    else {
      entry.final += r.retried ? 2 : 1;
      if (r.outcome === 'done') entry.finalOk += 1;
      else entry.finalFailed[r.outcome] = (entry.finalFailed[r.outcome] ?? 0) + 1;
      if (r.throttled) entry.throttled += 1;
    }
  }
  return {
    finals: {
      total: finals.length,
      failed: finals.filter((r) => r.outcome !== 'done').length,
      timeouts: finals.filter((r) => r.outcome === 'timeout').length,
      throttled: finals.filter((r) => r.throttled).length,
    },
    windows,
    perMinute: [...perMinute.values()].sort((a, b) => a.minute - b.minute),
  };
}

function logFactorial(n: number): number {
  let sum = 0;
  for (let i = 2; i <= n; i += 1) sum += Math.log(i);
  return sum;
}

function logChoose(n: number, k: number): number {
  return logFactorial(n) - logFactorial(k) - logFactorial(n - k);
}

/**
 * One-sided Fisher exact test: the p-value of seeing at least `loadFailed` failures under load when failures are
 * not more likely under load than in the baseline (hypergeometric upper tail).
 */
export function fisherOneSidedP(baseFailed: number, baseTotal: number, loadFailed: number, loadTotal: number): number {
  const failed = baseFailed + loadFailed;
  const total = baseTotal + loadTotal;
  const denominator = logChoose(total, loadTotal);
  let p = 0;
  for (let x = loadFailed; x <= Math.min(failed, loadTotal); x += 1) {
    p += Math.exp(logChoose(failed, x) + logChoose(total - failed, loadTotal - x) - denominator);
  }
  return Math.min(1, p);
}
