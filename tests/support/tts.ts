import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { speechAuth } from '../../src/server/auth/azureAuth.js';
import { loadConfig } from '../../src/server/config.js';
import { createSpeechTokenService, type SpeechTokenService } from '../../src/server/speech/tokenService.js';
import { hostToHttpsBase, requireEnv } from './env.js';

export type SentenceLanguage = 'en' | 'ko' | 'ja' | 'mix';
type EnglishSetName = 'single' | 'multi' | 'meeting' | 'long' | 'interference' | 'glossary' | 'glossary-short';
/**
 * English sets keep their plain names; other languages are `<language>-<set>` (e.g. `ko-drama`, TD-313). `mix-*` sets
 * speak each sentence in its own language (015 TD-1507).
 */
export type SentenceSetName = EnglishSetName | 'ko-drama' | 'ja-drama' | 'mix-languages';

/** Reference translation and meaning checks for one sentence (regex sources; every key point must match). */
export interface SentenceAnnotation {
  reference: string;
  keyPoints: string[];
  anchor: string;
}

interface SentenceSet {
  description: string;
  /** Silence between sentences for this set; defaults to SENTENCE_GAP_MS. */
  gapMs?: number;
  /**
   * Silence before the first sentence; defaults to LEADING_SILENCE_MS. Longer for a set whose first sentence must not be
   * lost while recognition is still connecting (015 mix-languages).
   */
  leadingSilenceMs?: number;
  sentences: string[];
  /** Per-sentence voice (015 TD-1507); when present it has one entry per sentence. */
  speakers?: Speaker[];
  annotations?: SentenceAnnotation[];
}

interface Speaker {
  voice: string;
  /** SSML `xml:lang` of the voice. */
  locale: string;
}

interface Fixture {
  voice: string;
  /** SSML `xml:lang` of the voice. */
  locale: string;
  sets: Record<string, SentenceSet>;
}

/** Position of one spoken sentence inside the synthesized WAV. */
export interface SentenceTiming {
  startMs: number;
  endMs: number;
}

export interface SpeechAudio {
  wav: string;
  timings: SentenceTiming[];
  durationMs: number;
}

const FIXTURE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../fixtures');

export const LEADING_SILENCE_MS = 1000;
export const SENTENCE_GAP_MS = 2000;
export const TRAILING_SILENCE_MS = 4000;
const SAMPLE_RATE = 16000;

/** Language of the fixture file and the set name inside it. */
export function resolveSet(set: SentenceSetName): { language: SentenceLanguage; name: string } {
  const match = /^(ko|ja|mix)-(.+)$/.exec(set);
  return match ? { language: match[1] as SentenceLanguage, name: match[2]! } : { language: 'en', name: set };
}

export function loadFixture(language: SentenceLanguage = 'en'): Fixture {
  return JSON.parse(readFileSync(path.join(FIXTURE_DIR, `sentences.${language}.json`), 'utf8')) as Fixture;
}

function setOf(set: SentenceSetName): { fixture: Fixture; data: SentenceSet } {
  const { language, name } = resolveSet(set);
  const fixture = loadFixture(language);
  const data = fixture.sets[name];
  if (!data) throw new Error(`unknown sentence set ${set}`);
  if (data.speakers && data.speakers.length !== data.sentences.length) {
    throw new Error(`set ${set} must have one speaker per sentence`);
  }
  return { fixture, data };
}

export function sentencesOf(set: SentenceSetName): string[] {
  return setOf(set).data.sentences;
}

export function annotationsOf(set: SentenceSetName): SentenceAnnotation[] {
  const { sentences, annotations } = setOf(set).data;
  if (!annotations || annotations.length !== sentences.length) throw new Error(`set ${set} has no annotation per sentence`);
  return annotations;
}

function escapeXml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

/** One sentence without leading/trailing silence, so its position in the concatenated WAV is exact. */
function buildSentenceSsml(voice: string, locale: string, sentence: string): string {
  return (
    `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xmlns:mstts="http://www.w3.org/2001/mstts" xml:lang="${locale}">` +
    `<voice name="${voice}"><mstts:silence type="Leading-exact" value="0ms"/>` +
    `<mstts:silence type="Tailing-exact" value="0ms"/>` +
    `<mstts:silence type="comma-exact" value="200ms"/>${escapeXml(sentence)}</voice></speak>`
  );
}

function silence(ms: number): Buffer {
  return Buffer.alloc(Math.round((ms / 1000) * SAMPLE_RATE) * 2);
}

function pcmMs(pcm: Buffer): number {
  return (pcm.length / (SAMPLE_RATE * 2)) * 1000;
}

/** Extracts the PCM payload of a RIFF/WAVE file. */
export function pcmOf(wav: Buffer): Buffer {
  if (wav.toString('ascii', 0, 4) !== 'RIFF' || wav.toString('ascii', 8, 12) !== 'WAVE') throw new Error('not a wav file');
  let offset = 12;
  while (offset + 8 <= wav.length) {
    const id = wav.toString('ascii', offset, offset + 4);
    const size = wav.readUInt32LE(offset + 4);
    if (id === 'data') return wav.subarray(offset + 8, Math.min(wav.length, offset + 8 + size));
    offset += 8 + size + (size % 2);
  }
  throw new Error('wav has no data chunk');
}

