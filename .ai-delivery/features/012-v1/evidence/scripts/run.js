const { chromium } = require('/usr/lib/node_modules/playwright');
const fs = require('fs'); const path = require('path');
const cfg = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const URL = process.env.AIDH_SERVICE_WEB_URL;
const OUT = cfg.out; fs.mkdirSync(OUT, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = (...a) => { const s = `[${new Date().toISOString()}] ` + a.join(' '); console.log(s); fs.appendFileSync(path.join(OUT, 'steps.log'), s + '\n'); };
const AUDIO = cfg.audio || '/tmp/vt/meeting.wav';
let result0, firstFail;
(async () => {
  const args = ['--autoplay-policy=no-user-gesture-required'];
  if (cfg.source !== 'system') args.push('--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${AUDIO}%noloop`);
  else args.push('--auto-select-tab-capture-source-by-title=RTMTPLAYER');
  const browser = await chromium.launch({ headless: false, args });
  const context = await browser.newContext({ viewport: cfg.viewport || { width: 1440, height: 900 }, acceptDownloads: true, permissions: ['microphone'] });
  await context.addInitScript({ content: `window.__VT_RULES = ${JSON.stringify(cfg.rules || {})};\n` + fs.readFileSync('/tmp/vt/inject.js', 'utf8') });
  let player;
  if (cfg.source === 'system') { player = await context.newPage(); await player.goto('http://localhost:8765/player.html'); }
  const page = await context.newPage();
  page.on('response', r => { if (r.status() >= 400) log('http', r.status(), r.url()); });
  page.on('console', m => { if (m.type() === 'error') log('console.error', m.text()); });
  await page.goto(URL);
  const guide = page.getByRole('button', { name: '知道了' });
  if (await guide.isVisible().catch(() => false)) await guide.click();
  const shot = async (p, name) => { await p.screenshot({ path: path.join(OUT, name + '.png') }); log('screenshot', name); };
  await shot(page, '00-initial');
  result0 = await page.evaluate(() => { const h = document.getElementById('export-hint'); return { hidden: h.hidden, visible: !!h.offsetParent, text: h.textContent.trim(), disabled: document.getElementById('export-button').disabled }; });
  log('initial export hint', JSON.stringify(result0));
  if (cfg.size && cfg.size !== 'm') { await page.click('#display-button'); await page.locator(`input[name=caption-size][value=${cfg.size}]`).check({ force: true }); await page.keyboard.press('Escape'); }
  let pip = null;
  const openPip = async () => {
    const [p] = await Promise.all([context.waitForEvent('page'), page.click('#pip-button')]);
    await p.setViewportSize({ width: 560, height: 260 }); await sleep(500); pip = p;
    if (cfg.pipFollow) await p.evaluate(() => { const ol = document.getElementById('pip-captions'); window.__follow = []; const chk = () => { const items = [...ol.children].filter(li => li.textContent.trim()); const last = items[items.length - 1]; if (!last) return; const r = last.getBoundingClientRect(); const s = document.querySelector('.pip-scroll').getBoundingClientRect(); const top = Math.max(s.top, 0), bot = Math.min(s.bottom, innerHeight); window.__follow.push({ at: Date.now(), n: items.length, vis: r.top >= top - 1 && r.bottom <= bot + 1, lastH: Math.round(r.height), scH: Math.round(bot - top), overflow: document.querySelector('.pip-scroll').scrollHeight - document.querySelector('.pip-scroll').clientHeight }); }; new MutationObserver(() => requestAnimationFrame(chk)).observe(ol, { subtree: true, childList: true, characterData: true, attributes: true }); });
    log('pip opened', JSON.stringify(await p.evaluate(() => ({ w: innerWidth, h: innerHeight, narrow: matchMedia('(max-width: 1099.98px)').matches }))));
  };
  if (cfg.pip === 'before') await openPip();
  if (cfg.source === 'system') await page.check('#source-system');
  const t0 = Date.now();
  await page.click('#start-button');
  await page.waitForFunction(() => document.body.dataset.state === 'running', null, { timeout: 30000 });
  log('running');
  if (cfg.source === 'system') { await player.evaluate(() => document.getElementById('a').play()); log('player started'); await page.bringToFront(); }
  const nFail = Object.values(cfg.rules || {}).filter(v => v !== 'hangul').length;
  if (nFail) {
    await page.waitForSelector('#captions > li.caption[data-status="failed"]', { timeout: 90000 });
    log('first failed caption appeared');
    await shot(page, '01-first-failed');
    firstFail = await page.evaluate(() => { const h = document.getElementById('export-hint'); return { finals: document.querySelectorAll('#captions li[data-status=final]:not([data-kind])').length, failed: document.querySelectorAll('#captions li[data-status=failed]').length, hintHidden: h.hidden, hintVisible: !!h.offsetParent, disabled: document.getElementById('export-button').disabled }; });
    log('at first failed', JSON.stringify(firstFail));
    if (cfg.exportAtFirstFail) { const [d] = await Promise.all([page.waitForEvent('download', { timeout: 10000 }), page.click('#export-button')]); const f = path.join(OUT, 'export-at-first-fail.txt'); await d.saveAs(f); log('exported at first fail', d.suggestedFilename()); }
    if (cfg.pip === 'afterFail') { await openPip(); await shot(pip, '01b-pip-after-open'); }
  }
  // wait until audio over + 30s, or state leaves running
  const total = (cfg.audioSeconds || 58) * 1000 + 30000;
  while (Date.now() - t0 < total) { const st = await page.evaluate(() => document.body.dataset.state); if (st !== 'running') { log('state changed to', st); break; } await sleep(1000); }
  await sleep(1500);
  const dumpItems = (p, sel) => p.evaluate(sel => [...document.querySelectorAll(sel + ' > li')].map(li => ({ id: li.dataset.segmentId, status: li.dataset.status, kind: li.dataset.kind || '', text: li.textContent, label: li.querySelector('.caption-failed-label')?.textContent ?? null, source: li.querySelector('.caption-failed-source')?.textContent ?? null, lang: li.querySelector('.caption-failed-source')?.getAttribute('lang') ?? null })), sel);
  const state1 = await page.evaluate(() => ({ state: document.body.dataset.state, status: document.getElementById('status').textContent, notice: (() => { const n = document.getElementById('notice'); return n ? { hidden: n.hidden, text: n.textContent.trim() } : null; })() }));
  log('state', JSON.stringify(state1));
  const styles = await page.evaluate(() => {
    const s = el => { if (!el) return null; const c = getComputedStyle(el); return { fontSize: c.fontSize, color: c.color, borderLeft: c.borderLeftStyle + ' ' + c.borderLeftWidth + ' ' + c.borderLeftColor, rects: el.getClientRects().length }; };
    const f = document.querySelector('#captions li[data-status=failed]');
    return { failed: s(f), failedLabel: s(f?.querySelector('.caption-failed-label')), failedLabelBg: f ? getComputedStyle(f.querySelector('.caption-failed-label')).backgroundColor : null, failedSource: s(f?.querySelector('.caption-failed-source')), final: s(document.querySelector('#captions li[data-status=final]:not([data-kind])')), notice: s(document.querySelector('#captions li[data-kind=notice]')),
      scroll: (() => { const e = document.querySelector('.caption-scroll'); return { sw: e.scrollWidth, cw: e.clientWidth, sh: e.scrollHeight, ch: e.clientHeight }; })(), docOverflowX: document.documentElement.scrollWidth - innerWidth, bodyText: document.body.innerText.match(/原型控制|素材第|待定/g) };
  });
  const result = { initialHint: result0, firstFail, cfg, state1, styles, main: await dumpItems(page, '#captions') };
  if (pip && cfg.pipFollow) { result.follow = await pip.evaluate(() => window.__follow); }
  if (pip) { await shot(pip, '02-pip-end'); result.pip = await dumpItems(pip, '#pip-captions'); result.pipStyles = await pip.evaluate(() => { const f = document.querySelector('#pip-captions li[data-status=failed]'); const c = f && getComputedStyle(f); const e = document.querySelector('.pip-scroll'); return { failed: c && { fontSize: c.fontSize, color: c.color, border: c.borderLeftStyle + ' ' + c.borderLeftColor }, label: f && getComputedStyle(f.querySelector('.caption-failed-label')).color, scroll: e && { sw: e.scrollWidth, cw: e.clientWidth }, exportCtl: !!document.querySelector('button, #export-button'), text: document.body.innerText.slice(0, 2000) }; }); }
  await shot(page, '03-main-end');
  const doExport = async (name) => {
    const btn = page.locator('#export-button');
    const [d] = await Promise.all([page.waitForEvent('download', { timeout: 10000 }), btn.click()]);
    const f = path.join(OUT, name + '.txt'); await d.saveAs(f); log('exported', name, d.suggestedFilename()); return { file: f, name: d.suggestedFilename(), text: fs.readFileSync(f, 'utf8') };
  };
  if (cfg.exportDuringRun && state1.state === 'running') result.exportRunning = await doExport('export-running');
  if (state1.state === 'running') { await page.click('#stop-button'); await page.waitForFunction(() => document.body.dataset.state !== 'running'); log('stopped'); }
  result.afterStop = { state: await page.evaluate(() => document.body.dataset.state + ' / ' + document.getElementById('status').textContent), main: await dumpItems(page, '#captions') };
  await shot(page, '04-after-stop');
  // scroll back up to the first failed caption with wheel
  const sc = page.locator('.caption-scroll'); const box = await sc.boundingBox();
  if (box) {
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    let seen = false;
    for (let i = 0; i < 60 && !seen; i++) {
      seen = await page.evaluate(() => { const f = document.querySelector('#captions li[data-status=failed]'); if (!f) return false; const r = f.getBoundingClientRect(); const s = document.querySelector('.caption-scroll').getBoundingClientRect(); return r.top >= Math.max(s.top, 0) - 1 && r.bottom <= Math.min(s.bottom, innerHeight) + 1; });
      if (!seen) { await page.mouse.wheel(0, -120); await sleep(150); }
    }
    result.scrollBackSeen = seen; log('scrolled back, failed caption fully visible =', seen);
    await shot(page, '05-scrolled-back');
  }
  if (cfg.export !== false) result.exportAfter = await doExport('export-after-stop');
  if (pip) { result.pipAfterStop = await dumpItems(pip, '#pip-captions'); await shot(pip, '06-pip-after-stop');
    const has = await pip.evaluate(() => { const f = document.querySelector('#pip-captions li[data-status=failed]'); if (f) f.scrollIntoView({ block: 'center' }); return !!f; });
    if (has) { await sleep(300); await shot(pip, '07-pip-failed-scrolled'); } }
  result.hintAtEnd = await page.evaluate(() => { const h = document.getElementById('export-hint'); return { hidden: h.hidden, visible: !!h.offsetParent, text: h.textContent.trim(), disabled: document.getElementById('export-button').disabled }; });
  if (cfg.restart) {
    await page.click('#start-button'); await page.waitForFunction(() => document.body.dataset.state === 'running', null, { timeout: 30000 }); log('restarted, running');
    await sleep(8000); result.afterRestart = await dumpItems(page, '#captions'); await page.evaluate(() => { const f = document.querySelector('#captions li[data-status=failed]'); f && f.scrollIntoView({ block: 'center' }); }); await sleep(300); await shot(page, '08-after-restart');
    await page.click('#stop-button'); log('stopped again');
  }
  const vt = await page.evaluate(() => window.__vt);
  result.requests = vt.log; fs.writeFileSync(path.join(OUT, 'timeline.json'), JSON.stringify(vt.timeline));
  fs.writeFileSync(path.join(OUT, 'result.json'), JSON.stringify(result, null, 1));
  log('done');
  await browser.close();
})().catch(e => { log('ERROR', e.stack); process.exit(1); });
