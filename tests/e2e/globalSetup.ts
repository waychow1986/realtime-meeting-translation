import { existsSync } from 'node:fs';
import { copyFile, mkdir } from 'node:fs/promises';
import { ensureSpeechWav, type SentenceSetName } from '../support/tts.js';
import { AUDIO_DIR, audioPath } from './audio.js';

/** Audio of every end-to-end case; the whole suite also runs against the deployed test environment (functionalTests). */
const ALL_SETS: SentenceSetName[] = [
  'single', 'multi', 'meeting', 'long', 'interference', 'ko-drama', 'ja-drama', 'glossary', 'glossary-short',
  'mix-languages',
];

export default async function globalSetup(): Promise<void> {
  // Remote mode (AIDH_SERVICE_WEB_URL): the deployed service is tested, no local build is needed.
  const remote = Boolean(process.env.AIDH_SERVICE_WEB_URL?.trim());
  if (!remote && (!existsSync('dist/server/main.js') || !existsSync('dist/web/app.js'))) {
    throw new Error('dist/ is missing: run `npm run build` first (npm run test:e2e does this)');
  }
  await mkdir(AUDIO_DIR, { recursive: true });
  for (const set of ALL_SETS) await copyFile(await ensureSpeechWav(set), audioPath(set));
}