export function wavFromPcm(pcm: Buffer): Buffer {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(SAMPLE_RATE, 24);
  header.writeUInt32LE(SAMPLE_RATE * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

export function wavDurationMs(wav: Buffer): number {
  return (pcmOf(wav).length / (SAMPLE_RATE * 2)) * 1000;
}

let tokenService: SpeechTokenService | undefined;

/**
 * Authenticates like the application (AIDH_DEP_SPEECH_AUTH_MODE: key or managed identity) and calls TTS with
 * a short-lived STS token, which the TTS REST API accepts in both modes.
 */
async function ttsAuthHeaders(): Promise<Record<string, string>> {
  if (!tokenService) {
    const config = loadConfig(process.env);
    tokenService = createSpeechTokenService({ stsBaseUrl: config.speech.stsBaseUrl, auth: speechAuth(config.speech.auth) });
  }
  return { Authorization: `Bearer ${await tokenService.getToken()}` };
}

async function synthesize(ssml: string): Promise<Buffer> {
  const url = `${hostToHttpsBase(requireEnv('AIDH_DEP_SPEECH_TTS_HOST'))}/cognitiveservices/v1`;
  for (let attempt = 0; ; attempt += 1) {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        ...(await ttsAuthHeaders()),
        'Content-Type': 'application/ssml+xml',
        'X-Microsoft-OutputFormat': 'riff-16khz-16bit-mono-pcm',
        'User-Agent': 'realtime-meeting-translation-tests',
      },
      body: ssml,
      signal: AbortSignal.timeout(60_000),
    });
    if (response.ok) return Buffer.from(await response.arrayBuffer());
    await response.body?.cancel();
    if (attempt >= 2 || (response.status !== 429 && response.status < 500)) {
      throw new Error(`text-to-speech failed with HTTP ${response.status}`);
    }
    await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
  }
}

async function writeAtomic(file: string, data: Buffer | string): Promise<void> {
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, data);
  await rename(tmp, file);
}

/**
 * Synthesizes each sentence of the set with the real Speech TTS service and concatenates them
 * (16 kHz mono PCM: 1 s leading silence, 2 s between sentences, 4 s trailing silence). The WAV and the
 * per-sentence start/end times are cached in the system temp directory. `gapMs` replaces the 2 s between
 * sentences (0 gives one continuous speech segment, used by the stall tests).
 */
export async function ensureSpeechAudio(set: SentenceSetName, gapOverrideMs?: number): Promise<SpeechAudio> {
  const { fixture, data } = setOf(set);
  const gapMs = gapOverrideMs ?? data.gapMs ?? SENTENCE_GAP_MS;
  const leadingMs = data.leadingSilenceMs ?? LEADING_SILENCE_MS;
  const ssmls = data.sentences.map((sentence, index) => {
    const speaker = data.speakers?.[index] ?? fixture;
    return buildSentenceSsml(speaker.voice, speaker.locale, sentence);
  });
  const digest = createHash('sha256')
    .update(JSON.stringify([ssmls, leadingMs, gapMs, TRAILING_SILENCE_MS]))
    .digest('hex')
    .slice(0, 16);
  const dir = path.join(os.tmpdir(), 'rtmt-tts-cache');
  const file = path.join(dir, gapMs === SENTENCE_GAP_MS ? `${set}-${digest}.wav` : `${set}-gap${gapMs}-${digest}.wav`);
  const timingsFile = `${file}.json`;
  if (existsSync(file) && existsSync(timingsFile)) {
    return JSON.parse(await readFile(timingsFile, 'utf8')) as SpeechAudio;
  }
  await mkdir(dir, { recursive: true });
  const parts: Buffer[] = [silence(leadingMs)];
  const timings: SentenceTiming[] = [];
  let cursorMs = leadingMs;
  for (const [index, ssml] of ssmls.entries()) {
    if (index > 0 && gapMs > 0) {
      parts.push(silence(gapMs));
      cursorMs += gapMs;
    }
    const pcm = pcmOf(await synthesize(ssml));
    parts.push(pcm);
    timings.push({ startMs: Math.round(cursorMs), endMs: Math.round(cursorMs + pcmMs(pcm)) });
    cursorMs += pcmMs(pcm);
  }
  parts.push(silence(TRAILING_SILENCE_MS));
  const audio: SpeechAudio = { wav: file, timings, durationMs: Math.round(cursorMs + TRAILING_SILENCE_MS) };
  await writeAtomic(file, wavFromPcm(Buffer.concat(parts)));
  await writeAtomic(timingsFile, JSON.stringify(audio));
  return audio;
}

export async function ensureSpeechWav(set: SentenceSetName): Promise<string> {
  return (await ensureSpeechAudio(set)).wav;
}

export async function readWav(file: string): Promise<Buffer> {
  return readFile(file);
}
