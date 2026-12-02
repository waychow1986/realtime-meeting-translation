import { defineConfig } from '@playwright/test';
import base from './playwright.config.js';

/**
 * Every end-to-end case under tests/e2e (the existing v1 cases and the glossary cases GL-01~GL-13), run by the
 * platform against the deployed test environment (`AIDH_SERVICE_WEB_URL`) as `functionalTests`; same browser,
 * timeouts and single worker as playwright.config.ts. Locally, `npm run test:e2e` runs the same cases against a
 * server it starts itself.
 */
export default defineConfig({
  ...base,
  testMatch: '**/*.spec.ts',
});
