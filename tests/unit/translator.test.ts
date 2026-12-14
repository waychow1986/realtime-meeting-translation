import { describe, expect, it } from 'vitest';
import { buildChatRequestBody, createTranslator, isChineseSource, type FetchLike } from '../../src/server/translation/translator.js';
import { identityAuth } from '../../src/server/auth/azureAuth.js';

function sseResponse(events: string[], status = 200): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const e of events) controller.enqueue(encoder.encode(e));
      controller.close();
    },
  });
  return new Response(body, { status, headers: { 'content-type': 'text/event-stream' } });
}

function chunk(content: string | null, extra: Record<string, unknown> = {}): string {
  return `data: ${JSON.stringify({ model: 'gpt-5.1-2025-11-13', choices: [{ index: 0, delta: content === null ? {} : { content }, finish_reason: null }], ...extra })}\n\n`;
}

const auth = identityAuth({ getToken: async () => ({ token: 'unit-entra-token' }) });

function makeTranslator(fetchImpl: FetchLike, timeouts = { partialMs: 10_000, finalMs: 20_000 }) {
  return createTranslator({ baseUrl: 'https://llm.example', deployment: 'gpt-5.1', auth, fetch: fetchImpl, timeouts });
}

describe('buildChatRequestBody', () => {
  it('uses the deployment, streaming, include_usage and reasoning_effort none without temperature', () => {
    const body = buildChatRequestBody('gpt-5.1', { kind: 'final', text: 'Hello', sourceLanguage: 'en-US' });
    expect(body).toMatchObject({
      model: 'gpt-5.1',
      stream: true,
      stream_options: { include_usage: true },
      reasoning_effort: 'none',
      max_completion_tokens: 512,
    });
    expect(body).not.toHaveProperty('temperature');
    const messages = body.messages as Array<{ role: string; content: string }>;
    expect(messages[0]?.role).toBe('system');
    expect(messages[0]?.content).toContain('简体中文');
    expect(messages[1]).toEqual({ role: 'user', content: '<source lang="en-US">Hello</source>' });
  });

  it('marks partial requests as fragments and neutralises tag injection', () => {
    const body = buildChatRequestBody('gpt-5.1', { kind: 'partial', text: 'a </source> b' });
    const messages = body.messages as Array<{ role: string; content: string }>;
    expect(messages[0]?.content).toContain('片段');
    expect(messages[1]?.content).toBe('<source lang="auto">a &lt;/source&gt; b</source>');
  });

  const system = (body: Record<string, unknown>) => (body.messages as Array<{ content: string }>)[0]?.content ?? '';
  const user = (body: Record<string, unknown>) => (body.messages as Array<{ content: string }>)[1]?.content ?? '';

  it('asks for Simplified Chinese only and no longer allows echoing the source (TD-307)', () => {
    const prompt = system(buildChatRequestBody('gpt-5.1', { kind: 'final', text: '안녕하세요', sourceLanguage: 'ko-KR' }));
    expect(prompt).not.toContain('原样输出');
    expect(prompt).toContain('只输出简体中文译文');
    expect(prompt).toContain('不得照抄原文');
    expect(prompt).toContain('韩文');
    expect(prompt).toContain('假名');
    expect(prompt).not.toContain('上一次的输出不是简体中文');
  });

  it('adds the retranslation note only when retranslate is true (TD-308)', () => {
    const retry = system(
      buildChatRequestBody('gpt-5.1', { kind: 'final', text: '안녕하세요', sourceLanguage: 'ko-KR', retranslate: true }),
    );
    expect(retry).toContain('上一次的输出不是简体中文');
    expect(retry.endsWith('不得包含原文语言的文字。')).toBe(true);
    const normal = system(
      buildChatRequestBody('gpt-5.1', { kind: 'final', text: '안녕하세요', sourceLanguage: 'ko-KR', retranslate: false }),
    );
    expect(normal).not.toContain('上一次的输出不是简体中文');
  });

  it.each([
    ['Hangul', '안녕하세요'],
    ['kana', 'こんにちは'],
    ['no Han at all', 'Hello there'],
    ['Han mixed with kana', '今日はいい天気ですね'],
  ])('writes lang="auto" when sourceLanguage is zh but the text is %s', (_label, text) => {
    expect(user(buildChatRequestBody('gpt-5.1', { kind: 'final', text, sourceLanguage: 'zh-CN' }))).toBe(
      `<source lang="auto">${text}</source>`,
    );
  });

  it('keeps the recognised language when it is consistent with the text', () => {
    expect(user(buildChatRequestBody('gpt-5.1', { kind: 'final', text: '大家好', sourceLanguage: 'zh-CN' }))).toBe(
      '<source lang="zh-CN">大家好</source>',
    );
    expect(user(buildChatRequestBody('gpt-5.1', { kind: 'partial', text: '안녕', sourceLanguage: 'ko-KR' }))).toBe(
      '<source lang="ko-KR">안녕</source>',
    );
    expect(user(buildChatRequestBody('gpt-5.1', { kind: 'final', text: 'こんにちは', sourceLanguage: 'ja-JP' }))).toBe(
      '<source lang="ja-JP">こんにちは</source>',
    );
  });
});

