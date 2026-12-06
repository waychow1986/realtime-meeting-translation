import http from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import {
  MAX_CONNECTIONS_PER_UPSTREAM,
  agentConnectionCount,
  keepAliveAgentOptions,
  createUpstreamConnections,
  type UpstreamConnections,
} from '../../src/server/upstream/connections.js';

/**
 * Loopback fake upstream used only to observe the connection mechanics (FR-001~FR-007). It is supporting evidence;
 * the real services are exercised by the integration and end-to-end tests.
 */
interface FakeUpstream {
  origin: string;
  port: number;
  /** Connections currently open on the server side, its peak and the total ever accepted. */
  open(): number;
  peak(): number;
  accepted(): number;
  close(): Promise<void>;
}

async function fakeUpstream(holdMs: number, port = 0): Promise<FakeUpstream> {
  const sockets = new Set<Socket>();
  let peak = 0;
  let accepted = 0;
  const server = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      setTimeout(() => {
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.end('ok');
      }, holdMs);
    });
  });
  server.keepAliveTimeout = 60_000;
  server.on('connection', (socket: Socket) => {
    accepted += 1;
    sockets.add(socket);
    peak = Math.max(peak, sockets.size);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  const actualPort = (server.address() as AddressInfo).port;
  return {
    origin: `http://127.0.0.1:${actualPort}`,
    port: actualPort,
    open: () => sockets.size,
    peak: () => peak,
    accepted: () => accepted,
    close: () =>
      new Promise<void>((resolve) => {
        for (const s of sockets) s.destroy();
        server.close(() => resolve());
      }),
  };
}

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.();
});

function connectionsFor(chatOrigin: string, extra: { maxConnections?: number; identityInUse?: boolean } = {}): UpstreamConnections {
  const connections = createUpstreamConnections({
    speechStsOrigin: 'http://127.0.0.1:9',
    chatModelOrigin: chatOrigin,
    identityInUse: extra.identityInUse ?? false,
    maxConnections: extra.maxConnections,
  });
  cleanups.push(() => connections.close());
  return connections;
}

function countOf(connections: UpstreamConnections, name: string): number | undefined {
  return connections.counts().find((c) => c.upstream === name)?.connections;
}

