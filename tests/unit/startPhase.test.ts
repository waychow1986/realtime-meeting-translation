import { describe, expect, it, vi } from 'vitest';

vi.mock('microsoft-cognitiveservices-speech-sdk', async (importOriginal) => importOriginal());

// Browser modules (DOM types) are loaded through non-literal specifiers and typed structurally (see recognition.test.ts).
const START_PHASE_MODULE = '../../src/web/startPhase.js';
const RECOGNITION_MODULE = '../../src/web/recognition.js';
const MESSAGES_MODULE = '../../src/web/messages.js';
const { START_DEADLINE_MS, classifyStartFailure } = (await import(/* @vite-ignore */ START_PHASE_MODULE)) as {
  START_DEADLINE_MS: number;
  classifyStartFailure(error: unknown): string;
};
const { SpeechTokenError, RecognitionStartError } = (await import(/* @vite-ignore */ RECOGNITION_MODULE)) as {
  SpeechTokenError: new (kind?: string) => Error;
  RecognitionStartError: new (errorCode: string) => Error;
};
const { MESSAGES } = (await import(/* @vite-ignore */ MESSAGES_MODULE)) as { MESSAGES: Record<string, string> };

describe('start phase (014 UT-16, FR-008~FR-012)', () => {
  it('waits 30 seconds at most', () => {
    expect(START_DEADLINE_MS).toBe(30_000);
  });

  it('classifies a throttled token request apart from everything else (A-1, R4)', () => {
    expect(classifyStartFailure(new SpeechTokenError('throttled'))).toBe('start-throttled');
    for (const error of [
      new SpeechTokenError('unreachable'),
      new SpeechTokenError(),
      new RecognitionStartError('4'),
      new Error('boom'),
      'text',
      undefined,
    ]) {
      expect(classifyStartFailure(error)).toBe('start-unreachable');
    }
  });

  it('has the approved notices and keeps the existing interruption notice (R1, R4, FR-017)', () => {
    expect(MESSAGES.startUnreachable).toBe('连不上服务，暂时无法开始翻译。请稍后再点击“开始”重试。');
    expect(MESSAGES.startThrottled).toBe('请求过于频繁，请稍候再点击“开始”。');
    expect(MESSAGES.interrupted).toBe('翻译已中断，请稍后重新开始。');
  });
});
