import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Page, Route } from '@playwright/test';
import { requireEnv } from '../support/env.js';
import { SecretScanner } from '../support/secretScan.js';
import {
  ERROR,
  RUNNING,
  STATUS_LOG,
  captureStartedAt,
  displayTracks,
  expect,
  hanCount,
  launchLocalServer,
  selectSource,
  speechSocketFaults,
  startButton,
  statusLog,
  statusText,
  stopButton,
  test,
  trackStates,
  waitForFinalCaptions,
} from './fixtures.js';

/**
 * Feature 014: clicking “开始” when the service cannot be reached ends in “出错” with a clear notice within 30 s
 * (AC-4, AC-5, AC-6, AC-7). Real server and services; a fault is injected only at the step under test.
 */

// Literal copies of the product texts (tests do not import production modules).
const START_UNREACHABLE = '连不上服务，暂时无法开始翻译。请稍后再点击“开始”重试。';
const START_THROTTLED = '请求过于频繁，请稍候再点击“开始”。';
const INTERRUPTED = '翻译已中断，请稍后重新开始。';
/** Start-phase deadline (30 s) plus one second of judging margin. */
const DEADLINE_WITH_MARGIN_MS = 31_000;
/** An explicit failure (502, 429, a failed recognition connection) must not wait for the deadline (R3). */
const EXPLICIT_FAILURE_MS = 10_000;

function notice(page: Page) {
  return page.locator('#notice');
}

/** Holds every /api/speech-token request without answering; the held routes can be released later. */
async function holdSpeechToken(page: Page): Promise<Route[]> {
  const held: Route[] = [];
  await page.route('**/api/speech-token', (route) => {
    held.push(route);
  });
  return held;
}

/** LF-001 / LF-002: “出错”, exactly the given notice, controls back, every captured track ended. */
async function expectStartFailed(page: Page, text: string, source: 'microphone' | 'system' = 'microphone'): Promise<void> {
  await expect(statusText(page)).toHaveText(ERROR);
  await expect(page.locator('body')).toHaveAttribute('data-state', 'error');
  await expect(notice(page)).toBeVisible();
  await expect(notice(page)).toHaveText(text);
  await expect(notice(page)).not.toHaveText(INTERRUPTED);
  await expect(notice(page)).toHaveAttribute('data-kind', 'error');
  await expect(startButton(page)).toBeEnabled();
  await expect(stopButton(page)).toBeDisabled();
  await expect(page.getByRole('radio', { name: '麦克风' })).toBeEnabled();
  await expect(page.getByRole('radio', { name: '系统声音' })).toBeEnabled();
  if (source === 'microphone') {
    await expect.poll(async () => (await trackStates(page)).states.every((s) => s === 'ended')).toBe(true);
    expect((await trackStates(page)).states.length).toBeGreaterThan(0);
  } else {
    await expect.poll(async () => (await displayTracks(page)).tracks.every((t) => t.readyState === 'ended')).toBe(true);
    expect((await displayTracks(page)).tracks.length).toBeGreaterThan(0);
  }
}

/** LF-003 / R5: while “正在启动…” no notice was shown at any moment. */
async function expectNoNoticeWhileStarting(page: Page): Promise<void> {
  const log = await statusLog(page);
  const starting = log.filter((entry) => /正在启动/.test(entry.status));
  expect(starting.length).toBeGreaterThan(0);
  for (const entry of starting) expect(entry.notice).toBe('');
}

/** Same-origin headers for API requests made by the test itself (the page's own requests carry them anyway). */
function sameOrigin(baseURL: string): Record<string, string> {
  return { Origin: baseURL, 'Sec-Fetch-Site': 'same-origin' };
}

/** Waits for “出错” and returns how long after capture started it appeared. */
async function msUntilError(page: Page, budgetMs: number): Promise<number> {
  const captured = await captureStartedAt(page);
  await expect(page.locator('body')).toHaveAttribute('data-state', 'error', {
    timeout: Math.max(1_000, captured + budgetMs - Date.now()),
  });
  return Date.now() - captured;
}

