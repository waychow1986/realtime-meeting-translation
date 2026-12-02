import { chromium, firefox } from 'playwright-core';
import { writeFileSync, appendFileSync, mkdirSync } from 'node:fs';
export const BASE = process.env.AIDH_SERVICE_WEB_URL.replace(/\/$/, '');
export const EV = '/workspace/agent/repo/.ai-delivery/features/010-v1/evidence';
mkdirSync(EV, { recursive: true });
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let LOG = 'misc';
export function setLog(n) { LOG = n; }
export function log(...a) { const l = `[${new Date().toISOString()}] ${a.join(' ')}`; console.log(l); appendFileSync(`${EV}/${LOG}.log`, l + '\n'); }
export async function api(method, path, body) {
  const r = await fetch(BASE + path, { method, headers: { Origin: BASE, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let j; const t = await r.text(); try { j = JSON.parse(t); } catch { j = t; }
  return { status: r.status, body: j };
}
export async function cleanup(predicate) {
  const g = await api('GET', '/api/glossary');
  for (const t of g.body.terms) if (predicate(t)) await api('DELETE', '/api/glossary/terms/' + t.id);
}
export async function launch(kind = 'chromium', audio) {
  const args = ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'];
  if (audio) args.push(`--use-file-for-fake-audio-capture=${audio}`);
  if (kind === 'firefox') return firefox.launch({ headless: true });
  return chromium.launch({ headless: false, args });
}
export async function openPage(browser, viewport = { width: 1440, height: 900 }, extra = {}) {
  const ctx = await browser.newContext({ viewport, locale: 'zh-CN', ...extra });
  const page = await ctx.newPage();
  page.__errors = []; page.__console = [];
  page.on('pageerror', (e) => page.__errors.push(e.message));
  page.on('console', (m) => page.__console.push(`${m.type()}: ${m.text()}`));
  await page.goto(BASE + '/', { waitUntil: 'load' });
  await page.getByRole('button', { name: '术语表' }).waitFor({ timeout: 15000 });
  await sleep(600);
  const guide = page.getByRole('dialog', { name: '使用引导' });
  if (await guide.isVisible().catch(() => false)) await guide.getByRole('button', { name: '知道了' }).click();
  return page;
}
export async function shot(page, name, opts = {}) { await page.screenshot({ path: `${EV}/${name}.png`, ...opts }); log('screenshot', name + '.png'); }
export function save(name, obj) { writeFileSync(`${EV}/${name}`, typeof obj === 'string' ? obj : JSON.stringify(obj, null, 2)); log('saved', name); }
export async function hscroll(page) { return page.evaluate(() => ({ scrollW: document.documentElement.scrollWidth, clientW: document.documentElement.clientWidth })); }
