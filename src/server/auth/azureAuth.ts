import type { Agent } from 'node:https';
import type { AuthConfig } from '../config.js';

export const COGNITIVE_SERVICES_SCOPE = 'https://cognitiveservices.azure.com/.default';

/** Supplies authentication headers for an upstream request; secrets never leave this module's output headers. */
export interface AuthProvider {
  readonly mode: AuthConfig['mode'];
  headers(): Promise<Record<string, string>>;
}

export function staticHeaderAuth(headerName: string, value: string): AuthProvider {
  return {
    mode: 'credential',
    headers: async () => ({ [headerName]: value }),
  };
}

interface TokenCredentialLike {
  getToken(scope: string): Promise<{ token: string } | null>;
}

let sharedCredential: Promise<TokenCredentialLike> | undefined;
let identityAgent: Agent | undefined;

/**
 * The connection agent the shared credential uses to reach the identity service (014 TD-1402). Must be called before
 * the first sharedDefaultCredential(); without it the credential keeps its own default connections (unit tests).
 */
export function configureIdentityAgent(agent: Agent): void {
  identityAgent = agent;
}

/** The single DefaultAzureCredential of the process, also used by the glossary store's Blob client (TD-1002). */
export async function sharedDefaultCredential(): Promise<TokenCredentialLike> {
  sharedCredential ??= import('@azure/identity').then(
    ({ DefaultAzureCredential }) => new DefaultAzureCredential(identityAgent ? { agent: identityAgent } : undefined),
  );
  return sharedCredential;
}

export function identityAuth(credential?: TokenCredentialLike): AuthProvider {
  return {
    mode: 'platform-identity',
    headers: async () => {
      const cred = credential ?? (await sharedDefaultCredential());
      const token = await cred.getToken(COGNITIVE_SERVICES_SCOPE);
      if (!token) throw new Error('managed identity token unavailable');
      return { Authorization: `Bearer ${token.token}` };
    },
  };
}

export function speechAuth(config: AuthConfig): AuthProvider {
  return config.mode === 'credential' ? staticHeaderAuth('Ocp-Apim-Subscription-Key', config.key) : identityAuth();
}

export function chatAuth(config: AuthConfig): AuthProvider {
  return config.mode === 'credential' ? staticHeaderAuth('api-key', config.key) : identityAuth();
}