describe('translator.translate', () => {
  it('streams deltas and reports usage/model metadata', async () => {
    let captured: { url: string; init: RequestInit } | undefined;
    const fetchImpl: FetchLike = async (url, init) => {
      captured = { url: String(url), init: init ?? {} };
      return sseResponse([
        chunk(null, { choices: [] }),
        chunk('大家'),
        chunk('早上好'),
        chunk(null, { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }),
        `data: ${JSON.stringify({ model: 'gpt-5.1-2025-11-13', choices: [], usage: { completion_tokens: 4, completion_tokens_details: { reasoning_tokens: 0 } } })}\n\n`,
        'data: [DONE]\n\n',
      ]);
    };
    const deltas: string[] = [];
    const result = await makeTranslator(fetchImpl).translate(
      { kind: 'final', text: 'Good morning' },
      { signal: new AbortController().signal, onDelta: (t) => deltas.push(t) },
    );
    expect(deltas).toEqual(['大家', '早上好']);
    expect(result).toMatchObject({ ok: true, deltaCount: 2, reasoningTokens: 0, model: 'gpt-5.1-2025-11-13' });
    expect(captured?.url).toBe('https://llm.example/openai/v1/chat/completions');
    expect((captured?.init.headers as Record<string, string>).Authorization).toBe('Bearer unit-entra-token');
    expect(captured?.init.headers as Record<string, string>).not.toHaveProperty('api-key');
  });

  it('handles SSE events split across network chunks', async () => {
    const full = chunk('你好') + 'data: [DONE]\n\n';
    const parts = [full.slice(0, 7), full.slice(7, 30), full.slice(30)];
    const deltas: string[] = [];
    const result = await makeTranslator(async () => sseResponse(parts)).translate(
      { kind: 'final', text: 'Hi' },
      { signal: new AbortController().signal, onDelta: (t) => deltas.push(t) },
    );
    expect(deltas).toEqual(['你好']);
    expect(result.ok).toBe(true);
  });

  it.each([
    [429, '{"error":{"code":"429"}}', 'upstream_throttled'],
    [500, '{}', 'upstream_unavailable'],
    [503, '{}', 'upstream_unavailable'],
    [400, '{"error":{"code":"content_filter","message":"filtered"}}', 'upstream_rejected'],
    [400, '{"error":{"code":"invalid_value"}}', 'upstream_unavailable'],
  ])('maps upstream HTTP %i to %s', async (status, body, code) => {
    const result = await makeTranslator(async () => new Response(body, { status })).translate(
      { kind: 'final', text: 'x' },
      { signal: new AbortController().signal, onDelta: () => undefined },
    );
    expect(result).toMatchObject({ ok: false, code, upstreamStatus: status });
  });

  it('maps content_filter finish_reason to upstream_rejected', async () => {
    const result = await makeTranslator(async () =>
      sseResponse([chunk('部分'), chunk(null, { choices: [{ index: 0, delta: {}, finish_reason: 'content_filter' }] })]),
    ).translate({ kind: 'final', text: 'x' }, { signal: new AbortController().signal, onDelta: () => undefined });
    expect(result).toMatchObject({ ok: false, code: 'upstream_rejected' });
  });

  it('cancels the upstream body when the stream is left early ([DONE] or content_filter before the body ends)', async () => {
    const encoder = new TextEncoder();
    const cancelled: unknown[] = [];
    const openBody = (events: string[]) =>
      new ReadableStream<Uint8Array>({
        start(controller) {
          for (const e of events) controller.enqueue(encoder.encode(e));
        },
        cancel(reason) {
          cancelled.push(reason);
        },
      });
    const done = await makeTranslator(async () => new Response(openBody([chunk('你好'), 'data: [DONE]\n\n']))).translate(
      { kind: 'final', text: 'x' },
      { signal: new AbortController().signal, onDelta: () => undefined },
    );
    const filtered = await makeTranslator(
      async () =>
        new Response(openBody([chunk(null, { choices: [{ index: 0, delta: {}, finish_reason: 'content_filter' }] })])),
    ).translate({ kind: 'final', text: 'x' }, { signal: new AbortController().signal, onDelta: () => undefined });
    expect(done.ok).toBe(true);
    expect(filtered).toMatchObject({ ok: false, code: 'upstream_rejected' });
    expect(cancelled).toHaveLength(2);
  });

  it('maps network errors to upstream_unavailable', async () => {
    const result = await makeTranslator(async () => {
      throw new TypeError('fetch failed');
    }).translate({ kind: 'final', text: 'x' }, { signal: new AbortController().signal, onDelta: () => undefined });
    expect(result).toMatchObject({ ok: false, code: 'upstream_unavailable' });
  });

  it('maps a stalled upstream to timeout using the kind specific budget', async () => {
    const fetchImpl: FetchLike = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason ?? new Error('aborted')));
      });
    const started = Date.now();
    const result = await makeTranslator(fetchImpl, { partialMs: 30, finalMs: 60 }).translate(
      { kind: 'final', text: 'x' },
      { signal: new AbortController().signal, onDelta: () => undefined },
    );
    expect(result).toMatchObject({ ok: false, code: 'timeout' });
    expect(Date.now() - started).toBeGreaterThanOrEqual(50);
  });

  it('reports client aborts as aborted without upstream error', async () => {
    const controller = new AbortController();
    const fetchImpl: FetchLike = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason ?? new Error('aborted')));
      });
    const pending = makeTranslator(fetchImpl).translate(
      { kind: 'final', text: 'x' },
      { signal: controller.signal, onDelta: () => undefined },
    );
    controller.abort();
    expect(await pending).toMatchObject({ ok: false, code: 'client_aborted' });
  });

  it('treats a stream that ends without [DONE] or finish as upstream_unavailable', async () => {
    const result = await makeTranslator(async () => sseResponse([chunk('半')])).translate(
      { kind: 'final', text: 'x' },
      { signal: new AbortController().signal, onDelta: () => undefined },
    );
    expect(result).toMatchObject({ ok: false, code: 'upstream_unavailable' });
  });
});

