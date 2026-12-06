import { describe, expect, it } from 'vitest';
import { fisherOneSidedP, sentencePlan, summarize, type RequestRecord } from '../e2e/meetingLoad.js';

describe('load acceptance statistics (014 UT-17)', () => {
  it('fisherOneSidedP matches known values', () => {
    expect(fisherOneSidedP(0, 48, 0, 200)).toBe(1);
    const p13 = fisherOneSidedP(0, 48, 13, 200);
    const p14 = fisherOneSidedP(0, 48, 14, 200);
    expect(p13).toBeGreaterThan(0.05);
    expect(p13).toBeCloseTo(0.056, 2);
    expect(p14).toBeLessThan(0.05);
    expect(p14).toBeCloseTo(0.045, 2);
    // Fewer failures under load than in the baseline can never be significant.
    expect(fisherOneSidedP(5, 48, 1, 200)).toBeGreaterThan(0.9);
  });

  it('sentencePlan: meeting i starts at i × 3 s, one sentence per 60 s, an interim request on every 4th', () => {
    const plan = sentencePlan({ index: 2, firstOffsetMs: 3_000, intervalMs: 60_000, partialEvery: 4, durationMs: 600_000 });
    expect(plan).toHaveLength(10);
    expect(plan[0]).toEqual({ number: 1, atMs: 6_000, partial: false });
    expect(plan[1]?.atMs).toBe(66_000);
    expect(plan.filter((p) => p.partial).map((p) => p.number)).toEqual([4, 8]);
    expect(sentencePlan({ index: 0, firstOffsetMs: 3_000, intervalMs: 5_000, partialEvery: 4, durationMs: 240_000 })).toHaveLength(48);
  });

  it('summarize counts successes per meeting window and requests per minute', () => {
    const rec = (meeting: number, plannedMs: number, outcome: string, extra: Partial<RequestRecord> = {}): RequestRecord => ({
      meeting,
      kind: 'final',
      sentence: 1,
      plannedMs,
      startedMs: plannedMs,
      endedMs: plannedMs + 2_000,
      outcome,
      ...extra,
    });
    const records: RequestRecord[] = [
      { meeting: 0, kind: 'token', plannedMs: 0, startedMs: 0, endedMs: 100, outcome: 'done' },
      rec(0, 0, 'done'),
      rec(0, 60_000, 'timeout', { retried: true }),
      rec(0, 120_000, 'done'),
      rec(1, 3_000, 'upstream_throttled', { retried: true, throttled: true }),
      rec(1, 63_000, 'done', { retried: true, throttled: true }),
      { meeting: 1, kind: 'partial', sentence: 2, plannedMs: 63_000, startedMs: 63_000, endedMs: 63_500, outcome: 'aborted' },
    ];
    const summary = summarize(records, { meetings: 2, firstOffsetMs: 3_000, windowMs: 120_000, windowCount: 2 });
    expect(summary.windows).toEqual([
      [1, 1],
      [1, 0],
    ]);
    expect(summary.finals).toEqual({ total: 5, failed: 2, timeouts: 1, throttled: 2 });
    expect(summary.perMinute).toEqual([
      { minute: 0, partial: 0, final: 3, finalOk: 1, finalFailed: { upstream_throttled: 1 }, throttled: 1 },
      { minute: 1, partial: 1, final: 4, finalOk: 1, finalFailed: { timeout: 1 }, throttled: 1 },
      { minute: 2, partial: 0, final: 1, finalOk: 1, finalFailed: {}, throttled: 0 },
    ]);
  });
});
