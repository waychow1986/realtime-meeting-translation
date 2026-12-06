import type { Page } from '@playwright/test';
import { hostToHttpsBase, requireEnv } from '../support/env.js';
import { establishedSockets, resolveAll } from '../support/socketCount.js';
import { RUNNING, expect, hanCount, startButton, statusText, stopButton, test, waitForFinalCaptions } from './fixtures.js';
import { fisherOneSidedP, loadSentences, simulateMeeting, summarize, type RequestRecord } from './meetingLoad.js';

/**
 * ML-1 (014 plan §7.4): 20 meetings at the same time for 10 minutes against the real services. Proves that the
 * server's connections to the external services stay capped and do not grow with time (AC-1), that no meeting is
 * refused or queued (AC-2) and that a new meeting can still start during and after the load (AC-3). The pace (one
 * sentence per meeting per minute, ~25 RPM in total) is budgeted against the test chat-model quota (plan §7.4).
 */

const MEETINGS = 20;
const FIRST_OFFSET_MS = 3_000;
const LOAD_MS = 10 * 60_000;
const LOAD_INTERVAL_MS = 60_000;
const BASELINE_MS = 4 * 60_000;
const BASELINE_INTERVAL_MS = 5_000;
const PARTIAL_EVERY = 4;
const WINDOW_MS = 2 * 60_000;
const WINDOWS = 5;
/** “负载开始后第 5 分钟” = the fifth minute (from 4:00), so the browser meeting stays within the first half. */
const BROWSER_DURING_LOAD_AT_MS = 4 * 60_000;
const MAX_CONNECTIONS = 128;
const UPSTREAMS = ['speech-sts', 'chat-model', 'glossary-store', 'identity'] as const;
type Upstream = (typeof UPSTREAMS)[number];

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));

function bareHost(endpoint: string): string {
  return new URL(hostToHttpsBase(endpoint)).hostname;
}

/** Hosts of each external service, for the independent /proc count (TD-1412). */
async function upstreamAddresses(): Promise<Record<Upstream, Set<string>>> {
  const identityHost = new URL(process.env.AZURE_AUTHORITY_HOST?.trim() || 'https://login.microsoftonline.com').hostname;
  const [speech, chat, glossary, identity] = await Promise.all([
    resolveAll(bareHost(requireEnv('AIDH_DEP_SPEECH_ENDPOINT'))),
    resolveAll(bareHost(requireEnv('AIDH_DEP_CHAT_MODEL_ENDPOINT'))),
    resolveAll(bareHost(requireEnv('AIDH_DEP_GLOSSARY_STORE_ENDPOINT'))),
    resolveAll(identityHost).catch(() => new Set<string>()),
  ]);
  return { 'speech-sts': speech, 'chat-model': chat, 'glossary-store': glossary, identity };
}

interface UpstreamStats {
  procMax: number;
  procFirstHalfMax: number;
  procSecondHalfMax: number;
  logLines: number;
  logMax: number;
  logFirstHalfMax: number;
  logSecondHalfMax: number;
}

interface Sample {
  atMs: number;
  counts: Record<Upstream, number>;
}

/** A browser meeting: “开始” → “正在听” → a Chinese final caption within 90 s → “停止” (AC-3). */
async function browserMeeting(page: Page): Promise<{ ok: boolean; error?: string }> {
  try {
    await page.goto('/');
    await startButton(page).click();
    await expect(statusText(page)).toHaveText(RUNNING, { timeout: 30_000 });
    const finals = await waitForFinalCaptions(page, 1, 90_000);
    expect(finals.some((text) => hanCount(text) > 0)).toBe(true);
    await expect(page.locator('#notice')).toBeHidden();
    await stopButton(page).click();
    await expect(statusText(page)).toHaveText(/已停止/);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message.split('\n')[0] : 'unknown' };
  }
}

function connectionLogs(log: string, sinceIso: string, untilIso: string): Array<{ time: string; upstream: string; connections: number }> {
  return log
    .split('\n')
    .filter((line) => line.includes('"event":"upstream_connections"'))
    .map((line) => JSON.parse(line) as { time: string; upstream: string; connections: number })
    .filter((r) => r.time >= sinceIso && r.time <= untilIso);
}

