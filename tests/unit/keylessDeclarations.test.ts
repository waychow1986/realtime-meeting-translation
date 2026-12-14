import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// 016 DEC-1..DEC-3: IaC, dependency declaration and probes carry no key path for speech and chat-model.

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel: string): string => readFileSync(path.join(ROOT, rel), 'utf8');

interface Dependency {
  name: string;
  access: { fields: Array<{ name: string }> };
  cloud: { connection: Record<string, string>; identityAccess: Array<{ role: string; resource: string }> };
}

const dependencies = (JSON.parse(read('docs/dependencies.json')) as { dependencies: Dependency[] }).dependencies;
const dependency = (name: string): Dependency => {
  const found = dependencies.find((d) => d.name === name);
  if (!found) throw new Error(`dependency ${name} not declared`);
  return found;
};

describe('keyless declarations (016)', () => {
  it.each(['infra/speech/main.tf', 'infra/chat-model/main.tf'])('DEC-1 %s disables key authentication and outputs no key (AC-5, FR-018)', (file) => {
    const tf = read(file);
    expect(tf).toMatch(/^\s*local_auth_enabled\s*=\s*false\s*$/m);
    expect(tf).not.toMatch(/local_auth_enabled\s*=\s*true/);
    expect(tf).not.toContain('primary_access_key');
    expect(tf).not.toMatch(/output\s+"key"/);
  });

  it.each([
    ['speech', 'Cognitive Services User'],
    ['chat-model', 'Cognitive Services OpenAI User'],
  ])('DEC-2 %s maps no KEY and is granted %s on its own resource (AC-5, FR-019, TD-1614)', (name, role) => {
    const dep = dependency(name);
    expect(dep.access.fields.map((f) => f.name)).not.toContain('KEY');
    expect(Object.keys(dep.cloud.connection)).not.toContain('KEY');
    expect(dep.cloud.identityAccess).toEqual([{ role, resource: 'resourceId' }]);
  });

  it('DEC-2 speech no longer declares TTS_HOST and its IaC has no ttsHost output (TD-1613)', () => {
    const speech = dependency('speech');
    expect(speech.access.fields.map((f) => f.name)).not.toContain('TTS_HOST');
    expect(Object.keys(speech.cloud.connection)).not.toContain('TTS_HOST');
    expect(read('infra/speech/main.tf')).not.toMatch(/output\s+"ttsHost"/);
  });

  it('DEC-2 glossary-store is out of scope and keeps its KEY (FR-004)', () => {
    const glossary = dependency('glossary-store');
    expect(glossary.access.fields.map((f) => f.name)).toContain('KEY');
    expect(Object.keys(glossary.cloud.connection)).toContain('KEY');
  });

  it.each([
    ['infra/probes/speech.sh', 'AIDH_DEP_SPEECH_AUTH_MODE'],
    ['infra/probes/chat-model.sh', 'AIDH_DEP_CHAT_MODEL_AUTH_MODE'],
  ])('DEC-3 %s reads no key and defaults to platform-identity (AC-5, FR-015)', (file, modeVar) => {
    const script = read(file);
    expect(script).not.toMatch(/_KEY\b/);
    expect(script).not.toContain('Ocp-Apim-Subscription-Key');
    expect(script).not.toMatch(/api-key/i);
    expect(script).toContain(`AUTH_MODE="\${${modeVar}:-platform-identity}"`);
  });
});
