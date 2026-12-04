import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { loadConfig, type AppConfig } from '../../src/server/config.js';
import { buildApp } from '../../src/server/http/app.js';
import { createLogger } from '../../src/server/logger.js';
import type { GlossaryService } from '../../src/server/glossary/service.js';
import { createServices } from '../../src/server/services.js';
import type { Translator } from '../../src/server/translation/translator.js';
import type { UpstreamConnections } from '../../src/server/upstream/connections.js';
import { MemoryLogSink } from './memoryLogSink.js';

export interface RealApp {
  app: FastifyInstance;
  config: AppConfig;
  sink: MemoryLogSink;
  sameOriginHeaders: Record<string, string>;
  glossary: GlossaryService;
  /** The production connections to the external services (014 TD-1415); closed with the app. */
  connections: UpstreamConnections;
}

export interface RealAppOptions {
  /** Wraps the real translator, e.g. to observe when translation starts or to inject a failure (AC-9). */
  wrapTranslator?: (real: Translator) => Translator;
  /** Blob name of the glossary document; integration tests use their own (`it-<uuid>.json`) and never touch `glossary.json`. */
  glossaryBlobName?: string;
}

/** Builds the real application wired to the injected dev dependency instances (no mocks). */
export async function buildRealApp(envOverrides: Record<string, string> = {}, options: RealAppOptions = {}): Promise<RealApp> {
  const config = loadConfig({ ...process.env, ...envOverrides });
  const sink = new MemoryLogSink();
  const logger = createLogger({ level: 'info', destination: sink });
  const webRoot = await mkdtemp(path.join(os.tmpdir(), 'rtmt-web-'));
  await writeFile(path.join(webRoot, 'index.html'), '<!doctype html><title>t</title>');
  const services = createServices(config, { glossaryBlobName: options.glossaryBlobName ?? `it-realapp-${process.pid}.json` });
  const { translator, glossary, connections } = services;
  const app = await buildApp({
    config,
    logger,
    webRoot,
    tokenService: services.tokenService,
    translator: options.wrapTranslator ? options.wrapTranslator(translator) : translator,
    glossary,
  });
  app.addHook('onClose', async () => {
    await connections.close();
  });
  await app.ready();
  return {
    app,
    config,
    sink,
    sameOriginHeaders: { origin: 'http://app.test', host: 'app.test', 'sec-fetch-site': 'same-origin' },
    glossary,
    connections,
  };
}
