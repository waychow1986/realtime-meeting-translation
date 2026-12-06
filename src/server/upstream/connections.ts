import https from 'node:https';
import type http from 'node:http';
import { Pool, fetch as undiciFetch } from 'undici';
import type { FetchLike } from '../translation/translator.js';

/**
 * Process-wide connections to the external services (014 TD-1401~TD-1404). Every service has one connection pool
 * shared by all meetings; a pool never opens more than MAX_CONNECTIONS_PER_UPSTREAM connections, keeps idle ones for
 * reuse, and lets requests beyond the cap wait inside the pool, bounded by each request's own deadline (FR-005).
 */
export type UpstreamName = 'speech-sts' | 'chat-model' | 'glossary-store' | 'identity';

/** Per service instance and per external service (FR-002, TD-1403). */
export const MAX_CONNECTIONS_PER_UPSTREAM = 128;
const IDLE_KEEP_ALIVE_MS = 60_000;
const MAX_KEEP_ALIVE_MS = 600_000;

export interface UpstreamConnectionsOptions {
  /** config.speech.stsBaseUrl */
  speechStsOrigin: string;
  /** config.chat.baseUrl */
  chatModelOrigin: string;
  /** True when any of the three dependencies authenticates with the platform identity (A-5). */
  identityInUse: boolean;
  /** Unit tests only: replaces the cap; defaults to MAX_CONNECTIONS_PER_UPSTREAM. */
  maxConnections?: number;
}

export interface UpstreamConnections {
  /** fetch bound to that service's pool; only URLs of that origin are accepted. */
  fetchFor(name: 'speech-sts' | 'chat-model'): FetchLike;
  /** The keep-alive agent of that service. */
  agentFor(name: 'glossary-store' | 'identity'): https.Agent;
  /** Connections currently open (in use plus idle); identity is listed only when identityInUse. */
  counts(): Array<{ upstream: UpstreamName; connections: number }>;
  /** Closes every pool and destroys every agent (shutdown and test cleanup). */
  close(): Promise<void>;
}

/** Options of the keep-alive agents (TD-1402): capped, idle sockets kept, the most recently used reused first. */
export function keepAliveAgentOptions(maxConnections: number): https.AgentOptions {
  return {
    keepAlive: true,
    maxSockets: maxConnections,
    maxTotalSockets: maxConnections,
    maxFreeSockets: maxConnections,
    scheduling: 'lifo',
  };
}

/** Sockets of a Node agent, busy and free together. */
export function agentConnectionCount(agent: http.Agent): number {
  let total = 0;
  for (const group of [agent.sockets, agent.freeSockets]) {
    for (const list of Object.values(group)) total += list?.length ?? 0;
  }
  return total;
}

function pooledFetch(origin: string, pool: Pool): FetchLike {
  return async (input, init) => {
    const url = new URL(input);
    if (url.origin !== origin) throw new TypeError('request URL does not belong to this upstream');
    const response = await undiciFetch(url, { ...(init as object), dispatcher: pool } as Parameters<typeof undiciFetch>[1]);
    return response as unknown as Response;
  };
}

export function createUpstreamConnections(options: UpstreamConnectionsOptions): UpstreamConnections {
  const max = options.maxConnections ?? MAX_CONNECTIONS_PER_UPSTREAM;
  const poolFor = (base: string) => {
    const origin = new URL(base).origin;
    return {
      origin,
      pool: new Pool(origin, { connections: max, keepAliveTimeout: IDLE_KEEP_ALIVE_MS, keepAliveMaxTimeout: MAX_KEEP_ALIVE_MS }),
    };
  };
  const pools = {
    'speech-sts': poolFor(options.speechStsOrigin),
    'chat-model': poolFor(options.chatModelOrigin),
  };
  const fetches = {
    'speech-sts': pooledFetch(pools['speech-sts'].origin, pools['speech-sts'].pool),
    'chat-model': pooledFetch(pools['chat-model'].origin, pools['chat-model'].pool),
  };
  const agents = {
    'glossary-store': new https.Agent(keepAliveAgentOptions(max)),
    identity: new https.Agent(keepAliveAgentOptions(max)),
  };

  return {
    fetchFor: (name) => fetches[name],
    agentFor: (name) => agents[name],
    counts: () => {
      const list: Array<{ upstream: UpstreamName; connections: number }> = [
        { upstream: 'speech-sts', connections: pools['speech-sts'].pool.stats.connected },
        { upstream: 'chat-model', connections: pools['chat-model'].pool.stats.connected },
        { upstream: 'glossary-store', connections: agentConnectionCount(agents['glossary-store']) },
      ];
      if (options.identityInUse) list.push({ upstream: 'identity', connections: agentConnectionCount(agents.identity) });
      return list;
    },
    close: async () => {
      agents['glossary-store'].destroy();
      agents.identity.destroy();
      await Promise.all(Object.values(pools).map(({ pool }) => pool.destroy().catch(() => undefined)));
    },
  };
}
