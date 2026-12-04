// 20 simulated meetings x 10 min against public API (real chat-model), baseline 1 meeting 4 min, browser meetings during/after load.
const L = require('./lib');
const EVL = L.EV + '/load';
const H = { Origin: L.URL, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json' };
const SENT = [
 'We need to finalize the budget for the next quarter before the board meeting on Thursday afternoon.',
 'The engineering team has completed the migration of the payment service to the new cloud platform.',
 'Customer satisfaction scores improved significantly after we reduced the average response time last month.',
 'Please make sure that every regional manager submits the updated sales forecast by the end of this week.',
 'Our marketing campaign in Southeast Asia reached more than two million people in the first ten days.',
 'The security audit found three minor issues, and all of them will be fixed in the next release.',
 'We plan to open a new office in Singapore to support our growing customer base in the region.',
 'The product team will present the new mobile application design at the all hands meeting tomorrow.',
 'Shipping delays caused by the storm should be resolved within the next two or three business days.',
 'Let us schedule a follow up call with the supplier to discuss the revised delivery timeline and pricing.',
 'The training program for new employees has been extended from two weeks to three weeks this year.',
 'Revenue from subscription services grew by eighteen percent compared with the same period last year.',
];
const t0 = Date.now(); const rel = () => ((Date.now() - t0) / 1000).toFixed(1);
const recs = []; const tokens = []; const health = []; const browser = []; const partials = [];
const sleep = L.sleep;
async function token(meeting, phase) {
  const s = Date.now();
  try { const r = await fetch(L.URL + '/api/speech-token', { method: 'POST', headers: { Origin: L.URL, 'Sec-Fetch-Site': 'same-origin' } }); const j = await r.json().catch(() => ({})); tokens.push({ meeting, phase, status: r.status, ms: Date.now() - s, at: Date.now() - t0, keys: Object.keys(j).sort() }); return r.status; }
  catch (e) { tokens.push({ meeting, phase, status: 'neterr', err: String(e.cause?.code || e.message), at: Date.now() - t0 }); return 'neterr'; }
}
async function translate(kind, text, opts = {}) {
  const s = Date.now(); let first = null; let txt = ''; let end = null;
  const ac = new AbortController(); const hard = setTimeout(() => ac.abort(), 40000);
  try {
    const r = await fetch(L.URL + '/api/translations', { method: 'POST', headers: H, body: JSON.stringify({ kind, text, sourceLanguage: 'en-US', inputSource: 'microphone' }), signal: ac.signal });
    if (r.status !== 200) { await r.arrayBuffer().catch(() => {}); return { http: r.status, ms: Date.now() - s }; }
    const rd = r.body.getReader(); const dec = new TextDecoder(); let buf = '';
    while (true) {
      const { value, done } = await rd.read(); if (done) break;
      buf += dec.decode(value, { stream: true }); let i;
      while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); if (!line.trim()) continue; const m = JSON.parse(line);
        if (m.type === 'delta') { if (first === null) first = Date.now() - s; txt += m.text; if (opts.abortOnFirst) { ac.abort(); clearTimeout(hard); return { aborted: true, ttfd: first, ms: Date.now() - s }; } }
        else end = m; }
    }
  } catch (e) { if (opts.abortOnFirst && first !== null) return { aborted: true, ttfd: first }; clearTimeout(hard); return { neterr: String(e.cause?.code || e.name), ms: Date.now() - s, ttfd: first }; }
  clearTimeout(hard);
  return { end: end ? (end.type === 'done' ? 'done' : end.code) : 'noend', ttfd: first, ms: Date.now() - s, zh: /[一-鿿]/.test(txt), sample: txt.slice(0, 40) };
}
const RETRY = new Set(['upstream_unavailable', 'upstream_throttled', 'timeout']);
async function finalWithRetry(meeting, phase, idx, text) {
  const at = Date.now() - t0; let r = await translate('final', text); let attempts = 1; const first = r;
  const retryable = r.neterr || (r.http && r.http >= 500) || r.http === 429 || RETRY.has(r.end);
  if (retryable) { await sleep(1000); r = await translate('final', text); attempts = 2; }
  const ok = r.end === 'done' && r.zh;
  recs.push({ meeting, phase, idx, at, attempts, ok, firstAttempt: { end: first.end, http: first.http, neterr: first.neterr, ttfd: first.ttfd, ms: first.ms }, final: { end: r.end, http: r.http, neterr: r.neterr, ttfd: r.ttfd, ms: r.ms }, sample: idx < 2 && meeting < 2 ? r.sample : undefined });
}
async function meeting(id, phase, durMs, periodMs, offsetMs) {
  await sleep(offsetMs);
  const st = await token(id, phase); if (st !== 200) return;
  const start = Date.now(); let n = 0; let lastTok = Date.now();
  while (Date.now() - start < durMs) {
    const text = SENT[(id + n) % SENT.length];
    if (n % 4 === 3) { const half = text.split(' ').slice(0, 8).join(' '); const p = await translate('partial', half, { abortOnFirst: true }); partials.push({ meeting: id, phase, ...p, at: Date.now() - t0 }); }
    finalWithRetry(id, phase, n, text);
    n++;
    if (Date.now() - lastTok > 240000) { token(id, phase + '-refresh'); lastTok = Date.now(); }
    const next = start + n * periodMs; const w = next - Date.now(); if (w > 0) await sleep(w);
  }
}
async function browserMeeting(label, width) {
  const rec = { label, width, at: Date.now() - t0 };
  try {
    const b = await L.launch(); const { page } = await L.newPage(b, { width, height: width > 500 ? 900 : 844 });
    await page.goto(L.URL); await page.waitForTimeout(800);
    const c = Date.now();
    await page.getByRole('button', { name: '开始', exact: true }).click();
    await page.waitForFunction(() => document.body.dataset.state !== 'starting' && document.body.dataset.state !== 'idle', null, { timeout: 40000 }).catch(() => {});
    rec.stateAfterStart = await page.evaluate(() => document.body.dataset.state); rec.msToRunning = Date.now() - c;
    await page.waitForFunction(() => [...document.querySelectorAll('#captions li.caption[data-status="final"]')].filter(e => /[一-鿿]/.test(e.innerText)).length >= 2, null, { timeout: 90000 }).catch(() => {});
    rec.msToTwoFinals = Date.now() - c;
    const s = await L.snap(page);
    rec.state = s.state; rec.status = s.status; rec.noticeEverShown = s.states.some(x => x.notice); rec.captions = await L.captions(page);
    rec.queueWords = await page.evaluate(() => /排队|等待|会议过多|稍后/.test(document.body.innerText));
    rec.hScroll = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    await page.screenshot({ path: `${EVL}/browser-${label}-${width}.png` });
    await page.getByRole('button', { name: '停止', exact: true }).click(); await page.waitForTimeout(500);
    rec.afterStop = (await L.snap(page)).state; rec.tracks = (await L.snap(page)).tracks;
    await b.close();
  } catch (e) { rec.error = e.message; }
  rec.end = Date.now() - t0; browser.push(rec); console.log('browser', JSON.stringify(rec).slice(0, 400));
}
function dump() { L.save('load/raw.json', { startedAt: new Date(t0).toISOString(), recs, partials, tokens, health, browser }); }
(async () => {
  let hOn = true;
  (async () => { while (hOn) { const s = Date.now(); try { const r = await fetch(L.URL + '/healthz'); health.push({ at: s - t0, status: r.status, ms: Date.now() - s }); } catch (e) { health.push({ at: s - t0, status: 'neterr' }); } await sleep(10000); } })();
  const dumper = setInterval(dump, 30000);
  console.log('baseline start', rel());
  const BASE_T = Date.now() - t0;
  await meeting(100, 'baseline', 240000, 5000, 0);
  await sleep(25000); // let last finals finish
  const LOAD_T = Date.now() - t0; console.log('load start', rel());
  const ms = []; for (let i = 0; i < 20; i++) ms.push(meeting(i, 'load', 600000, 60000, i * 3000));
  const b1 = sleep(240000).then(() => browserMeeting('during', 1440));
  const b2 = sleep(390000).then(() => browserMeeting('during', 390));
  await Promise.all(ms); await b1; await b2;
  await sleep(25000);
  const LOAD_END = Date.now() - t0; console.log('load end', rel());
  await browserMeeting('after', 1440);
  hOn = false; clearInterval(dumper);
  L.save('load/raw.json', { startedAt: new Date(t0).toISOString(), BASE_T, LOAD_T, LOAD_END, recs, partials, tokens, health, browser });
  console.log('done', rel());
})();
