// usage: node sf.js <scenario> [width]
const L = require('./lib');
const sc = process.argv[2]; const W = +(process.argv[3] || 1440);
const STT = (process.env.AIDH_DEP_SPEECH_STT_HOST || '').replace(/:443$/, '');
const tag = `${sc}-${W}`;
const log = []; const P = (k, v) => { log.push({ k, v, at: new Date().toISOString() }); console.log(k, JSON.stringify(v)); };
(async () => {
  let extra = [];
  if (sc === 'wshang') extra = [`--host-resolver-rules=MAP ${STT} 10.255.255.1`];
  if (sc === 'wsrefused') extra = [`--host-resolver-rules=MAP ${STT} 127.0.0.1`];
  const b = await L.launch(undefined, extra);
  const { ctx, page } = await L.newPage(b, { width: W, height: W > 500 ? 900 : 844 });
  page.on('console', m => { if (m.type() === 'error') P('console.error', m.text().slice(0, 200)); });
  const tokenResponses = [];
  page.on('response', async r => { if (r.url().includes('/api/speech-token')) { tokenResponses.push({ status: r.status(), at: Date.now() }); } });
  let held = [];
  let mode = sc;
  const tokenRoute = async route => {
    if (mode === 'token502' ) return route.fulfill({ status: 502, contentType: 'application/json', body: '{"error":"upstream_unavailable"}' });
    if (mode === 'token500' ) return route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"internal_error"}' });
    if (mode === 'token403' ) return route.fulfill({ status: 403, contentType: 'application/json', body: '{"error":"forbidden_origin"}' });
    if (mode === 'token429' ) return route.fulfill({ status: 429, contentType: 'application/json', headers: { 'Retry-After': '30' }, body: '{"error":"rate_limited"}' });
    if (mode === 'tokenbad' ) return route.fulfill({ status: 200, contentType: 'application/json', body: '{"hello":1}' });
    if (mode === 'tokenabort' ) return route.abort('connectionrefused');
    if (['hang', 'stop', 'late', 'recover', 'hang-sys'].includes(mode)) { held.push(route); return; }
    return route.continue();
  };
  await page.route('**/api/speech-token', tokenRoute);
  if (sc === 'wsclose' || sc === 'wsrecover') {
    globalThis.wsBlock = true;
    await page.routeWebSocket(u => u.hostname === STT, ws => { if (globalThis.wsBlock) { P('ws.blocked', ws.url().split('?')[0]); ws.close({ code: 1011, reason: 'test' }); } else ws.connectToServer(); });
  }
  await page.goto(L.URL); await page.waitForTimeout(1000);
  if (sc === 'hang-sys') await page.getByRole('radio', { name: '系统声音' }).check();
  const clickAt = Date.now();
  await page.getByRole('button', { name: '开始', exact: true }).click();
  await page.waitForTimeout(1500);
  P('starting', await L.snap(page)); P('controls.starting', await L.controls(page));
  await page.screenshot({ path: `${L.EV}/${tag}-starting.png` });
  if (sc === 'stop') {
    await page.waitForTimeout(3000);
    await page.getByRole('button', { name: '停止', exact: true }).click();
    await page.waitForTimeout(500);
    P('afterStop', await L.snap(page));
    await page.waitForTimeout(32000);
    const s = await L.snap(page); P('after32s', s); P('controls', await L.controls(page));
    await page.screenshot({ path: `${L.EV}/${tag}-after32s.png` });
  } else {
    await page.waitForFunction(() => ['error', 'running', 'stopped'].includes(document.body.dataset.state), null, { timeout: 60000 }).catch(() => {});
    const s = await L.snap(page);
    const gumAt = s.gumAt; const errAt = (s.states.find(x => x.s === 'error') || {}).t;
    P('result', { state: s.state, status: s.status, notice: s.notice, noticeHidden: s.noticeHidden, tracks: s.tracks, msFromClick: errAt && errAt - clickAt, msFromCapture: errAt && gumAt && errAt - gumAt });
    P('controls', await L.controls(page));
    P('stateTimeline', s.states.map(x => ({ ...x, rel: x.t - clickAt })));
    await page.screenshot({ path: `${L.EV}/${tag}-result.png` });
    if (sc === 'late') {
      const gum0 = s.gum;
      for (const r of held) await r.continue().catch(e => P('continueErr', e.message));
      held = [];
      await page.waitForTimeout(10000);
      const s2 = await L.snap(page); P('after-late-10s', { state: s2.state, notice: s2.notice, gumBefore: gum0, gumAfter: s2.gum, tracks: s2.tracks, tokenResponses });
      await page.screenshot({ path: `${L.EV}/${tag}-after-late.png` });
    }
    if (sc === 'recover' || sc === 'wsrecover') {
      mode = 'normal'; globalThis.wsBlock = false;
      const t1 = Date.now();
      await page.getByRole('button', { name: '开始', exact: true }).click();
      await page.waitForTimeout(300);
      P('restart.snap', await L.snap(page));
      await page.waitForFunction(() => document.body.dataset.state === 'running', null, { timeout: 60000 }).catch(() => {});
      P('restart.running', { ms: Date.now() - t1, ...(await L.snap(page)) });
      await page.waitForFunction(() => [...document.querySelectorAll('#captions li.caption[data-status="final"]')].some(e => /[一-鿿]/.test(e.innerText)), null, { timeout: 90000 }).catch(() => {});
      P('restart.final', { ms: Date.now() - t1 });
      P('captions', await L.captions(page));
      const s3 = await L.snap(page); P('restart.state', { state: s3.state, status: s3.status, noticeHidden: s3.noticeHidden, timeline: s3.states.map(x => ({ s: x.s, rel: x.t - t1, notice: x.notice })) });
      await page.screenshot({ path: `${L.EV}/${tag}-restart.png` });
      await page.getByRole('button', { name: '停止', exact: true }).click().catch(() => {});
    }
  }
  P('tokenResponses', tokenResponses.map(r => ({ status: r.status, rel: r.at - clickAt })));
  L.save(`${tag}.json`, log);
  await b.close();
})();