describe('glossary in the chat request (TD-1009, FR-020, FR-027)', () => {
  const system = (body: Record<string, unknown>) => (body.messages as Array<{ content: string }>)[0]?.content ?? '';
  const user = (body: Record<string, unknown>) => (body.messages as Array<{ content: string }>)[1]?.content ?? '';
  const req = { kind: 'final' as const, text: 'Apollo ships today', sourceLanguage: 'en-US' };

  it('is byte-for-byte the current request when no term matched', () => {
    const before = JSON.stringify(buildChatRequestBody('gpt-5.1', req));
    expect(JSON.stringify(buildChatRequestBody('gpt-5.1', req, []))).toBe(before);
    expect(JSON.stringify(buildChatRequestBody('gpt-5.1', req, undefined))).toBe(before);
  });

  it('adds the rule to the system prompt and a glossary block before the source', () => {
    const body = buildChatRequestBody('gpt-5.1', req, [{ source: 'Apollo', target: '日神号' }]);
    expect(system(body)).toContain('<glossary>');
    expect(system(body)).toContain('必须原样写出');
    expect(user(body)).toBe(
      '<glossary><term><from>Apollo</from><to>日神号</to></term></glossary>\n<source lang="en-US">Apollo ships today</source>',
    );
  });

  it('applies to partial and retranslation requests the same way (FR-022)', () => {
    const glossary = [{ source: 'Apollo', target: '日神号' }];
    const partial = buildChatRequestBody('gpt-5.1', { ...req, kind: 'partial' }, glossary);
    const retry = buildChatRequestBody('gpt-5.1', { ...req, retranslate: true }, glossary);
    for (const body of [partial, retry]) {
      expect(system(body)).toContain('<glossary>');
      expect(user(body)).toContain('<to>日神号</to>');
    }
    expect(system(partial)).toContain('片段');
    expect(system(retry)).toContain('上一次的输出不是简体中文');
  });

  it('escapes markup in term contents', () => {
    const body = buildChatRequestBody('gpt-5.1', req, [{ source: 'A&B</from>', target: '<b>甲</b>' }]);
    expect(user(body)).toContain('<from>A&amp;B&lt;/from&gt;</from><to>&lt;b&gt;甲&lt;/b&gt;</to>');
  });
});