test('ML-1 20 场会议同时进行 10 分钟：连接数有上限且不随时长增长，会议不被拒绝、不排队，新会议照常开始（AC-1, AC-2, AC-3）', async ({
  harness,
  server,
}, testInfo) => {
  test.setTimeout(30 * 60_000);
  const sentences = loadSentences();
  const records: RequestRecord[] = [];
  const health: number[] = [];

  // Independent connection count of the local server process (TD-1412); remote: not available.
  const addresses = server.remote ? undefined : await upstreamAddresses();
  const samples: Sample[] = [];
  let sampler: ReturnType<typeof setInterval> | undefined;

  // ---- 1. Baseline: one meeting, faster pace (≈48 finals in 4 minutes). ----
  const baselineRecords: RequestRecord[] = [];
  const baselineStart = Date.now();
  const baselineToken = await simulateMeeting(
    { baseURL: server.baseURL, loadStartedAt: baselineStart, stopped: () => false, record: (r) => baselineRecords.push(r) },
    { index: 0, firstOffsetMs: 0, intervalMs: BASELINE_INTERVAL_MS, partialEvery: PARTIAL_EVERY, durationMs: BASELINE_MS },
    sentences,
  );
  // Fail fast: a baseline that could not even start says nothing about the load.
  expect(baselineToken).toBe(200);
  const baseline = summarize(baselineRecords, { meetings: 1, firstOffsetMs: 0, windowMs: BASELINE_MS, windowCount: 1 });

  // ---- 2. Load: 20 meetings, staggered. ----
  const loadStart = Date.now();
  const loadStartIso = new Date(loadStart).toISOString();
  let healthDone = false;
  const healthLoop = (async () => {
    while (Date.now() - loadStart < LOAD_MS + 3 * 60_000 && !healthDone) {
      try {
        const response = await fetch(`${server.baseURL}/healthz`);
        await response.arrayBuffer();
        health.push(response.status);
      } catch {
        health.push(0);
      }
      await sleep(10_000);
    }
  })();
  if (addresses && server.pid !== undefined) {
    const pid = server.pid;
    sampler = setInterval(() => {
      const counts = Object.fromEntries(UPSTREAMS.map((u) => [u, establishedSockets(pid, addresses[u])])) as Record<Upstream, number>;
      samples.push({ atMs: Date.now() - loadStart, counts });
    }, 1_000);
  }
  const meetings = Array.from({ length: MEETINGS }, (_, index) =>
    simulateMeeting(
      { baseURL: server.baseURL, loadStartedAt: loadStart, stopped: () => Date.now() - loadStart >= LOAD_MS, record: (r) => records.push(r) },
      { index, firstOffsetMs: FIRST_OFFSET_MS, intervalMs: LOAD_INTERVAL_MS, partialEvery: PARTIAL_EVERY, durationMs: LOAD_MS },
      sentences,
    ),
  );

  // ---- 3. A browser meeting during the load. ----
  await sleep(loadStart + BROWSER_DURING_LOAD_AT_MS - Date.now());
  const duringLoad = await browserMeeting(harness.page);
  const firstTokens = await Promise.all(meetings);
  const loadEnd = Date.now();
  if (sampler) clearInterval(sampler);
  const loadEndIso = new Date(loadEnd).toISOString();

  // ---- 4. A browser meeting after the load. ----
  const afterLoad = await browserMeeting(harness.page);
  healthDone = true;
  await healthLoop;

  // ---- Evidence (numbers only, never texts). ----
  const summary = summarize(records, { meetings: MEETINGS, firstOffsetMs: FIRST_OFFSET_MS, windowMs: WINDOW_MS, windowCount: WINDOWS });
  const logLines = server.remote ? [] : connectionLogs(await server.readLog(), loadStartIso, loadEndIso);
  const half = LOAD_MS / 2;
  const maxOf = (list: number[]) => (list.length === 0 ? 0 : Math.max(...list));
  const perUpstream = Object.fromEntries(
    UPSTREAMS.map((u) => {
      const sampled = samples.map((s) => ({ atMs: s.atMs, value: s.counts[u] }));
      const logged = logLines.filter((l) => l.upstream === u).map((l) => ({ atMs: Date.parse(l.time) - loadStart, value: l.connections }));
      return [
        u,
        {
          procMax: maxOf(sampled.map((s) => s.value)),
          procFirstHalfMax: maxOf(sampled.filter((s) => s.atMs < half).map((s) => s.value)),
          procSecondHalfMax: maxOf(sampled.filter((s) => s.atMs >= half).map((s) => s.value)),
          logLines: logged.length,
          logMax: maxOf(logged.map((s) => s.value)),
          logFirstHalfMax: maxOf(logged.filter((s) => s.atMs < half).map((s) => s.value)),
          logSecondHalfMax: maxOf(logged.filter((s) => s.atMs >= half).map((s) => s.value)),
        },
      ];
    }),
  ) as unknown as Record<Upstream, UpstreamStats>;
  const pFailed = fisherOneSidedP(baseline.finals.failed, baseline.finals.total, summary.finals.failed, summary.finals.total);
  const pTimeout = fisherOneSidedP(baseline.finals.timeouts, baseline.finals.total, summary.finals.timeouts, summary.finals.total);
  const throttledAt = records.filter((r) => r.throttled).map((r) => Math.round(r.startedMs / 1000));
  const evidence = {
    meetings: MEETINGS,
    loadMinutes: LOAD_MS / 60_000,
    firstTokenStatuses: firstTokens,
    baseline: baseline.finals,
    load: summary.finals,
    pFailed,
    pTimeout,
    windows: summary.windows,
    perMinute: summary.perMinute,
    throttledAtSeconds: throttledAt,
    connections: perUpstream,
    browser: { duringLoad, afterLoad },
    health: { total: health.length, non200: health.filter((s) => s !== 200).length },
    remote: server.remote,
  };
  await testInfo.attach('meeting-load.json', { body: JSON.stringify(evidence, null, 2), contentType: 'application/json' });
  console.info(`ML-1 evidence ${JSON.stringify(evidence)}`);

  // A1: no meeting refused.
  expect(firstTokens.every((s) => s === 200)).toBe(true);
  // A2: every meeting kept producing final captions (≥1 success in each of its 2-minute windows).
  for (const row of summary.windows) for (const count of row) expect(count).toBeGreaterThanOrEqual(1);
  // A3: failure and timeout ratios under load not significantly higher than the baseline.
  expect(baseline.finals.total).toBeGreaterThanOrEqual(40);
  expect(summary.finals.total).toBeGreaterThanOrEqual(180);
  expect(pFailed).toBeGreaterThanOrEqual(0.05);
  expect(pTimeout).toBeGreaterThanOrEqual(0.05);
  // A8: new meetings start during and after the load; every request got an HTTP response; health always 200.
  expect(duringLoad).toEqual({ ok: true });
  expect(afterLoad).toEqual({ ok: true });
  expect([...records, ...baselineRecords].filter((r) => r.outcome === 'network')).toEqual([]);
  expect(health.length).toBeGreaterThan(0);
  expect(health.every((s) => s === 200)).toBe(true);

  if (server.remote) {
    testInfo.annotations.push({
      type: 'server-log-unavailable',
      description: 'A4–A7 need the server process and its log; not judged against a deployed environment (plan §7.4)',
    });
    return;
  }
  const identityInUse = ['AIDH_DEP_SPEECH_AUTH_MODE', 'AIDH_DEP_CHAT_MODEL_AUTH_MODE', 'AIDH_DEP_GLOSSARY_STORE_AUTH_MODE'].some(
    (name) => process.env[name]?.trim() === 'platform-identity',
  );
  expect(samples.length).toBeGreaterThan(LOAD_MS / 1_000 / 2);
  for (const u of UPSTREAMS) {
    const c = perUpstream[u];
    // A4: never at the cap, so no request ever waited for a connection.
    expect(c.procMax, `${u} /proc max`).toBeLessThan(MAX_CONNECTIONS);
    // A5: within the cap, by the independent count and by the product's own log.
    expect(c.logMax, `${u} logged max`).toBeLessThanOrEqual(MAX_CONNECTIONS);
    // A6: the second half does not exceed the first half.
    expect(c.procSecondHalfMax, `${u} /proc second half`).toBeLessThanOrEqual(c.procFirstHalfMax);
    expect(c.logSecondHalfMax, `${u} logged second half`).toBeLessThanOrEqual(c.logFirstHalfMax);
    // A7: one log line per minute (identity only when the platform identity is used).
    if (u === 'identity' && !identityInUse) expect(c.logLines).toBe(0);
    else expect(c.logLines, `${u} log lines`).toBeGreaterThanOrEqual(9);
  }
  // The chat-model really was used through the server's pool.
  expect(perUpstream['chat-model'].procMax).toBeGreaterThan(0);
});
