const L = require('./lib');
(async () => {
  const b = await L.launch(); const { page } = await L.newPage(b); const out = [];
  await page.route('**/api/translations', async route => {
    const body = route.request().postDataJSON();
    if (body.kind === 'final' && /revenue/i.test(body.text)) { out.push({ k: 'injected-timeout', kind: body.kind }); return route.fulfill({ status: 200, contentType: 'application/x-ndjson', body: '{"type":"error","code":"timeout"}\n' }); }
    return route.continue();
  });
  await page.goto(L.URL); await page.waitForTimeout(800);
  await page.getByRole('button', { name: '开始', exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll('#captions li.caption[data-status="final"]').length >= 2 && document.querySelector('#captions li.caption[data-status="failed"]'), null, { timeout: 90000 }).catch(() => {});
  out.push({ k: 'captions', v: await L.captions(page) });
  out.push({ k: 'failedHtml', v: await page.$eval('#captions li.caption[data-status="failed"]', e => e.innerHTML).catch(() => null) });
  out.push({ k: 'state', v: (await L.snap(page)).state });
  await page.screenshot({ path: `${L.EV}/lf7-failed-sentence-1440.png` });
  await page.getByRole('button', { name: '停止', exact: true }).click();
  console.log(JSON.stringify(out, null, 1)); L.save('lf7-failed-sentence.json', out); await b.close();
})();