test.describe('开始时连不上服务（014）', () => {
  test.beforeEach(async ({ harness }) => {
    await harness.context.addInitScript({ content: STATUS_LOG });
  });

  test('SF-2 服务端无响应：30 秒内转为出错并提示连不上服务（AC-5, AC-7）', async ({ harness }) => {
    test.setTimeout(120_000);
    const { page } = harness;
    await page.goto('/');
    await holdSpeechToken(page);
    await startButton(page).click();
    await expect(statusText(page)).toHaveText(/正在启动/);
    // LF-003: no notice while starting.
    await expect(notice(page)).toBeHidden();
    const elapsed = await msUntilError(page, DEADLINE_WITH_MARGIN_MS);
    expect(elapsed).toBeLessThanOrEqual(DEADLINE_WITH_MARGIN_MS);
    await expectStartFailed(page, START_UNREACHABLE);
    await expectNoNoticeWhileStarting(page);
  });

  test('SF-3 识别会话迟迟建立不起来：30 秒内转为出错（AC-5）', async ({ harness }) => {
    test.setTimeout(120_000);
    const { page, context } = harness;
    await context.addInitScript({ content: speechSocketFaults(requireEnv('AIDH_DEP_SPEECH_STT_HOST')) });
    await page.goto('/');
    await page.evaluate("window.__rtmtTest.speechSocket = 'hang'");
    await startButton(page).click();
    const elapsed = await msUntilError(page, DEADLINE_WITH_MARGIN_MS);
    expect(elapsed).toBeLessThanOrEqual(DEADLINE_WITH_MARGIN_MS);
    expect(await page.evaluate<number>('window.__rtmtTest.speechSocketsFaulted')).toBeGreaterThan(0);
    await expectStartFailed(page, START_UNREACHABLE);
    await expectNoNoticeWhileStarting(page);
  });

  test('SF-4 识别会话建立时被明确报告失败：不等满 30 秒就转为出错（FR-010, R3）', async ({ harness }) => {
    test.setTimeout(120_000);
    const { page, context } = harness;
    await context.addInitScript({ content: speechSocketFaults(requireEnv('AIDH_DEP_SPEECH_STT_HOST')) });
    await page.goto('/');
    await page.evaluate("window.__rtmtTest.speechSocket = 'fail'");
    await startButton(page).click();
    const elapsed = await msUntilError(page, EXPLICIT_FAILURE_MS);
    expect(elapsed).toBeLessThanOrEqual(EXPLICIT_FAILURE_MS);
    expect(await page.evaluate<number>('window.__rtmtTest.speechSocketsFaulted')).toBeGreaterThan(0);
    await expectStartFailed(page, START_UNREACHABLE);
  });

  test('SF-6 “正在启动…”期间点“停止”：回到已停止，之后也不出错（FR-013）', async ({ harness }) => {
    test.setTimeout(120_000);
    const { page } = harness;
    await page.goto('/');
    await holdSpeechToken(page);
    await startButton(page).click();
    await expect(statusText(page)).toHaveText(/正在启动/);
    await captureStartedAt(page);
    await stopButton(page).click();
    await expect(statusText(page)).toHaveText(/已停止/);
    await expect(notice(page)).toBeHidden();
    await expect.poll(async () => (await trackStates(page)).states.every((s) => s === 'ended')).toBe(true);
    await page.waitForTimeout(DEADLINE_WITH_MARGIN_MS);
    await expect(statusText(page)).toHaveText(/已停止/);
    await expect(notice(page)).toBeHidden();
    expect((await statusLog(page)).some((entry) => /出错/.test(entry.status))).toBe(false);
  });

  test('SF-7 恢复后重新开始：不刷新页面就能进入正在听并出中文字幕（AC-6）', async ({ harness }) => {
    test.setTimeout(240_000);
    const { page } = harness;
    await page.goto('/');
    await holdSpeechToken(page);
    await startButton(page).click();
    await msUntilError(page, DEADLINE_WITH_MARGIN_MS);
    await expectStartFailed(page, START_UNREACHABLE);
    // A marker on the window: it survives only if the page is not reloaded.
    await page.evaluate('window.__sf7SameDocument = true');

    await page.unroute('**/api/speech-token');
    const restartAt = Date.now();
    await startButton(page).click();
    await expect(notice(page)).toBeHidden();
    await expect(statusText(page)).toHaveText(RUNNING, { timeout: 30_000 });
    const after = (await statusLog(page)).filter((entry) => entry.at >= restartAt).map((entry) => entry.status);
    expect(after.findIndex((status) => /正在启动/.test(status))).toBeGreaterThanOrEqual(0);
    expect(after.findIndex((status) => /正在启动/.test(status))).toBeLessThan(after.findIndex((status) => /正在听/.test(status)));
    const finals = await waitForFinalCaptions(page, 1, 90_000);
    expect(finals.some((text) => hanCount(text) > 0)).toBe(true);
    // Same document: no reload happened.
    expect(await page.evaluate<boolean>('window.__sf7SameDocument === true')).toBe(true);
    await stopButton(page).click();
    await expect(statusText(page)).toHaveText(/已停止/);
  });

  test('SF-8 超时后才到的结果不改写状态（FR-014）', async ({ harness }) => {
    test.setTimeout(120_000);
    const { page } = harness;
    await page.goto('/');
    const held = await holdSpeechToken(page);
    await startButton(page).click();
    await msUntilError(page, DEADLINE_WITH_MARGIN_MS);
    await expectStartFailed(page, START_UNREACHABLE);
    const gumBefore = (await trackStates(page)).gumCalls;
    // Let the held requests reach the real server now; the page has already given up on them.
    for (const route of held) await route.continue().catch(() => undefined);
    const until = Date.now() + 10_000;
    while (Date.now() < until) {
      await expect(page.locator('body')).toHaveAttribute('data-state', 'error');
      await page.waitForTimeout(500);
    }
    await expect(notice(page)).toHaveText(START_UNREACHABLE);
    const after = await trackStates(page);
    expect(after.gumCalls).toBe(gumBefore);
    expect(after.states.every((s) => s === 'ended')).toBe(true);
  });

  test('SF-9 系统声音：服务端无响应时 30 秒内转为出错，共享被释放（FR-016）', async ({ harness }) => {
    test.setTimeout(150_000);
    const { page } = harness;
    await page.goto('/');
    const player = await harness.openPlayer('multi', 2_000);
    await player.evaluate('window.__play()');
    await holdSpeechToken(page);
    await selectSource(page, '系统声音');
    await startButton(page).click();
    const elapsed = await msUntilError(page, DEADLINE_WITH_MARGIN_MS);
    expect(elapsed).toBeLessThanOrEqual(DEADLINE_WITH_MARGIN_MS);
    await expectStartFailed(page, START_UNREACHABLE, 'system');
    expect((await displayTracks(page)).displayCalls).toBe(1);
  });

  test('SF-5 开始请求被按客户端限流拒绝：单独提示请求过于频繁（FR-012, R4）', async ({ harness, server }) => {
    test.setTimeout(120_000);
    const { page } = harness;
    await page.goto('/');
    let drain: Promise<void> = Promise.resolve();
    let draining = true;
    if (server.remote) {
      // The shared test environment's limit is not exhausted on purpose: replay the server's documented 429.
      test.info().annotations.push({ type: 'injected-response', description: 'POST /api/speech-token → 429 rate_limited (contract §3.1)' });
      await page.route('**/api/speech-token', (route) =>
        route.fulfill({ status: 429, contentType: 'application/json', headers: { 'Retry-After': '30' }, body: '{"error":"rate_limited"}' }),
      );
    } else {
      // A real 429: keep this client's speech-token budget (120 per minute) empty while “开始” is clicked.
      const post = () => page.request.post('/api/speech-token', { headers: sameOrigin(server.baseURL) }).then((r) => r.status());
      let throttled = false;
      for (let i = 0; i < 200 && !throttled; i += 1) throttled = (await post()) === 429;
      expect(throttled).toBe(true);
      drain = (async () => {
        while (draining) {
          await post().catch(() => undefined);
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
      })();
    }
    try {
      await startButton(page).click();
      const elapsed = await msUntilError(page, EXPLICIT_FAILURE_MS);
      expect(elapsed).toBeLessThanOrEqual(EXPLICIT_FAILURE_MS);
    } finally {
      draining = false;
      await drain;
    }
    await expectStartFailed(page, START_THROTTLED);
  });
});

test.describe('开始时服务端取不到语音令牌（014）', () => {
  test('SF-1 服务端取不到语音令牌：不等满 30 秒就转为出错并提示连不上服务（AC-4）', async ({ harness, server }, testInfo) => {
    test.setTimeout(120_000);
    const { page } = harness;
    let target = '/';
    let ownServer: Awaited<ReturnType<typeof launchLocalServer>> | undefined;
    if (server.remote) {
      // The deployed server cannot be reconfigured: replay its documented 502 (IT-2 proves the server part).
      testInfo.annotations.push({ type: 'injected-response', description: 'POST /api/speech-token → 502 upstream_unavailable (contract §3.1)' });
      await page.route('**/api/speech-token', (route) =>
        route.fulfill({ status: 502, contentType: 'application/json', body: '{"error":"upstream_unavailable"}' }),
      );
    } else {
      // A real server whose speech endpoint cannot be reached.
      ownServer = await launchLocalServer(`sf1-${testInfo.workerIndex}`, 18_280 + testInfo.workerIndex, {
        AIDH_DEP_SPEECH_ENDPOINT: '127.0.0.1:1',
      });
      target = `${ownServer.baseURL}/`;
    }
    try {
      await page.goto(target);
      const responses: number[] = [];
      page.on('response', (response) => {
        if (response.url().endsWith('/api/speech-token')) responses.push(response.status());
      });
      await startButton(page).click();
      const elapsed = await msUntilError(page, EXPLICIT_FAILURE_MS);
      expect(elapsed).toBeLessThanOrEqual(EXPLICIT_FAILURE_MS);
      expect(responses).toEqual([502]);
      await expectStartFailed(page, START_UNREACHABLE);
    } finally {
      await ownServer?.stop();
    }
  });
});

test.describe('服务的托管身份取不到令牌（016）', () => {
  test('AC-6 服务的托管身份取不到令牌：点“开始”后 30 秒内转为出错并提示连不上服务', async ({ harness, server }, testInfo) => {
    test.setTimeout(120_000);
    const { page } = harness;
    let target = '/';
    let ownServer: Awaited<ReturnType<typeof launchLocalServer>> | undefined;
    const logName = `e2e1-${testInfo.workerIndex}`;
    if (server.remote) {
      // The deployed service's identity cannot be taken away: replay its documented 502 in the browser. The real
      // identity failures are proven by this test in local mode and by MI-3..MI-5 against dev (016 §7.3).
      testInfo.annotations.push({ type: 'injected-response', description: 'POST /api/speech-token → 502 upstream_unavailable (contract §3.1)' });
      await page.route('**/api/speech-token', (route) =>
        route.fulfill({ status: 502, contentType: 'application/json', body: '{"error":"upstream_unavailable"}' }),
      );
    } else {
      // A real server whose managed identity cannot obtain a token: no federated token file, unreachable authority.
      ownServer = await launchLocalServer(logName, 18_290 + testInfo.workerIndex, {
        AZURE_FEDERATED_TOKEN_FILE: '/nonexistent/aidh-016-token',
        AZURE_AUTHORITY_HOST: 'https://127.0.0.1:1/',
      });
      target = `${ownServer.baseURL}/`;
    }
    try {
      await page.goto(target);
      const responses: number[] = [];
      page.on('response', (response) => {
        if (response.url().endsWith('/api/speech-token')) responses.push(response.status());
      });
      await startButton(page).click();
      const elapsed = await msUntilError(page, DEADLINE_WITH_MARGIN_MS);
      expect(elapsed).toBeLessThanOrEqual(DEADLINE_WITH_MARGIN_MS);
      expect(responses).toEqual([502]);
      await expectStartFailed(page, START_UNREACHABLE);
    } finally {
      await ownServer?.stop();
    }
    if (ownServer) {
      const log = await readFile(path.resolve('test-results', 'server-logs', `${logName}.log`), 'utf8');
      const failures = log
        .split('\n')
        .filter((line) => line.trim().startsWith('{'))
        .map((line) => JSON.parse(line) as Record<string, unknown>)
        .filter((record) => record.event === 'speech_token_failed');
      expect(failures.length).toBeGreaterThan(0);
      expect(failures[0]).toMatchObject({ upstream: 'speech-sts', errorCode: 'upstream_unavailable', authMode: 'platform-identity' });
      const scanner = new SecretScanner();
      scanner.scan('server log', log);
      expect(scanner.hits).toEqual([]);
    }
  });
});
