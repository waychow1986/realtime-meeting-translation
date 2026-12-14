import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

// 016 PRB-1..PRB-4: the dependency probes authenticate only with the managed identity. A fake `curl` first on PATH
// records its arguments (and the header files passed with -H @file) and answers like the real services; no network.

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const KEY_SENTINEL = 'probe-key-sentinel-5d1e8b2a';
const FAKE_ENTRA = 'fake-entra-token-9c4f';
const FAKE_STS = 'fake-sts-token-2b7a';

const FAKE_CURL = String.raw`#!/usr/bin/env bash
# Fake curl for the probe tests. FAKE_CURL_MODE=ok answers like healthy services; fail gives no identity token.
log="$FAKE_CURL_LOG"
out=""; fmt=""; url=""
args=("$@")
for ((i = 0; i < ${'$'}{#args[@]}; i++)); do
  a="${'$'}{args[$i]}"
  printf '%s\n' "$a" >> "$log"
  case "$a" in
    -o) out="${'$'}{args[$((i + 1))]}" ;;
    -w) fmt="${'$'}{args[$((i + 1))]}" ;;
    @*) [ -r "${'$'}{a#@}" ] && cat "${'$'}{a#@}" >> "$log" ;;
    http://*|https://*) url="$a" ;;
  esac
done
emit() { # $1 = status, $2 = body
  if [ -n "$out" ] && [ "$out" != /dev/null ]; then printf '%s' "$2" > "$out"; elif [ -z "$out" ]; then printf '%s' "$2"; fi
  if [ -n "$fmt" ]; then printf '%s' "$1"; fi
}
case "$url" in
  */oauth2/v2.0/token|http://169.254.169.254/*)
    if [ "$FAKE_CURL_MODE" = ok ]; then emit 200 '{"access_token":"${FAKE_ENTRA}"}'; else exit 7; fi ;;
  */sts/v1.0/issueToken)
    if [ "$FAKE_CURL_MODE" = ok ]; then emit 200 '${FAKE_STS}'; else emit 401 ''; fi ;;
  */speech/*) emit 101 '' ;;
  */openai/v1/chat/completions)
    emit 200 '{"model":"gpt-5.1-2025-11-13","choices":[{"message":{"content":"大家早上好"}}],"usage":{"completion_tokens_details":{"reasoning_tokens":0}}}' ;;
  */openai/v1/models) emit 401 '' ;;
  *) exit 6 ;;
esac
exit 0
`;

interface ProbeRun {
  status: number | null;
  result: { reachable: boolean; authenticated: boolean; results: Array<{ name: string; status: string; evidence: string }> };
  resultText: string;
  curlLog: string;
}

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function runProbe(probe: 'speech' | 'chat-model', mode: 'ok' | 'fail', vars: Record<string, string>): ProbeRun {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'probe-test-'));
  dirs.push(dir);
  const bin = path.join(dir, 'bin');
  spawnSync('mkdir', [bin]);
  writeFileSync(path.join(bin, 'curl'), FAKE_CURL);
  chmodSync(path.join(bin, 'curl'), 0o755);
  const resultPath = path.join(dir, 'result.json');
  const curlLog = path.join(dir, 'curl.log');
  writeFileSync(curlLog, '');
  const run = spawnSync('bash', [path.join(ROOT, 'infra/probes', `${probe}.sh`)], {
    cwd: dir,
    env: {
      PATH: `${bin}:${process.env.PATH ?? ''}`,
      AIDH_PROBE_RESULT: resultPath,
      FAKE_CURL_LOG: curlLog,
      FAKE_CURL_MODE: mode,
      ...vars,
    },
    encoding: 'utf8',
    timeout: 60_000,
  });
  const resultText = existsSync(resultPath) ? readFileSync(resultPath, 'utf8') : '';
  return { status: run.status, result: JSON.parse(resultText) as ProbeRun['result'], resultText, curlLog: readFileSync(curlLog, 'utf8') };
}

