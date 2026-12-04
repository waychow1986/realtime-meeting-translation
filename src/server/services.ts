import { chatAuth, configureIdentityAgent, speechAuth } from './auth/azureAuth.js';
import type { AppConfig } from './config.js';
import { createGlossaryService, type GlossaryService } from './glossary/service.js';
import { createBlobGlossaryStore } from './glossary/store.js';
import { createSpeechTokenService, type SpeechTokenService } from './speech/tokenService.js';
import { createTranslator, type Translator } from './translation/translator.js';
import { createUpstreamConnections, type UpstreamConnections } from './upstream/connections.js';

export interface Services {
  tokenService: SpeechTokenService;
  translator: Translator;
  glossary: GlossaryService;
  connections: UpstreamConnections;
}

/**
 * The production wiring of the services (014 TD-1415), shared by main.ts and the integration tests: every external
 * service is reached through the process-wide capped connections.
 */
export function createServices(config: AppConfig, options: { glossaryBlobName?: string } = {}): Services {
  const identityInUse = [config.speech.auth, config.chat.auth, config.glossary.auth].some((a) => a.mode === 'platform-identity');
  const connections = createUpstreamConnections({
    speechStsOrigin: config.speech.stsBaseUrl,
    chatModelOrigin: config.chat.baseUrl,
    identityInUse,
  });
  configureIdentityAgent(connections.agentFor('identity'));
  return {
    connections,
    tokenService: createSpeechTokenService({
      stsBaseUrl: config.speech.stsBaseUrl,
      auth: speechAuth(config.speech.auth),
      fetch: connections.fetchFor('speech-sts'),
    }),
    translator: createTranslator({
      baseUrl: config.chat.baseUrl,
      deployment: config.chat.deployment,
      auth: chatAuth(config.chat.auth),
      fetch: connections.fetchFor('chat-model'),
    }),
    glossary: createGlossaryService({
      store: createBlobGlossaryStore({
        ...config.glossary,
        ...(options.glossaryBlobName ? { blobName: options.glossaryBlobName } : {}),
        agent: connections.agentFor('glossary-store'),
      }),
    }),
  };
}
