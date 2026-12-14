import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SecretScanner } from '../support/secretScan.js';

// 016 SCN-1..SCN-3: the leak scanner recognises Entra access tokens by issuer and works without any *_KEY variable.

function jwt(payload: Record<string, unknown>): string {
  const part = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${part({ alg: 'RS256', typ: 'JWT', kid: 'unit' })}.${part(payload)}.c2lnbmF0dXJlLXVuaXQtdGVzdA`;
}

const TENANT = '00000000-0000-0000-0000-000000000000';
let savedKeys: Record<string, string | undefined> = {};

beforeEach(() => {
  savedKeys = {};
  for (const name of Object.keys(process.env).filter((n) => /^AIDH_DEP_.*_KEY$/.test(n))) {
    savedKeys[name] = process.env[name];
    delete process.env[name];
  }
});

afterEach(() => {
  for (const [name, value] of Object.entries(savedKeys)) process.env[name] = value;
});

describe('SecretScanner (016)', () => {
  it('SCN-3 can be constructed when the environment has no *_KEY value (AC-3)', () => {
    expect(() => new SecretScanner()).not.toThrow();
  });

  it.each([`https://sts.windows.net/${TENANT}/`, `https://login.microsoftonline.com/${TENANT}/v2.0`])(
    'SCN-1 flags an Entra access token issued by %s without recording the token (AC-4)',
    (iss) => {
      const token = jwt({ iss, aud: 'https://cognitiveservices.azure.com', idtyp: 'app' });
      const scanner = new SecretScanner();
      scanner.scan('log', `{"msg":"x","headers":{"Authorization":"Bearer ${token}"}}`);
      expect(scanner.hits).toEqual([{ rule: 'entra-access-token', location: 'log' }]);
      expect(JSON.stringify(scanner.hits)).not.toContain(token);
    },
  );

  it('SCN-2 ignores tokens from other issuers (the STS speech token) and plain text (AC-4)', () => {
    const scanner = new SecretScanner();
    scanner.scan('response', `{"token":"${jwt({ iss: 'urn:ms.cognitiveservices', region: 'eastus2' })}"}`);
    scanner.scan('page', 'Bearer eyJnot-a-jwt and eyJhbGciOiJIUzI1NiJ9.notbase64!.x');
    scanner.scan('text', '大家早上好');
    expect(scanner.hits).toEqual([]);
  });
});
