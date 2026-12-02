import { defineConfig } from '@playwright/test';
import base from './playwright.config.js';

/**
 * End-to-end cases of the team glossary (GL-01~GL-13), run by the platform against the deployed test environment
 * (`AIDH_SERVICE_WEB_URL`) as `functionalTests`; same browser, timeouts and single worker as playwright.config.ts.
 */
export default defineConfig({
  ...base,
  testMatch: 'glossary*.spec.ts',
});
