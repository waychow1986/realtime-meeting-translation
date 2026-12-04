import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type RecognitionModule = {
  fetchSpeechToken(signal?: AbortSignal): Promise<unknown>;
  SpeechTokenError: new (...args: never[]) => Error & { kind: string };
  RecognitionStartError: new (...args: never[]) => Error & { errorCode: string };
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
  sessionStarted?: Handler;
  authorizationToken?: string;
  startContinuousRecognitionAsync(ok: () => void, fail?: (error: string) => void): void;
  stopContinuousRecognitionAsync(ok: () => void): void;
  close(): void;
}

const created: FakeRecognizer[] = [];
const configProperties = new Map<unknown, string>();
/** Order of phrase-list and start calls on the fake SDK (TD-1011). */
const sdkCalls: string[] = [];
/**
 * How the fake SDK answers startContinuousRecognitionAsync (014 E4): 'started' = sessionStarted then the success
 * callback (the real SDK on success); 'ok-only' = success callback without sessionStarted; 'cancel-error' = an error
 * cancellation then the success callback (the real SDK when the connection fails); 'stopped' = sessionStopped;
 * 'fail-callback' = the failure callback; 'hang' = nothing at all.
 */
let startBehavior: 'started' | 'ok-only' | 'cancel-error' | 'stopped' | 'fail-callback' | 'hang' = 'started';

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
          startContinuousRecognitionAsync: (ok, fail) => {
            sdkCalls.push('start');
            if (startBehavior === 'hang') return;
            if (startBehavior === 'fail-callback') return fail?.('connection failed');
            if (startBehavior === 'started') recognizer.sessionStarted?.(null, {});
            if (startBehavior === 'cancel-error') recognizer.canceled?.(null, { reason: CancellationReason.Error, errorCode: 4 });
            if (startBehavior === 'stopped') recognizer.sessionStopped?.(null, {});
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
const { createRecognitionSession, fetchSpeechToken, SpeechTokenError, RecognitionStartError } = (await import(
  /* @vite-ignore */ RECOGNITION_MODULE
)) as RecognitionModule;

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

describe('createRecognitionSession: the session counts as established only on sessionStarted (014 TD-1407)', () => {
  beforeEach(() => {
    created.length = 0;
    startBehavior = 'started';
  });

  const settled = async (promise: Promise<unknown>, ms = 50): Promise<'resolved' | 'rejected' | 'pending'> =>
    Promise.race([
      promise.then(
        () => 'resolved' as const,
        () => 'rejected' as const,
      ),
      new Promise<'pending'>((resolve) => setTimeout(() => resolve('pending'), ms)),
    ]);

  it('UT-12: start() resolves after sessionStarted; a success callback alone does not establish the session', async () => {
    const started = session();
    expect(await settled(started.s.start())).toBe('resolved');
    startBehavior = 'ok-only';
    const unconfirmed = session();
    expect(await settled(unconfirmed.s.start())).toBe('pending');
    startBehavior = 'hang';
    const hanging = session();
    expect(await settled(hanging.s.start())).toBe('pending');
  });

  it('UT-13: an error cancellation, a stopped session or the failure callback while starting reject start() without onFailure', async () => {
    for (const behavior of ['cancel-error', 'stopped', 'fail-callback'] as const) {
      startBehavior = behavior;
      const { s, handlers } = session();
      const error = await s.start().then(
        () => undefined,
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(RecognitionStartError);
      expect((error as Error).name).toBe('RecognitionStartError');
      expect(handlers.onFailure).not.toHaveBeenCalled();
      expect(handlers.onSessionEnded).not.toHaveBeenCalled();
    }
  });

  it('UT-13: after the session is established an error cancellation still reaches onFailure (FR-017)', async () => {
    const { s, handlers, recognizer } = session();
    await s.start();
    recognizer.canceled?.(null, { reason: CancellationReason.Error, errorCode: 4 });
    expect(handlers.onFailure).toHaveBeenCalledWith('4');
    recognizer.sessionStopped?.(null, {});
    expect(handlers.onSessionEnded).toHaveBeenCalledWith('session_stopped');
  });

  it('disposing while starting settles start() as a failure', async () => {
    startBehavior = 'hang';
    const { s } = session();
    const pending = s.start();
    await s.dispose();
    await expect(pending).rejects.toBeInstanceOf(RecognitionStartError);
  });
});

describe('fetchSpeechToken: why the token could not be obtained (014 UT-14, FR-009, FR-012, A-1)', () => {
  const ok = { token: 't', sttEndpoint: 'wss://x', candidateLanguages: ['en-US'], segmentationSilenceMs: 500, refreshAfterSeconds: 240 };
  const respond = (status: number, body: unknown) =>
    vi.stubGlobal('fetch', async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }));
  const kindOf = async (signal?: AbortSignal) =>
    fetchSpeechToken(signal).then(
      () => 'ok',
      (e: unknown) => (e instanceof SpeechTokenError ? e.kind : 'other'),
    );

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('is throttled on 429 and unreachable for every other failure', async () => {
    respond(429, { error: 'rate_limited' });
    expect(await kindOf()).toBe('throttled');
    for (const [status, body] of [
      [502, { error: 'upstream_unavailable' }],
      [403, { error: 'forbidden_origin' }],
      [500, { error: 'internal_error' }],
      [200, { token: 1 }],
      [200, 'not json'],
    ] as const) {
      respond(status, body);
      expect(await kindOf()).toBe('unreachable');
    }
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('Failed to fetch');
    });
    expect(await kindOf()).toBe('unreachable');
    respond(200, ok);
    expect(await kindOf()).toBe('ok');
  });

  it('is unreachable when the caller aborts it', async () => {
    vi.stubGlobal(
      'fetch',
      (_url: string, init?: RequestInit) =>
        new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))),
    );
    const controller = new AbortController();
    const pending = kindOf(controller.signal);
    controller.abort();
    expect(await pending).toBe('unreachable');
  });
});
