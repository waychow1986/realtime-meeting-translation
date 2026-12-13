import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { request as httpsRequest } from 'node:https';
import { createServer } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WorkloadIdentityCredential } from '@azure/identity';
import { afterEach, describe, expect, it } from 'vitest';
import { COGNITIVE_SERVICES_SCOPE, identityAuth, sharedDefaultCredential, type AuthProvider } from '../../src/server/auth/azureAuth.js';
import { requireEnv } from '../support/env.js';
import { buildRealApp, type RealApp } from '../support/realApp.js';
import { SecretScanner } from '../support/secretScan.js';

// 016 §7.2: the services reach speech and chat-model with the managed identity only (real dev instances, real identity).

let real: RealApp | undefined;

afterEach(async () => {
  await real?.app.close();
  real = undefined;
});

/** Status of a WebSocket opening handshake (101 = accepted); the connection is closed right away. */
function wsHandshake(endpoint: string, token: string, query = ''): Promise<number> {
  const url = new URL(`${endpoint}${query}`.replace(/^wss:/, 'https:'));
  return new Promise((resolve, reject) => {
    const req = httpsRequest(url, {
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Version': '13',
        'Sec-WebSocket-Key': randomBytes(16).toString('base64'),
        Authorization: `Bearer ${token}`,
      },
      timeout: 15_000,
    });
    req.on('upgrade', (res, socket) => {
      socket.destroy();
      resolve(res.statusCode ?? 0);
    });
    req.on('response', (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on('timeout', () => req.destroy(new Error('handshake timeout')));
    req.on('error', reject);
    req.end();
  });
}

function jwtPayload(token: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')) as Record<string, unknown>;
}

const ENTRA_ISSUER = /^https:\/\/(sts\.windows\.net|login\.microsoftonline\.com)\//;

async function entraToken(): Promise<string> {
  const token = await (await sharedDefaultCredential()).getToken(COGNITIVE_SERVICES_SCOPE);
  if (!token) throw new Error('managed identity token unavailable');
  return token.token;
}

async function issueSpeechToken(app: RealApp) {
  return app.app.inject({ method: 'POST', url: '/api/speech-token', headers: app.sameOriginHeaders });
}

describe('managed identity access to speech (016 MI-1, MI-2)', () => {
  it('MI-1 same-origin /api/speech-token returns the five fields and an STS token the recognizer accepts (AC-2, AC-4)', async () => {
    real = await buildRealApp();
    const response = await issueSpeechToken(real);
    expect(response.statusCode).toBe(200);
    const body = response.json<Record<string, unknown>>();
    expect(Object.keys(body).sort()).toEqual(
      ['candidateLanguages', 'refreshAfterSeconds', 'segmentationSilenceMs', 'sttEndpoint', 'token'].sort(),
    );
    expect(await wsHandshake(String(body.sttEndpoint), String(body.token))).toBe(101);
    const entra = await entraToken();
    expect(response.payload).not.toContain(entra);
    expect(real.sink.raw()).not.toContain(entra);
    const scanner = new SecretScanner();
    scanner.scan('speech-token response', response.payload);
    scanner.scan('server log', real.sink.raw());
    expect(scanner.hits).toEqual([]);
  });

  it('MI-2 the STS token is not issued by Entra (AC-4, H-2)', async () => {
    real = await buildRealApp();
    const response = await issueSpeechToken(real);
    expect(response.statusCode).toBe(200);
    const sts = String(response.json<Record<string, unknown>>().token);
    expect(String(jwtPayload(sts).iss ?? '')).not.toMatch(ENTRA_ISSUER);
    const entra = await entraToken();
    expect(String(jwtPayload(entra).iss ?? '')).toMatch(ENTRA_ISSUER);
    // Calibrates the scanner's entra-access-token rule with real tokens.
    const scanner = new SecretScanner();
    scanner.scan('sts', `Bearer ${sts}`);
    expect(scanner.hits).toEqual([]);
    scanner.scan('entra', `Bearer ${entra}`);
    expect(scanner.hits).toEqual([{ rule: 'entra-access-token', location: 'entra' }]);
  });
});

/** A real credential that cannot obtain a token: the federated token file does not exist (MI-3). */
function unavailableIdentity(): AuthProvider {
  return identityAuth(
    new WorkloadIdentityCredential({
      tenantId: requireEnv('AZURE_TENANT_ID'),
      clientId: requireEnv('AZURE_CLIENT_ID'),
      tokenFilePath: '/nonexistent/aidh-016-token',
    }),
  );
}

/** The real managed identity, but its token is for another audience, so the service genuinely rejects it (MI-4). */
function rejectedIdentity(): AuthProvider {
  return identityAuth({
    getToken: async () => (await sharedDefaultCredential()).getToken('https://storage.azure.com/.default'),
  });
}

function scanAll(...items: Array<[string, string]>): SecretScanner {
  const scanner = new SecretScanner();
  for (const [location, text] of items) scanner.scan(location, text);
  return scanner;
}

describe('managed identity failures against the real services (016 MI-3..MI-5, AC-6)', () => {
  it('MI-3 /api/speech-token returns 502 upstream_unavailable when the identity cannot obtain a token', async () => {
    real = await buildRealApp({}, { speechAuth: unavailableIdentity() });
    const started = Date.now();
    const response = await issueSpeechToken(real);
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(response.statusCode).toBe(502);
    expect(response.json()).toEqual({ error: 'upstream_unavailable' });
    const failure = real.sink.records().find((r) => r.event === 'speech_token_failed');
    expect(failure).toMatchObject({ level: 'error', upstream: 'speech-sts', errorCode: 'upstream_unavailable', authMode: 'platform-identity' });
    expect(failure).not.toHaveProperty('upstreamStatus');
    expect(scanAll(['response', response.payload], ['server log', real.sink.raw()]).hits).toEqual([]);
  });

  it('MI-4 /api/speech-token returns 502 upstream_unavailable when speech rejects the identity', async () => {
    real = await buildRealApp({}, { speechAuth: rejectedIdentity() });
    const response = await issueSpeechToken(real);
    expect(response.statusCode).toBe(502);
    expect(response.json()).toEqual({ error: 'upstream_unavailable' });
    const failure = real.sink.records().find((r) => r.event === 'speech_token_failed');
    expect(failure).toMatchObject({ upstream: 'speech-sts', errorCode: 'upstream_unavailable', authMode: 'platform-identity' });
    expect([401, 403]).toContain(failure?.upstreamStatus);
    expect(scanAll(['response', response.payload], ['server log', real.sink.raw()]).hits).toEqual([]);
  });

  it.each([
    ['cannot obtain a token', unavailableIdentity, undefined],
    ['is rejected by the model', rejectedIdentity, [401, 403]],
  ] as const)('MI-5 a final translation fails the existing way when the identity %s', async (_label, auth, statuses) => {
    real = await buildRealApp({}, { chatAuth: auth() });
    const response = await real.app.inject({
      method: 'POST',
      url: '/api/translations',
      headers: { ...real.sameOriginHeaders, 'content-type': 'application/json' },
      payload: { kind: 'final', text: 'Good morning, everyone.', sourceLanguage: 'en-US', inputSource: 'microphone' },
    });
    expect(response.statusCode).toBe(200);
    const lines = response.payload
      .split('\n')
      .filter((l) => l.length > 0)
      .map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(lines).toEqual([{ type: 'error', code: 'upstream_unavailable' }]);
    const failure = real.sink.records().find((r) => r.event === 'upstream_error');
    expect(failure).toMatchObject({ upstream: 'chat-model', errorCode: 'upstream_unavailable', authMode: 'platform-identity' });
    if (statuses) expect(statuses).toContain(failure?.upstreamStatus);
    else expect(failure).not.toHaveProperty('upstreamStatus');
    expect(scanAll(['response', response.payload], ['server log', real.sink.raw()]).hits).toEqual([]);
  });
});

const MAIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../dist/server/main.js');

interface ServerRun {
  exitCode: Promise<number | null>;
  output: () => string;
  stop: () => void;
}

function startServer(env: NodeJS.ProcessEnv): ServerRun {
  const child = spawn(process.execPath, [MAIN], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString('utf8')));
  child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString('utf8')));
  const exitCode = new Promise<number | null>((resolve) => child.on('exit', (code) => resolve(code)));
  return { exitCode, output: () => output, stop: () => child.kill('SIGTERM') };
}

