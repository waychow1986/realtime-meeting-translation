import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleUnhandledRejection } from './clientAbort.js';
import { ConfigError, loadConfig, type AppConfig } from './config.js';
import { buildApp } from './http/app.js';
import { createLogger } from './logger.js';
import { createServices } from './services.js';
import { startConnectionReport } from './upstream/connectionReport.js';

const SHUTDOWN_GRACE_MS = 10_000;

function resolveWebRoot(): string {
  if (process.env.WEB_ROOT) return path.resolve(process.env.WEB_ROOT);
  // dist/server/main.js -> dist/web
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../web');
}

async function main(): Promise<void> {
  let config: AppConfig;
  try {
    config = loadConfig(process.env);
  } catch (err) {
    const logger = createLogger({ level: 'info' });
    logger.fatal('config_invalid', 'configuration invalid', {
      configKeys: err instanceof ConfigError ? err.problems.join(',') : undefined,
      errorClass: err instanceof Error ? err.name : undefined,
    });
    process.exit(1);
  }

  const logger = createLogger({ level: config.logLevel });

  const fatal = (kind: string) => (err: unknown) => {
    logger.fatal('unhandled_error', kind, { errorClass: err instanceof Error ? err.name : 'UnknownError' });
    logger.flush();
    process.exit(1);
  };
  process.on('uncaughtException', fatal('uncaught exception'));
  process.on('unhandledRejection', handleUnhandledRejection(logger, (code) => process.exit(code)));

  const services = createServices(config);
  const app = await buildApp({
    config,
    logger,
    webRoot: resolveWebRoot(),
    tokenService: services.tokenService,
    translator: services.translator,
    glossary: services.glossary,
  });

  await app.listen({ host: '0.0.0.0', port: config.port });
  logger.info('server_started', 'server started', { authMode: config.chat.auth.mode });
  // One line per external service every minute with its open connection count (014 FR-020).
  const stopConnectionReport = startConnectionReport(logger, services.connections);

  let stopping = false;
  const shutdown = () => {
    if (stopping) return;
    stopping = true;
    logger.info('server_stopping', 'server stopping');
    stopConnectionReport();
    const force = setTimeout(() => {
      logger.flush();
      process.exit(0);
    }, SHUTDOWN_GRACE_MS);
    force.unref();
    app
      .close()
      .catch(() => undefined)
      .then(() => services.connections.close())
      .catch(() => undefined)
      .finally(() => {
        clearTimeout(force);
        logger.flush();
        process.exit(0);
      });
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((err: unknown) => {
  createLogger({ level: 'info' }).fatal('unhandled_error', 'startup failed', {
    errorClass: err instanceof Error ? err.name : 'UnknownError',
  });
  process.exit(1);
});