const SPEECH_VARS = {
  AIDH_DEP_SPEECH_ENDPOINT: 'example-speech.cognitiveservices.azure.com:443',
  AIDH_DEP_SPEECH_STT_HOST: 'eastus2.stt.speech.microsoft.com:443',
};
const CHAT_VARS = { AIDH_DEP_CHAT_MODEL_ENDPOINT: 'example-llm.openai.azure.com:443', AIDH_DEP_CHAT_MODEL_DEPLOYMENT: 'gpt-5.1' };
const PROBES = [
  { probe: 'speech' as const, vars: SPEECH_VARS, prefix: 'AIDH_DEP_SPEECH', constraints: 2 },
  { probe: 'chat-model' as const, vars: CHAT_VARS, prefix: 'AIDH_DEP_CHAT_MODEL', constraints: 1 },
];
const UNSUPPORTED = 'auth mode not supported: only platform-identity is accepted';
const NO_TOKEN = 'auth mode platform-identity but no identity token could be obtained in the probe environment';

function expectNoKeyHeaders(log: string): void {
  expect(log).not.toContain('Ocp-Apim-Subscription-Key');
  expect(log).not.toMatch(/(^|\n)api-key/i);
  expect(log).not.toContain(KEY_SENTINEL);
}

describe.each(PROBES)('infra/probes/$probe.sh', ({ probe, vars, prefix, constraints }) => {
  it('PRB-1 credential mode is refused without any request and without echoing the key (016 FR-016, FR-017)', () => {
    const run = runProbe(probe, 'ok', { ...vars, [`${prefix}_AUTH_MODE`]: 'credential', [`${prefix}_KEY`]: KEY_SENTINEL });
    expect(run.status).toBe(0);
    expect(run.result.reachable).toBe(false);
    expect(run.result.authenticated).toBe(false);
    expect(run.result.results).toHaveLength(constraints);
    for (const r of run.result.results) expect(r).toMatchObject({ status: 'unsatisfied', evidence: UNSUPPORTED });
    expect(run.curlLog).toBe('');
    expect(run.resultText).not.toContain(KEY_SENTINEL);
  });

  it('PRB-2 with no auth mode set it uses the managed identity path and never a key header (016 FR-015, A-3)', () => {
    const run = runProbe(probe, 'fail', { ...vars, [`${prefix}_KEY`]: KEY_SENTINEL });
    expect(run.status).toBe(0);
    expect(run.result.authenticated).toBe(false);
    for (const r of run.result.results) expect(r).toMatchObject({ status: 'unsatisfied', evidence: NO_TOKEN });
    expect(run.curlLog).toContain('169.254.169.254');
    expectNoKeyHeaders(run.curlLog);
    expect(run.resultText).not.toContain(KEY_SENTINEL);
  });

  it.each([
    ['PRB-3 unset', undefined],
    ['PRB-4 platform-identity', 'platform-identity'],
  ])('%s auth mode: managed identity succeeds and every constraint is satisfied (016 AC-5, FR-015, FR-017)', (_label, mode) => {
    const run = runProbe(probe, 'ok', { ...vars, ...(mode ? { [`${prefix}_AUTH_MODE`]: mode } : {}), [`${prefix}_KEY`]: KEY_SENTINEL });
    expect(run.status).toBe(0);
    expect(run.result.reachable).toBe(true);
    expect(run.result.authenticated).toBe(true);
    expect(run.result.results).toHaveLength(constraints);
    for (const r of run.result.results) {
      expect(r.status).toBe('satisfied');
      if (probe === 'speech') expect(r.evidence.startsWith('STS issueToken returned HTTP 200')).toBe(true);
    }
    expect(run.curlLog).toContain(`Authorization: Bearer ${FAKE_ENTRA}`);
    expectNoKeyHeaders(run.curlLog);
    expect(run.resultText).not.toContain(FAKE_ENTRA);
    expect(run.resultText).not.toContain(FAKE_STS);
    expect(run.resultText).not.toContain(KEY_SENTINEL);
  });
});
