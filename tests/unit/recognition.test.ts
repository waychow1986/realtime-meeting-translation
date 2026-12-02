import { beforeEach, describe, expect, it, vi } from 'vitest';

type RecognitionModule = {
  createRecognitionSession(
    stream: unknown,
    token: typeof TOKEN,
    handlers: Record<'onRecognizing' | 'onRecognized' | 'onFailure' | 'onSessionEnded', (...args: never[]) => void>,
    phrases?: readonly string[],
  ): { start(): Promise<void>; dispose(): Promise<void> };
};

type Handler = (sender: unknown, event: unknown) => void;

interface FakeRecognizer {
  recognizing?: Handler;
  recognized?: Handler;
  canceled?: Handler;
  sessionStopped?: Handler;
  authorizationToken?: string;
  startContinuousRecognitionAsync(ok: () => void): void;
  stopContinuousRecognitionAsync(ok: () => void): void;
  close(): void;
}

const created: FakeRecognizer[] = [];
const configProperties = new Map<unknown, string>();
/** Order of phrase-list and start calls on the fake SDK (TD-1011). */
const sdkCalls: string[] = [];

vi.mock('microsoft-cognitiveservices-speech-sdk', async (importOriginal) => {
  const actual = await importOriginal<typeof import('microsoft-cognitiveservices-speech-sdk')>();
  return {
    ...actual,
    SpeechConfig: {
      fromEndpoint: () => ({
        setProperty: (name: unknown, value: string) => {
          configProperties.set(name, value);
        },
      }),
    },
    AutoDetectSourceLanguageConfig: { fromLanguages: () => ({}) },
    PhraseListGrammar: {
      fromRecognizer: () => {
        sdkCalls.push('fromRecognizer');
        return { addPhrase: (phrase: string) => sdkCalls.push(`addPhrase:${phrase}`) };
      },
    },
    AudioConfig: { fromStreamInput: () => ({}) },
    SpeechRecognizer: {
      FromConfig: () => {
        const recognizer: FakeRecognizer = {
          startContinuousRecognitionAsync: (ok) => {
            sdkCalls.push('start');
            ok();
          },
          stopContinuousRecognitionAsync: (ok) => ok(),
          close: () => undefined,
        };
        created.push(recognizer);
        return recognizer;
      },
    },
  };
});

const { CancellationReason, PropertyId, ResultReason } = await import('microsoft-cognitiveservices-speech-sdk');
const { Timeout } = await import('microsoft-cognitiveservices-speech-sdk/distrib/lib/src/common/Timeout.js');
// recognition.ts is browser code (DOM types); the unit-test program is type-checked without DOM, so the module is
// loaded through a non-literal specifier and typed structurally.
const RECOGNITION_MODULE = '../../src/web/recognition.js';
const { createRecognitionSession } = (await import(/* @vite-ignore */ RECOGNITION_MODULE)) as RecognitionModule;

const TOKEN = {
  token: 't',
  sttEndpoint: 'wss://stt.example.test/speech/universal/v2',
  candidateLanguages: ['en-US'],
  segmentationSilenceMs: 500,
  refreshAfterSeconds: 540,
};

function session() {
  const handlers = {
    onRecognizing: vi.fn(),
    onRecognized: vi.fn(),
    onFailure: vi.fn(),
    onSessionEnded: vi.fn(),
  };
  const s = createRecognitionSession({}, TOKEN, handlers);
  return { s, handlers, recognizer: created[created.length - 1]! };
}

describe('createRecognitionSession: how the SDK reports the end of recognition (TD-704)', () => {
  beforeEach(() => {
    created.length = 0;
  });

  it('an error cancellation is a failure with its code', () => {
    const { handlers, recognizer } = session();
    recognizer.canceled?.(null, { reason: CancellationReason.Error, errorCode: 4 });
    expect(handlers.onFailure).toHaveBeenCalledWith('4');
    expect(handlers.onSessionEnded).not.toHaveBeenCalled();
  });

  it('an end-of-stream cancellation ends the session without being a failure', () => {
    const { handlers, recognizer } = session();
    recognizer.canceled?.(null, { reason: CancellationReason.EndOfStream, errorCode: 0 });
    expect(handlers.onSessionEnded).toHaveBeenCalledWith('end_of_stream');
    expect(handlers.onFailure).not.toHaveBeenCalled();
  });

  it('a stopped session is reported as session_stopped, not as a failure', () => {
    const { handlers, recognizer } = session();
    recognizer.sessionStopped?.(null, {});
    expect(handlers.onSessionEnded).toHaveBeenCalledWith('session_stopped');
    expect(handlers.onFailure).not.toHaveBeenCalled();
  });

  it('reports nothing after dispose', async () => {
    const { s, handlers, recognizer } = session();
    await s.dispose();
    recognizer.recognizing?.(null, { result: { text: 'a' } });
    recognizer.recognized?.(null, { result: { text: 'a', reason: ResultReason.RecognizedSpeech } });
    recognizer.canceled?.(null, { reason: CancellationReason.Error, errorCode: 4 });
    recognizer.canceled?.(null, { reason: CancellationReason.EndOfStream, errorCode: 0 });
    recognizer.sessionStopped?.(null, {});
    expect(Object.values(handlers).every((fn) => fn.mock.calls.length === 0)).toBe(true);
  });
});

describe('createRecognitionSession: SDK timers under the page CSP and in background tabs', () => {
  it("keeps the SDK's worker timers (not main-thread timers, which hidden pages throttle) and serves them from the page's own origin", () => {
    const workers: { url: string; posted: unknown[] }[] = [];
    vi.stubGlobal(
      'Worker',
      class {
        readonly posted: unknown[] = [];
        constructor(readonly url: string) {
          workers.push(this);
        }
        postMessage(message: unknown) {
          this.posted.push(message);
        }
        addEventListener() {}
        terminate() {}
      },
    );
    try {
      configProperties.clear();
      session();
      expect(configProperties.get(PropertyId.WebWorkerLoadType)).not.toBe('off');

      const fired = vi.fn();
      Timeout.setTimeout(fired, 120);
      expect(workers.map((w) => w.url)).toEqual(['/sdk-timer-worker.js']);
      expect(workers[0]!.posted).toEqual([expect.objectContaining({ method: 'set', delay: 120 })]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('createRecognitionSession: glossary sources as recognition phrases (TD-1011, AC11)', () => {
  const handlers = () => ({ onRecognizing: vi.fn(), onRecognized: vi.fn(), onFailure: vi.fn(), onSessionEnded: vi.fn() });

  beforeEach(() => {
    sdkCalls.length = 0;
  });

  it('adds every source as written, before recognition starts', async () => {
    const s = createRecognitionSession({}, TOKEN, handlers(), ['Apollo', 'Helix Pro', 'アポロ']);
    await s.start();
    expect(sdkCalls).toEqual(['fromRecognizer', 'addPhrase:Apollo', 'addPhrase:Helix Pro', 'addPhrase:アポロ', 'start']);
  });

  it('does not create a phrase list when there are no phrases', async () => {
    await createRecognitionSession({}, TOKEN, handlers(), []).start();
    await createRecognitionSession({}, TOKEN, handlers()).start();
    expect(sdkCalls).toEqual(['start', 'start']);
  });
});
