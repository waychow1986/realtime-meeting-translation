// shared helpers for speech runs
import { sleep, log } from './h.mjs';
export const INIT = () => {
  window.__tl = [];
  const rec = () => {
    const ol = document.querySelector('#captions'); if (!ol) return setTimeout(rec, 200);
    const snap = () => { for (const li of ol.querySelectorAll('li')) { const k = li.dataset.segmentId + '|' + li.dataset.status + '|' + li.textContent; if (!window.__seen) window.__seen = new Set(); if (!window.__seen.has(k)) { window.__seen.add(k); window.__tl.push({ t: Date.now(), id: li.dataset.segmentId, status: li.dataset.status, text: li.textContent.trim() }); } } };
    new MutationObserver(snap).observe(ol, { childList: true, subtree: true, characterData: true, attributes: true });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', rec); else rec();
};
export function instrument(page, tag) {
  page.__ctx = []; page.__tr = [];
  page.on('websocket', (ws) => ws.on('framesent', (f) => {
    const s = typeof f.payload === 'string' ? f.payload : f.payload.toString('utf8');
    if (/path:\s*speech\.context/i.test(s)) {
      const body = s.slice(s.indexOf('{'));
      let phrases = null; try { const j = JSON.parse(body); const groups = j?.dgi?.groups || []; phrases = groups.flatMap((g) => (g.items || []).map((i) => i.text)); page.__ctx.push({ t: Date.now(), hasDgi: !!j.dgi, phrases, dgiGroupTypes: groups.map((g) => g.type) }); } catch (e) { page.__ctx.push({ t: Date.now(), parseError: String(e) }); }
    }
  }));
  page.on('request', (r) => { if (r.url().includes('/api/translations')) { try { const b = JSON.parse(r.postData()); page.__tr.push({ t: Date.now(), kind: b.kind, retranslate: b.retranslate, sourceLanguage: b.sourceLanguage, text: b.text }); } catch {} } });
}
export async function finals(page) {
  return page.evaluate(() => [...document.querySelectorAll('#captions > li')].map((li) => ({ id: li.dataset.segmentId, status: li.dataset.status, text: li.textContent.trim() })).filter((x) => x.status === 'final'));
}
export async function start(page) {
  await page.getByRole('button', { name: '开始' }).click();
  for (let i = 0; i < 60; i++) { if ((await page.evaluate(() => document.body.dataset.state)) === 'running') return true; await sleep(500); }
  log('start: not running, state', await page.evaluate(() => document.body.dataset.state)); return false;
}
export async function stop(page) { await page.getByRole('button', { name: '停止' }).click(); await sleep(1500); }
