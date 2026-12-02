import { launch, openPage, shot, log, setLog, sleep, api, save, cleanup } from './h.mjs';
import { INIT, instrument, finals, start, stop } from './sp.mjs';
import { readFileSync } from 'node:fs';
setLog('speech-run1');
await cleanup(() => true);
const b = await launch('chromium', '/tmp/vt/en.wav');
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN', permissions: ['microphone'], acceptDownloads: true });
await ctx.addInitScript(INIT);
const page = await ctx.newPage(); instrument(page);
page.on('pageerror', (e) => log('pageerror', e.message));
await page.goto(process.env.AIDH_SERVICE_WEB_URL + '/'); await sleep(1500);
const guide = page.getByRole('dialog', { name: '使用引导' }); if (await guide.isVisible().catch(() => false)) await guide.getByRole('button', { name: '知道了' }).click();
// Phase 0: empty glossary
log('P0 glossary', JSON.stringify((await api('GET', '/api/glossary')).body.terms));
await start(page); log('P0 running');
await sleep(25000);
log('P0 finals', JSON.stringify(await finals(page)));
log('P0 ctx frames', JSON.stringify(page.__ctx));
await shot(page, 'AC11-P0-empty-glossary-running');
await stop(page);
const p0ctx = [...page.__ctx];
// Phase 1: with terms
for (const [s, t] of [['Apollo', '日神号'], ['Helix', '盘龙'], ['Kubernetes', 'Kubernetes']]) log('add', s, (await api('POST', '/api/glossary/terms', { source: s, target: t })).status);
await page.reload(); await sleep(1500);
page.__ctx.length = 0; page.__tr.length = 0;
if (await guide.isVisible().catch(() => false)) await guide.getByRole('button', { name: '知道了' }).click();
await start(page); const tStart1 = Date.now(); log('P1 running');
// open PiP
let pip = null;
try {
  const pr = ctx.waitForEvent('page', { timeout: 8000 }).catch(() => null);
  await page.getByRole('button', { name: '弹出字幕小窗' }).click();
  pip = await pr; log('PiP page event', !!pip);
} catch (e) { log('PiP error', e.message); }
log('PiP open (api)', await page.evaluate(() => !!window.documentPictureInPicture?.window));
await sleep(48000);
const before = await finals(page);
log('P1 finals before save', JSON.stringify(before));
await shot(page, 'AC4-main-before-modify');
// modify Apollo in panel while running
await page.getByRole('button', { name: '术语表', exact: true }).click(); await sleep(2000);
const row = (n) => page.locator('#glossary-panel').getByRole('row').filter({ has: page.getByRole('cell', { name: n, exact: true }) });
await row('Apollo').getByRole('button', { name: '修改' }).click();
await page.getByRole('textbox', { name: '希望的中文译法' }).fill('日神计划');
const beforeSave = await finals(page);
await page.getByRole('button', { name: '保存', exact: true }).click(); const tSave = Date.now();
await sleep(700);
log('P1 tSave', new Date(tSave).toISOString(), 'state', await page.evaluate(() => document.body.dataset.state));
log('toast', JSON.stringify(await page.getByRole('status').allInnerTexts()));
await shot(page, 'AC5-LF-002-modify-while-running');
// add a term for next start (AC11 / FR-031)
await page.getByRole('button', { name: '新增术语' }).click();
await page.getByRole('textbox', { name: '外语原文' }).fill('Zephyr'); await page.getByRole('textbox', { name: '希望的中文译法' }).fill('和风');
await page.getByRole('button', { name: '保存', exact: true }).click(); await sleep(1500);
await page.getByRole('button', { name: '关闭术语表' }).click();
await sleep(50000);
const after = await finals(page);
log('P1 finals after', JSON.stringify(after));
await shot(page, 'AC5-main-after-modify');
let pipTexts = null;
pipTexts = await page.evaluate(() => { const w = window.documentPictureInPicture?.window; if (!w) return null; return [...w.document.querySelectorAll('#pip-captions > li')].map((li) => ({ id: li.dataset.segmentId, status: li.dataset.status, text: li.textContent.trim(), deco: getComputedStyle(li).textDecorationLine, html: li.innerHTML.includes('<') })); });
log('PiP captions', JSON.stringify(pipTexts));
if (pip) { try { await pip.screenshot({ path: '/workspace/agent/repo/.ai-delivery/features/010-v1/evidence/AC9-pip-window.png' }); log('pip screenshot ok'); } catch (e) { log('pip screenshot fail', e.message); } }
const mainDeco = await page.evaluate(() => [...document.querySelectorAll('#captions > li[data-status="final"]')].map((li) => ({ text: li.textContent.trim(), childEls: li.querySelectorAll('*').length, deco: getComputedStyle(li).textDecorationLine, color: getComputedStyle(li).color })));
log('main caption markup', JSON.stringify(mainDeco));
await stop(page);
const finalList = await finals(page);
await shot(page, 'AC9-main-stopped');
const dl = page.waitForEvent('download');
await page.getByRole('button', { name: '导出字幕' }).click();
const d = await dl; const fp = '/workspace/agent/repo/.ai-delivery/features/010-v1/evidence/AC9-export-' + d.suggestedFilename(); await d.saveAs(fp);
log('export file', d.suggestedFilename());
const exp = readFileSync(fp, 'utf8'); log('export content', JSON.stringify(exp));
// second start: phrase list should include Zephyr
const nCtx = page.__ctx.length;
await start(page); await sleep(6000); await stop(page);
log('ctx frames', JSON.stringify(page.__ctx));
save('speech-run1-data.json', { tStart1, tSave, p0ctx, ctx1: page.__ctx.slice(0, nCtx), ctx2: page.__ctx.slice(nCtx), beforeSave, before, after, finalList, pipTexts, exportText: exp, mainDeco, translations: page.__tr, timeline: await page.evaluate(() => window.__tl) });
await b.close();