describe('upstream connections (TD-1401~TD-1404)', () => {
  it('UT-1: 300 concurrent requests never use more than 128 connections and all succeed (FR-002, FR-005)', async () => {
    const upstream = await fakeUpstream(300);
    cleanups.push(() => upstream.close());
    const connections = connectionsFor(upstream.origin);
    const fetchChat = connections.fetchFor('chat-model');
    let reportedPeak = 0;
    const sampler = setInterval(() => {
      reportedPeak = Math.max(reportedPeak, countOf(connections, 'chat-model') ?? 0);
    }, 20);
    const statuses = await Promise.all(
      Array.from({ length: 300 }, async () => {
        const response = await fetchChat(`${upstream.origin}/x`, { method: 'POST', body: '{}' });
        await response.text();
        return response.status;
      }),
    );
    clearInterval(sampler);
    expect(MAX_CONNECTIONS_PER_UPSTREAM).toBe(128);
    expect(statuses.every((s) => s === 200)).toBe(true);
    expect(upstream.peak()).toBeLessThanOrEqual(128);
    expect(upstream.peak()).toBeGreaterThan(1);
    expect(reportedPeak).toBeLessThanOrEqual(128);
  }, 20_000);

  it('UT-2: later rounds reuse the connections of the first round (FR-001, FR-003)', async () => {
    const upstream = await fakeUpstream(50);
    cleanups.push(() => upstream.close());
    const fetchChat = connectionsFor(upstream.origin).fetchFor('chat-model');
    for (let round = 0; round < 5; round += 1) {
      await Promise.all(
        Array.from({ length: 50 }, async () => {
          const response = await fetchChat(`${upstream.origin}/x`, { method: 'POST', body: '{}' });
          await response.text();
        }),
      );
      // undici frees a connection one macrotask after its body resolved; meetings' sentences are never that close.
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(upstream.accepted()).toBeLessThanOrEqual(50);
  });

  it('UT-3: a request waiting for a connection fails with its own deadline and opens no extra connection (FR-005)', async () => {
    const upstream = await fakeUpstream(1_000);
    cleanups.push(() => upstream.close());
    const fetchChat = connectionsFor(upstream.origin, { maxConnections: 2 }).fetchFor('chat-model');
    const busy = [0, 1].map(async () => (await fetchChat(`${upstream.origin}/x`, { method: 'POST', body: '{}' })).text());
    await new Promise((resolve) => setTimeout(resolve, 100));
    const waiting = fetchChat(`${upstream.origin}/x`, { method: 'POST', body: '{}', signal: AbortSignal.timeout(300) });
    await expect(waiting).rejects.toMatchObject({ name: 'TimeoutError' });
    await Promise.all(busy);
    expect(upstream.accepted()).toBe(2);
  });

  it('UT-4: after the upstream was unreachable, requests succeed again without a restart (FR-007)', async () => {
    const upstream = await fakeUpstream(10);
    const port = upstream.port;
    const connections = connectionsFor(upstream.origin);
    const fetchChat = connections.fetchFor('chat-model');
    await (await fetchChat(`${upstream.origin}/x`)).text();
    await upstream.close();
    await expect(fetchChat(`${upstream.origin}/x`)).rejects.toBeInstanceOf(Error);
    const again = await fakeUpstream(10, port);
    cleanups.push(() => again.close());
    const response = await fetchChat(`${again.origin}/x`);
    expect(response.status).toBe(200);
    await response.text();
    expect(countOf(connections, 'chat-model')).toBe(1);
  });

  it('refuses a URL of another origin (each pool serves one upstream)', async () => {
    const fetchChat = connectionsFor('http://127.0.0.1:9').fetchFor('chat-model');
    await expect(fetchChat('http://127.0.0.2:9/x')).rejects.toBeInstanceOf(TypeError);
  });

  it('UT-5: the keep-alive agent options cap the connections; the count is sockets plus free sockets (FR-002)', async () => {
    const upstream = await fakeUpstream(200);
    cleanups.push(() => upstream.close());
    const agent = new http.Agent(keepAliveAgentOptions(8));
    cleanups.push(async () => agent.destroy());
    let reportedPeak = 0;
    const sampler = setInterval(() => {
      reportedPeak = Math.max(reportedPeak, agentConnectionCount(agent));
    }, 10);
    await Promise.all(
      Array.from(
        { length: 60 },
        () =>
          new Promise<void>((resolve, reject) => {
            http
              .get(`${upstream.origin}/x`, { agent }, (res) => {
                res.resume();
                res.on('end', resolve);
              })
              .on('error', reject);
          }),
      ),
    );
    clearInterval(sampler);
    expect(upstream.peak()).toBeLessThanOrEqual(8);
    expect(reportedPeak).toBeLessThanOrEqual(8);
    expect(reportedPeak).toBeGreaterThan(0);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(agentConnectionCount(agent)).toBe(upstream.open());
    expect(keepAliveAgentOptions(128)).toMatchObject({
      keepAlive: true,
      maxSockets: 128,
      maxTotalSockets: 128,
      maxFreeSockets: 128,
      scheduling: 'lifo',
    });
  });

  it('UT-6: counts() lists identity only when a dependency uses the platform identity (A-5)', () => {
    const without = connectionsFor('http://127.0.0.1:9', { identityInUse: false });
    expect(without.counts().map((c) => c.upstream)).toEqual(['speech-sts', 'chat-model', 'glossary-store']);
    const withIdentity = connectionsFor('http://127.0.0.1:9', { identityInUse: true });
    expect(withIdentity.counts()).toEqual([
      { upstream: 'speech-sts', connections: 0 },
      { upstream: 'chat-model', connections: 0 },
      { upstream: 'glossary-store', connections: 0 },
      { upstream: 'identity', connections: 0 },
    ]);
    expect(withIdentity.agentFor('identity').maxSockets).toBe(128);
    expect(withIdentity.agentFor('glossary-store').maxSockets).toBe(128);
  });
});