function lines(output: string): Array<Record<string, unknown>> {
  return output
    .split('\n')
    .filter((l) => l.trim().startsWith('{'))
    .map((l) => JSON.parse(l) as Record<string, unknown>);
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => (typeof address === 'object' && address ? resolve(address.port) : reject(new Error('no port'))));
    });
  });
}

/** The injected dev environment without any speech / chat-model key (AC-1). */
function keylessEnv(overrides: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, ...overrides };
  delete env.AIDH_DEP_SPEECH_KEY;
  delete env.AIDH_DEP_CHAT_MODEL_KEY;
  return env;
}

describe('the built service process (016 MI-6, MI-7)', () => {
  const KEY_SENTINEL = `mi6-key-sentinel-${randomBytes(6).toString('hex')}`;

  it.each([
    ['AIDH_DEP_SPEECH_AUTH_MODE', 'AIDH_DEP_SPEECH_KEY'],
    ['AIDH_DEP_CHAT_MODEL_AUTH_MODE', 'AIDH_DEP_CHAT_MODEL_KEY'],
  ])('MI-6 %s=credential stops the service with config_invalid and exit code 1 (AC-8)', async (modeName, keyName) => {
    const run = startServer(keylessEnv({ [modeName]: 'credential', [keyName]: KEY_SENTINEL, PORT: String(await freePort()) }));
    expect(await run.exitCode).toBe(1);
    const invalid = lines(run.output()).filter((r) => r.event === 'config_invalid');
    expect(invalid).toHaveLength(1);
    expect(invalid[0]?.configKeys).toBe(modeName);
    expect(run.output()).not.toContain(KEY_SENTINEL);
  });

  it('MI-7 starts without keys and /healthz returns 200 {"status":"ok"} (AC-1)', async () => {
    const port = await freePort();
    const run = startServer(keylessEnv({ PORT: String(port) }));
    try {
      let health: Response | undefined;
      for (let i = 0; i < 100 && !health; i += 1) {
        health = await fetch(`http://127.0.0.1:${port}/healthz`).catch(() => undefined);
        if (!health) await new Promise((r) => setTimeout(r, 200));
      }
      expect(health?.status).toBe(200);
      expect(await health?.json()).toEqual({ status: 'ok' });
      const records = lines(run.output());
      expect(records.some((r) => r.event === 'config_invalid')).toBe(false);
      expect(records.find((r) => r.event === 'server_started')).toMatchObject({ authMode: 'platform-identity' });
    } finally {
      run.stop();
      await run.exitCode;
    }
    expect(scanAll(['service output', run.output()]).hits).toEqual([]);
  });
});
