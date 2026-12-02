import {
  AudioConfig,
  AudioInputStream,
  AutoDetectSourceLanguageConfig,
  Connection,
  OutputFormat,
  PhraseListGrammar,
  PropertyId,
  ResultReason,
  SpeechConfig,
  SpeechRecognizer,
} from 'microsoft-cognitiveservices-speech-sdk';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SpeechTokenResponse } from '../../src/shared/contracts.js';
import { buildRealApp, type RealApp } from '../support/realApp.js';
import { phrasesInContext } from '../support/phraseList.js';
import { ensureSpeechWav, pcmOf, readWav, sentencesOf, type SentenceSetName } from '../support/tts.js';

/**
 * H2/H3 (plan §9.1): the browser's recognizer configuration (universal/v2 + continuous language identification)
 * with a phrase list is accepted by the real Speech service, and the SDK sends the list in `speech.context`.
 */
interface Trace {
  recognized: string[];
  canceled?: string;
  /** Bodies of `speech.context` messages sent by the SDK. */
  contexts: unknown[];
}

let real: RealApp;

beforeAll(async () => {
  real = await buildRealApp();
});

afterAll(async () => {
  await real.app.close();
});

async function recognize(set: SentenceSetName, phrases: string[]): Promise<Trace> {
  const response = await real.app.inject({ method: 'POST', url: '/api/speech-token', headers: real.sameOriginHeaders });
  const token = response.json<SpeechTokenResponse>();
  const pcm = pcmOf(await readWav(await ensureSpeechWav(set)));
  const config = SpeechConfig.fromEndpoint(new URL(token.sttEndpoint));
  config.authorizationToken = token.token;
  config.setProperty(PropertyId.SpeechServiceConnection_LanguageIdMode, 'Continuous');
  config.setProperty(PropertyId.Speech_SegmentationSilenceTimeoutMs, String(token.segmentationSilenceMs));
  config.outputFormat = OutputFormat.Simple;
  const push = AudioInputStream.createPushStream();
  const recognizer = SpeechRecognizer.FromConfig(
    config,
    AutoDetectSourceLanguageConfig.fromLanguages(token.candidateLanguages),
    AudioConfig.fromStreamInput(push),
  );
  // Same order as src/web/recognition.ts: phrases are added before recognition starts (TD-1011).
  if (phrases.length > 0) {
    const list = PhraseListGrammar.fromRecognizer(recognizer);
    for (const phrase of phrases) list.addPhrase(phrase);
  }
  const trace: Trace = { recognized: [], contexts: [] };
  const connection = Connection.fromRecognizer(recognizer);
  connection.messageSent = (event) => {
    if (event.message.path === 'speech.context' && event.message.isTextMessage) {
      trace.contexts.push(JSON.parse(event.message.TextMessage));
    }
  };
  const done = new Promise<void>((resolve) => {
    recognizer.recognized = (_s, e) => {
      if (e.result.reason === ResultReason.RecognizedSpeech && e.result.text.trim()) trace.recognized.push(e.result.text);
    };
    recognizer.canceled = (_s, e) => {
      if (e.errorCode) trace.canceled = String(e.errorCode);
      resolve();
    };
    recognizer.sessionStopped = () => resolve();
  });
  await new Promise<void>((resolve, reject) => recognizer.startContinuousRecognitionAsync(resolve, reject));
  const frame = 3200;
  for (let i = 0; i < pcm.length; i += frame) {
    const chunk = pcm.subarray(i, i + frame);
    push.write(chunk.buffer.slice(chunk.byteOffset, chunk.byteOffset + chunk.length) as ArrayBuffer);
    await new Promise((r) => setTimeout(r, 25));
  }
  push.close();
  await done;
  await new Promise<void>((resolve) => recognizer.stopContinuousRecognitionAsync(resolve, () => resolve()));
  recognizer.close();
  return trace;
}

describe('recognition phrases from the glossary on the real Speech service (H2, H3, AC11)', () => {
  it('accepts a phrase list with continuous language identification and keeps recognising', async () => {
    const expected = sentencesOf('glossary');
    const trace = await recognize('glossary', ['Apollo', 'Kubernetes', 'Helix']);
    expect(trace.canceled).toBeUndefined();
    expect(trace.recognized).toHaveLength(expected.length);
    expect(trace.recognized.filter((t) => /apollo/i.test(t)).length).toBeGreaterThanOrEqual(5);
    // H3: the list travels in a speech.context message at dgi.groups[type=Generic].items[].text.
    const lists = trace.contexts.map(phrasesInContext).filter((l): l is string[] => l !== undefined);
    expect(lists.length).toBeGreaterThanOrEqual(1);
    expect(lists[0]).toEqual(['Apollo', 'Kubernetes', 'Helix']);
  });

  it('sends no phrase list when there are no phrases', async () => {
    const trace = await recognize('glossary-short', []);
    expect(trace.canceled).toBeUndefined();
    expect(trace.recognized.length).toBeGreaterThanOrEqual(2);
    expect(trace.contexts.map(phrasesInContext).filter((l) => l !== undefined)).toEqual([]);
  });
});
