const L = require('./lib');
const H = { Origin: L.URL, 'Sec-Fetch-Site': 'same-origin' };
const tok = () => fetch(L.URL + '/api/speech-token', { method: 'POST', headers: H }).then(async r => { await r.arrayBuffer(); return r.status; }).catch(e => 'neterr');
(async () => {
  const out = []; const counts = {};
  for (let i = 0; i < 130; i++) { const s = await tok(); counts[s] = (counts[s] || 0) + 1; }
  out.push({ k: 'drain', v: counts });
  let keep = true; const kc = {};
  (async () => { while (keep) { const s = await tok(); kc[s] = (kc[s] || 0) + 1; await L.sleep(50); } })();
  const b = await L.launch(); const { page } = await L.newPage(b);
  const tr = []; page.on('response', r => { if (r.url().endsWith('/api/speech-token')) tr.push({ status: r.status(), retryAfter: r.headers()['retry-after'] }); });
  await page.goto(L.URL); await page.waitForTimeout(800);
  await page.getByRole('button', { name: '开始', exact: true }).click();
  await page.waitForFunction(() => ['error', 'running'].includes(document.body.dataset.state), null, { timeout: 40000 }).catch(() => {});
  keep = false;
  const s = await L.snap(page);
  out.push({ k: 'result', v: { state: s.state, status: s.status, notice: s.notice, tracks: s.tracks, browserTokenResponses: tr, controls: await L.controls(page) } });
  out.push({ k: 'backgroundStatuses', v: kc });
  await page.screenshot({ path: `${L.EV}/real429-1440-result.png` });
  console.log(JSON.stringify(out, null, 1)); L.save('real429-1440.json', out); await b.close();
})();
