import { defineConfig } from '@playwright/test';
import base from './playwright.config.js';

/**
 * Load acceptance of Feature 014 (ML-1, `tests/e2e/meetingLoad.load.ts`): 20 simulated meetings for 10 minutes
 * against the real services, plus two browser meetings. Kept out of the `*.spec.ts` sets that every delivery runs
 * (TD-1414); run locally with `npm run test:load`, or against a deployed environment with
 * `E2E_CONFIG=playwright.load.config.ts bash scripts/e2e-run.sh <display> tests/e2e/meetingLoad.load.ts`.
 */
export default defineConfig({
  ...base,
  testMatch: '**/*.load.ts',
  timeout: 30 * 60_000,
});