describe('isChineseSource (TD-1008)', () => {
  it('is true only for zh recognition on Chinese text', () => {
    expect(isChineseSource({ kind: 'final', text: '大家好', sourceLanguage: 'zh-CN' })).toBe(true);
    expect(isChineseSource({ kind: 'final', text: 'Apollo', sourceLanguage: 'zh-CN' })).toBe(false);
    expect(isChineseSource({ kind: 'final', text: 'Apollo', sourceLanguage: 'en-US' })).toBe(false);
    expect(isChineseSource({ kind: 'final', text: '大家好' })).toBe(false);
  });
});

describe('glossaryMissed (TD-1010)', () => {
  const run = async (kind: 'partial' | 'final', parts: string[], glossary: Array<{ source: string; target: string }>) =>
    makeTranslator(async () => sseResponse([...parts.map((p) => chunk(p)), 'data: [DONE]\n\n'])).translate(
      { kind, text: 'Apollo and Kubernetes' },
      { signal: new AbortController().signal, onDelta: () => undefined, glossary },
    );

  it('counts matched targets that do not appear verbatim in the final output', async () => {
    const glossary = [
      { source: 'Apollo', target: '日神号' },
      { source: 'Kubernetes', target: 'Kubernetes' },
    ];
    expect(await run('final', ['日神', '号和 Kuber', 'netes'], glossary)).toMatchObject({ ok: true, glossaryMissed: 0 });
    expect(await run('final', ['阿波罗和 Kubernetes'], glossary)).toMatchObject({ ok: true, glossaryMissed: 1 });
  });

  it('is absent for partial requests and when nothing matched', async () => {
    const partial = await run('partial', ['阿波罗'], [{ source: 'Apollo', target: '日神号' }]);
    expect(partial).not.toHaveProperty('glossaryMissed');
    const none = await run('final', ['阿波罗'], []);
    expect(none).not.toHaveProperty('glossaryMissed');
  });

  it('passes the matched terms to the model request', async () => {
    let body = '';
    await makeTranslator(async (_url, init) => {
      body = String(init?.body);
      return sseResponse([chunk('日神号'), 'data: [DONE]\n\n']);
    }).translate(
      { kind: 'final', text: 'Apollo' },
      { signal: new AbortController().signal, onDelta: () => undefined, glossary: [{ source: 'Apollo', target: '日神号' }] },
    );
    expect(body).toContain('<to>日神号</to>');
  });
});

