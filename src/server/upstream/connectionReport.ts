import type { AppLogger } from '../logger.js';
import type { UpstreamConnections } from './connections.js';

const REPORT_INTERVAL_MS = 60_000;

/**
 * Every `intervalMs` writes one info line `upstream_connections` per external service with its open connection
 * count (014 TD-1406, FR-020~FR-022). Fields are passed as { upstream, connections } in this order: the
 * `upstream-connections-over-cap` rule in docs/deployment.json relies on it. Returns the stop function.
 */
export function startConnectionReport(
  logger: AppLogger,
  connections: Pick<UpstreamConnections, 'counts'>,
  intervalMs = REPORT_INTERVAL_MS,
): () => void {
  const timer = setInterval(() => {
    for (const { upstream, connections: count } of connections.counts()) {
      logger.info('upstream_connections', 'upstream connections', { upstream, connections: count });
    }
  }, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
