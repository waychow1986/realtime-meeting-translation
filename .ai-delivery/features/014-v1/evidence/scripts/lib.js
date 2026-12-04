const { chromium } = require('playwright');
const URL = process.env.AIDH_SERVICE_WEB_URL;
const EV = '/workspace/agent/repo/.ai-delivery/features/014-v1/evidence';
async function launch(audio = '/tmp/vt/meeting.wav', extra = []) {
  return chromium.launch({ headless: true, args: [
    '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
    `--use-file-for-fake-audio-capture=${audio}`, '--autoplay-policy=no-user-gesture-required', ...extra] });
}
// instrument getUserMedia & track states
const INSTR = () => {
  window.__tracks = []; window.__gum = [];
  const orig = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async (c) => { const s = await orig(c); window.__gum.push(Date.now()); s.getTracks().forEach(t => window.__tracks.push(t)); return s; };
  if (navigator.mediaDevices.getDisplayMedia) {
    const od = navigator.mediaDevices.getDisplayMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getDisplayMedia = async (c) => { const s = await od(c); window.__gum.push(Date.now()); s.getTracks().forEach(t => window.__tracks.push(t)); return s; };
  }
  try { localStorage.setItem('rtmt.guideSeen', '1'); } catch {}
  window.__states = [];
  document.addEventListener('DOMContentLoaded', () => {
    const rec = () => window.__states.push({ s: document.body.dataset.state, t: Date.now(), notice: document.querySelector('#notice') && !document.querySelector('#notice').hidden ? document.querySelector('#notice').innerText : null });
    rec();
    new MutationObserver(rec).observe(document.body, { attributes: true, attributeFilter: ['data-state'] });
    const n = document.querySelector('#notice'); if (n) new MutationObserver(rec).observe(n, { attributes: true, childList: true, subtree: true, characterData: true });
  });
};
async function newPage(browser, viewport = { width: 1440, height: 900 }) {
  const ctx = await browser.newContext({ viewport, permissions: ['microphone'] });
  await ctx.addInitScript(INSTR);
  const page = await ctx.newPage();
  return { ctx, page };
}
async function snap(page) {
  return page.evaluate(() => ({
    t: Date.now(), state: document.body.dataset.state, status: document.querySelector('#status')?.innerText,
    noticeHidden: document.querySelector('#notice')?.hidden, notice: document.querySelector('#notice')?.innerText,
    noticeKind: document.querySelector('#notice')?.dataset.kind,
    states: window.__states, tracks: (window.__tracks||[]).map(t => t.kind + ':' + t.readyState), gum: (window.__gum||[]).length, gumAt: (window.__gum||[]).slice(-1)[0],
  }));
}
async function controls(page) {
  return {
    start: await page.getByRole('button', { name: '开始', exact: true }).isEnabled(),
    stop: await page.getByRole('button', { name: '停止', exact: true }).isEnabled(),
    mic: await page.getByRole('radio', { name: '麦克风' }).isEnabled(),
    sys: await page.getByRole('radio', { name: '系统声音' }).isEnabled(),
  };
}
async function captions(page) {
  return page.$$eval('#captions li.caption', els => els.map(e => ({ status: e.dataset.status, kind: e.dataset.kind, text: e.innerText })));
}
const fs = require('fs');
function save(name, obj) { let s = typeof obj === 'string' ? obj : JSON.stringify(obj, null, 2); s = s.replace(/Bearer(%20| )[A-Za-z0-9._%-]+/g, 'Bearer [REDACTED]'); fs.writeFileSync(`${EV}/${name}`, s); }
module.exports = { INSTR, launch, newPage, snap, controls, captions, save, URL, EV, sleep: ms => new Promise(r => setTimeout(r, ms)) };
