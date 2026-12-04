import { SpeechTokenError } from './recognition.js';

/** From capture granted until “正在听” (014 TD-1408, FR-010, FR-011). */
export const START_DEADLINE_MS = 30_000;

export type StartFailure = 'start-unreachable' | 'start-throttled';

/** A throttled token request is 'start-throttled'; everything else is 'start-unreachable' (014 TD-1409, A-1). */
export function classifyStartFailure(error: unknown): StartFailure {
  return error instanceof SpeechTokenError && error.kind === 'throttled' ? 'start-throttled' : 'start-unreachable';
}
