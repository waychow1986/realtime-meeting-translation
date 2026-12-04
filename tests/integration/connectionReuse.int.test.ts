import { readFileSync } from 'node:fs';
import { Agent, getGlobalDispatcher, setGlobalDispatcher, type Dispatcher } from 'undici';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TranslationLine } from '../../src/shared/contracts.js';
import { buildRealApp, type RealApp } from '../support/realApp.js';
import { knownSecretValues } from '../support/env.js';
import { establishedSockets, resolveAll } from '../support/socketCount.js';

// IT-1 (AC-7, AC-1, FR-007) and IT-2 (FR-009) against the real dev instances.
// The service runs on Node 22 (Dockerfile), whose global fetch speaks HTTP/1.1 with no connection limit; newer Node
// versions (such as the one in the agent and validation image) negotiate HTTP/2 and would hide the defect. IT-1 makes
// the process-wide fetch behave like Node 22 (HTTP/1.1, unlimited connections) so it reproduces production; code that
// manages its own connections is not affected by this.
// The test process never talks to the chat-model itself and app.inject does not use sockets, so every connection
// from this process to the chat-model addresses belongs to the server under test.
const MAX_CONNECTIONS = 128;
const BURST = 200;
const CJK = /[一-鿿]/;

interface SentenceFile {
  sets: Record<string, { sentences: string[] }>;
}
const english = (JSON.parse(readFileSync('tests/fixtures/sentences.en.json', 'utf8')) as SentenceFile).sets;
const SENTENCES = Object.values(english).flatMap((set) => set.sentences);

function lines(payload: string): TranslationLine[] {
  return payload
    .split('\n')
    .filter((line) => line.trim().startsWith('{'))
    .map((line) => JSON.parse(line) as TranslationLine);
}

describe('connections from the server to the translation service (IT-1, AC-7)', () => {
  let real: RealApp;
  let chatAddresses: Set<string>;
  let previousDispatcher: Dispatcher;

  beforeAll(async () => {
    previousDispatcher = getGlobalDispatcher();
    setGlobalDispatcher(new Agent({ allowH2: false }));
    real = await buildRealApp();
    chatAddresses = await resolveAll(new URL(real.config.chat.baseUrl).hostname);
  });

  afterAll(async () => {
    await real.app.close();
    const node22Like = getGlobalDispatcher();
    setGlobalDispatcher(previousDispatcher);
    await node22Like.close();
  });

  it(`stays at or below ${MAX_CONNECTIONS} connections during a burst of ${BURST} concurrent translations`, async () => {
    let peak = 0;
    const sampler = setInterval(() => {
      peak = Math.max(peak, establishedSockets(process.pid, chatAddresses));
    }, 100);
    const outcomes: Record<string, number> = {};
    try {
      await Promise.all(
        Array.from({ length: BURST }, async (_, i) => {
          const response = await real.app.inject({
            method: 'POST',
            url: '/api/translations',
            headers: { ...real.sameOriginHeaders, 'content-type': 'application/json' },
            payload: { kind: 'final', sourceLanguage: 'en-US', text: `${SENTENCES[i % SENTENCES.length]} (${i + 1})` },
          });
          const last = lines(response.payload).at(-1);
          const key = response.statusCode !== 200 ? `http_${response.statusCode}` : last?.type === 'error' ? last.code : (last?.type ?? 'none');
          outcomes[key] = (outcomes[key] ?? 0) + 1;
        }),
      );
    } finally {
      clearInterval(sampler);
    }
    peak = Math.max(peak, establishedSockets(process.pid, chatAddresses));
    // Counts only, never content (constitution): kept in the test output as evidence.
    console.info(`IT-1 peak connections to chat-model: ${peak}; outcomes ${JSON.stringify(outcomes)}`);
    expect(peak).toBeGreaterThan(0);
    expect(peak).toBeLessThanOrEqual(MAX_CONNECTIONS);

    // FR-007: the server keeps serving after the burst without a restart.
    const after = await real.app.inject({
      method: 'POST',
      url: '/api/translations',
      headers: { ...real.sameOriginHeaders, 'content-type': 'application/json' },
      payload: { kind: 'final', sourceLanguage: 'en-US', text: SENTENCES[0] },
    });
    expect(after.statusCode).toBe(200);
    const afterLines = lines(after.payload);
    expect(afterLines.at(-1)).toEqual({ type: 'done' });
    const text = afterLines.flatMap((l) => (l.type === 'delta' ? [l.text] : [])).join('');
    expect(text).toMatch(CJK);
  }, 300_000);
});

describe('speech token when the server cannot reach the speech service (IT-2, FR-009)', () => {
  let real: RealApp;

  beforeAll(async () => {
    real = await buildRealApp({ AIDH_DEP_SPEECH_ENDPOINT: '127.0.0.1:1' });
  });

  afterAll(async () => {
    await real.app.close();
  });

  it('answers 502 upstream_unavailable within 5 seconds and logs no address or key', async () => {
    const started = Date.now();
    const response = await real.app.inject({ method: 'POST', url: '/api/speech-token', headers: real.sameOriginHeaders });
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(response.statusCode).toBe(502);
    expect(response.json()).toEqual({ error: 'upstream_unavailable' });
    const failed = real.sink.records().filter((r) => r.event === 'speech_token_failed');
    expect(failed.length).toBeGreaterThan(0);
    const raw = real.sink.raw();
    expect(raw).not.toContain('127.0.0.1');
    for (const { value } of knownSecretValues()) expect(raw).not.toContain(value);
  });
});
