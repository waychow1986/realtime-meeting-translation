const L = require('./lib');
(async () => {
  const b = await L.launch();
  for (const vp of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    const { page } = await L.newPage(b, vp);
    await page.goto(L.URL); await page.waitForTimeout(1500);
    await page.screenshot({ path: `/tmp/vt/idle-${vp.width}.png` });
    console.log(vp.width, JSON.stringify(await L.snap(page)), JSON.stringify(await L.controls(page)));
  }
  await b.close();
})();
