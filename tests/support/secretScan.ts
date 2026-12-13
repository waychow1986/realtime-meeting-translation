import { knownSecretValues } from './env.js';

export interface SecretHit {
  /** Name of the matched rule or environment variable — never the secret value. */
  rule: string;
  location: string;
}

const PATTERNS: { rule: string; pattern: RegExp }[] = [
  { rule: 'connection-string-account-key', pattern: /AccountKey=[A-Za-z0-9+/=]{20,}/ },
  { rule: 'connection-string-shared-access-key', pattern: /SharedAccessKey=[A-Za-z0-9+/=]{20,}/ },
  { rule: 'subscription-key-assignment', pattern: /Ocp-Apim-Subscription-Key["']?\s*[:=]\s*["']?[A-Za-z0-9]{32,}/i },
  { rule: 'api-key-assignment', pattern: /["']api-key["']\s*[:=]\s*["'][A-Za-z0-9]{32,}/i },
];

const JWT = /eyJ[A-Za-z0-9_-]+\.(eyJ[A-Za-z0-9_-]+)\.[A-Za-z0-9_-]*/g;
const ENTRA_ISSUER = /^https:\/\/(sts\.windows\.net|login\.microsoftonline\.com)\//;

/**
 * True when the text contains a JWT issued by Microsoft Entra (016 TD-1608). In remote mode the service's Entra token
 * is obtained by the service identity, so tests cannot know its value and recognise it by issuer instead. The STS
 * speech token handed to the browser has another issuer and does not match.
 */
export function containsEntraAccessToken(text: string): boolean {
  for (const match of text.matchAll(JWT)) {
    try {
      const payload = JSON.parse(Buffer.from(match[1]!, 'base64url').toString('utf8')) as { iss?: unknown };
      if (typeof payload.iss === 'string' && ENTRA_ISSUER.test(payload.iss)) return true;
    } catch {
      // not a JSON payload: not a token
    }
  }
  return false;
}

/**
 * Scans text for the injected dependency credentials (raw / base64 / url-encoded), credential patterns and Entra
 * access tokens. Hits record the rule name and location only, never the secret.
 */
export class SecretScanner {
  private readonly needles: { rule: string; value: string }[];
  readonly hits: SecretHit[] = [];
  scannedItems = 0;

  constructor() {
    this.needles = knownSecretValues().flatMap(({ name, value }) => [
      { rule: name, value },
      { rule: `${name}(base64)`, value: Buffer.from(value).toString('base64') },
      ...(encodeURIComponent(value) !== value ? [{ rule: `${name}(urlencoded)`, value: encodeURIComponent(value) }] : []),
    ]);
  }

  scan(location: string, content: string | Buffer | undefined | null): void {
    if (content === undefined || content === null) return;
    const text = typeof content === 'string' ? content : content.toString('latin1');
    this.scannedItems += 1;
    for (const needle of this.needles) {
      if (text.includes(needle.value)) this.hits.push({ rule: needle.rule, location });
    }
    for (const { rule, pattern } of PATTERNS) {
      if (pattern.test(text)) this.hits.push({ rule, location });
    }
    if (containsEntraAccessToken(text)) this.hits.push({ rule: 'entra-access-token', location });
  }
}
