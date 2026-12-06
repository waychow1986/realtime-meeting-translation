const L = require('./lib');
(async () => { const b = await L.launch(); const out = {};
 for (const w of [390, 1440]) { const { page } = await L.newPage(b, { width: w, height: w > 500 ? 900 : 844 });
  await page.route('**/api/speech-token', r => r.fulfill({ status: 502, contentType: 'application/json', body: '{"error":"upstream_unavailable"}' }));
  await page.goto(L.URL); await page.waitForTimeout(600); await page.getByRole('button', { name: '开始', exact: true }).click(); await page.waitForTimeout(1000);
  out[w] = await page.evaluate(() => { const n = document.querySelector('#notice'); const r = n.getBoundingClientRect(); return { state: document.body.dataset.state, scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth, notice: { role: n.getAttribute('role'), kind: n.dataset.kind, left: r.left, right: r.right, top: r.top, bottom: r.bottom, color: getComputedStyle(n).color, bg: getComputedStyle(n).backgroundColor }, statusIcon: document.querySelector('#status-icon')?.textContent ?? null, statusBox: document.querySelector('#status')?.parentElement?.innerText } });
 }
 console.log(JSON.stringify(out, null, 1)); L.save('layout-error-state.json', out); await b.close(); })();
