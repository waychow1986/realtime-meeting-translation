import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLogger } from '../../src/server/logger.js';
import { startConnectionReport } from '../../src/server/upstream/connectionReport.js';
import type { UpstreamName } from '../../src/server/upstream/connections.js';
import { MemoryLogSink } from '../support/memoryLogSink.js';

interface Rule {
  name: string;
  kind: 'structured' | 'pattern';
  field?: string;
  values?: string[];
  pattern?: string;
}
const deployment = JSON.parse(readFileSync('docs/deployment.json', 'utf8')) as { operations: { errorLogRules: Rule[] } };
const rules = deployment.operations.errorLogRules;

function ruleMatches(rule: Rule, line: string): RegExpExecArray | boolean | null {
  if (rule.kind === 'pattern') return new RegExp(rule.pattern ?? '').exec(line);
  const record = JSON.parse(line) as Record<string, unknown>;
  return rule.values?.includes(String(record[rule.field ?? ''])) ?? false;
}

function counter(values: Array<{ upstream: UpstreamName; connections: number }>) {
  return { counts: () => values };
}

describe('per-minute connection report (TD-1406, FR-020~FR-022)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('UT-7: writes one upstream_connections line per upstream every 60 s, zeros included, nothing else, until stopped', () => {
    const sink = new MemoryLogSink();
    const logger = createLogger({ level: 'info', destination: sink });
    const stop = startConnectionReport(
      logger,
      counter([
        { upstream: 'speech-sts', connections: 0 },
        { upstream: 'chat-model', connections: 12 },
        { upstream: 'glossary-store', connections: 1 },
      ]),
    );
    vi.advanceTimersByTime(59_999);
    expect(sink.records()).toHaveLength(0);
    vi.advanceTimersByTime(1);
    expect(sink.records().map((r) => [r.upstream, r.connections])).toEqual([
      ['speech-sts', 0],
      ['chat-model', 12],
      ['glossary-store', 1],
    ]);
    vi.advanceTimersByTime(60_000);
    const records = sink.records();
    expect(records).toHaveLength(6);
    for (const record of records) {
      expect(Object.keys(record)).toEqual(['level', 'time', 'event', 'upstream', 'connections', 'msg']);
      expect(record).toMatchObject({ level: 'info', event: 'upstream_connections', msg: 'upstream connections' });
    }
    stop();
    vi.advanceTimersByTime(180_000);
    expect(sink.records()).toHaveLength(6);
  });

  it('UT-8: the over-cap rule in docs/deployment.json matches 129 and above only, and only this rule matches', () => {
    const sink = new MemoryLogSink();
    const logger = createLogger({ level: 'info', destination: sink });
    const values = [128, 129, 1000, 0];
    const stop = startConnectionReport(
      logger,
      counter(values.map((connections) => ({ upstream: 'chat-model' as const, connections }))),
    );
    vi.advanceTimersByTime(60_000);
    stop();
    const lines = sink.raw().trim().split('\n');
    expect(lines).toHaveLength(4);
    const overCap = rules.find((r) => r.name === 'upstream-connections-over-cap');
    expect(overCap?.kind).toBe('pattern');
    const others = rules.filter((r) => r.name !== 'upstream-connections-over-cap');
    expect(others).toHaveLength(3);
    const [at128, at129, at1000, at0] = lines;
    expect(ruleMatches(overCap!, at128!)).toBeNull();
    expect(ruleMatches(overCap!, at0!)).toBeNull();
    expect((ruleMatches(overCap!, at129!) as RegExpExecArray).groups?.message).toBe('129');
    expect((ruleMatches(overCap!, at1000!) as RegExpExecArray).groups?.message).toBe('1000');
    for (const rule of others) for (const line of lines) expect(Boolean(ruleMatches(rule, line))).toBe(false);
  });
});