describe('client aborts keep the upstream connection reusable (TD-1405, FR-001)', () => {
  // Loopback SSE upstream behind the production connection pool: observes whether the connection survives.
  interface SseUpstream {
    origin: string;
    accepted(): number;
    closedSockets(): number;
    finishedResponses(): number;
    close(): Promise<void>;
  }

  async function sseUpstream(mode: 'slow-finish' | 'never-finish' | 'done-then-end'): Promise<SseUpstream> {
    const { default: http } = await import('node:http');
    const sockets = new Set<import('node:net').Socket>();
    let accepted = 0;
    let closed = 0;
    let finished = 0;
    const server = http.createServer((req, res) => {
      req.resume();
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(chunk('第一'));
      res.on('finish', () => (finished += 1));
      if (mode === 'never-finish') return;
      if (mode === 'done-then-end') {
        // [DONE] first, the end of the chunked response a moment later (as separate packets).
        res.write(chunk(null, { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }));
        res.write('data: [DONE]\n\n');
        setTimeout(() => res.end(), 30);
        return;
      }
      setTimeout(() => {
        res.write(chunk('第二'));
        res.write(chunk(null, { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }));
        res.end('data: [DONE]\n\n');
      }, 200);
    });
    server.on('connection', (socket) => {
      accepted += 1;
      sockets.add(socket);
      socket.on('close', () => {
        closed += 1;
        sockets.delete(socket);
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as import('node:net').AddressInfo;
    return {
      origin: `http://127.0.0.1:${port}`,
      accepted: () => accepted,
      closedSockets: () => closed,
      finishedResponses: () => finished,
      close: () =>
        new Promise<void>((resolve) => {
          for (const s of sockets) s.destroy();
          server.close(() => resolve());
        }),
    };
  }

  async function pooledTranslator(origin: string, timeouts = { partialMs: 10_000, finalMs: 20_000 }) {
    const { createUpstreamConnections } = await import('../../src/server/upstream/connections.js');
    const connections = createUpstreamConnections({ speechStsOrigin: origin, chatModelOrigin: origin, identityInUse: false });
    const translator = createTranslator({ baseUrl: origin, deployment: 'gpt-5.1', auth, fetch: connections.fetchFor('chat-model'), timeouts });
    return { translator, connections };
  }

  const until = async (check: () => boolean, ms = 3_000) => {
    const deadline = Date.now() + ms;
    while (!check()) {
      if (Date.now() > deadline) throw new Error('condition not reached');
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  };

  it('UT-9: returns client_aborted at once, stops onDelta, reads the rest in the background and reuses the connection', async () => {
    const upstream = await sseUpstream('slow-finish');
    const { translator, connections } = await pooledTranslator(upstream.origin);
    try {
      const controller = new AbortController();
      const deltas: string[] = [];
      const pending = translator.translate(
        { kind: 'partial', text: 'x' },
        {
          signal: controller.signal,
          onDelta: (text) => {
            deltas.push(text);
            controller.abort();
          },
        },
      );
      const started = Date.now();
      expect(await pending).toMatchObject({ ok: false, code: 'client_aborted' });
      expect(Date.now() - started).toBeLessThan(150);
      await until(() => upstream.finishedResponses() === 1);
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(deltas).toEqual(['第一']);
      expect(upstream.closedSockets()).toBe(0);

      const second = await translator.translate({ kind: 'final', text: 'y' }, { signal: new AbortController().signal, onDelta: () => undefined });
      expect(second.ok).toBe(true);
      expect(upstream.accepted()).toBe(1);
    } finally {
      await connections.close();
      await upstream.close();
    }
  });

  it('UT-10: when the upstream never finishes after a client abort, the deadline destroys it without unhandled rejections', async () => {
    const upstream = await sseUpstream('never-finish');
    const { translator, connections } = await pooledTranslator(upstream.origin, { partialMs: 300, finalMs: 600 });
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    try {
      const controller = new AbortController();
      const result = await translator.translate(
        { kind: 'partial', text: 'x' },
        { signal: controller.signal, onDelta: () => controller.abort() },
      );
      expect(result).toMatchObject({ ok: false, code: 'client_aborted' });
      await until(() => upstream.closedSockets() === 1, 2_000);
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
      await connections.close();
      await upstream.close();
    }
  });

  it('keeps the connection of a stream that ends just after [DONE] instead of cancelling it (FR-001)', async () => {
    const upstream = await sseUpstream('done-then-end');
    const { translator, connections } = await pooledTranslator(upstream.origin);
    try {
      for (let i = 0; i < 3; i += 1) {
        const result = await translator.translate({ kind: 'final', text: 'x' }, { signal: new AbortController().signal, onDelta: () => undefined });
        expect(result.ok).toBe(true);
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      expect(upstream.accepted()).toBe(1);
      expect(upstream.closedSockets()).toBe(0);
    } finally {
      await connections.close();
      await upstream.close();
    }
  });

  it('returns client_aborted at once when the client leaves before the response headers arrive', async () => {
    let release: (() => void) | undefined;
    const fetchImpl: FetchLike = async () => {
      await new Promise<void>((resolve) => (release = resolve));
      return sseResponse([chunk('你好'), 'data: [DONE]\n\n']);
    };
    const controller = new AbortController();
    const deltas: string[] = [];
    const pending = makeTranslator(fetchImpl).translate({ kind: 'final', text: 'x' }, { signal: controller.signal, onDelta: (t) => deltas.push(t) });
    await new Promise((resolve) => setTimeout(resolve, 10));
    controller.abort();
    expect(await pending).toMatchObject({ ok: false, code: 'client_aborted' });
    release?.();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(deltas).toEqual([]);
  });
});

describe('managed identity failures (016 TRN-1, FR-011, A-4)', () => {
  it('returns upstream_unavailable without calling the model when the identity token cannot be obtained', async () => {
    let fetchCount = 0;
    const translator = createTranslator({
      baseUrl: 'https://llm.example',
      deployment: 'gpt-5.1',
      auth: identityAuth({
        getToken: async () => {
          throw new Error('identity endpoint unreachable');
        },
      }),
      fetch: async () => {
        fetchCount += 1;
        return sseResponse(['data: [DONE]\n\n']);
      },
    });
    const result = await translator.translate({ kind: 'final', text: 'Hi' }, { signal: new AbortController().signal, onDelta: () => undefined });
    expect(result).toMatchObject({ ok: false, code: 'upstream_unavailable' });
    expect(fetchCount).toBe(0);
  });

  it.each([401, 403])('maps a model rejection of the identity (HTTP %i) the same way as before', async (status) => {
    const result = await makeTranslator(async () =>
      new Response(JSON.stringify({ error: { code: 'PermissionDenied' } }), { status, headers: { 'content-type': 'application/json' } }),
    ).translate({ kind: 'final', text: 'Hi' }, { signal: new AbortController().signal, onDelta: () => undefined });
    expect(result).toMatchObject({ ok: false, code: 'upstream_unavailable', upstreamStatus: status });
  });
});
