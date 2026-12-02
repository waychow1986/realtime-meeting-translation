import { launch, openPage, shot, log, setLog, sleep, api, save, cleanup, hscroll } from './h.mjs';
setLog('ui3');
await cleanup(() => true); // only test data exists (verified empty at start)
const cr = await launch(), ff = await launch('firefox');
// ---- AC6 / AC12: chromium context A edits via UI; Firefox (fresh profile) sees same, edits; fresh chromium context sees
const A = await openPage(cr);
await A.getByRole('button', { name: '术语表' }).click(); await sleep(2000);
await A.getByRole('button', { name: '新增第一条术语' }).click();
await A.getByRole('textbox', { name: '外语原文' }).fill('GLV-Nimbus'); await A.getByRole('textbox', { name: '希望的中文译法' }).fill('云雀');
await A.getByRole('button', { name: '保存', exact: true }).click(); await sleep(1500);
for (const [s, t] of [['GLV-Kestrel', '红隼'], ['GLV-Drop', '待删']]) { await A.getByRole('button', { name: '新增术语' }).click(); await A.getByRole('textbox', { name: '外语原文' }).fill(s); await A.getByRole('textbox', { name: '希望的中文译法' }).fill(t); await A.getByRole('button', { name: '保存', exact: true }).click(); await sleep(1500); }
const rowOf = (P, n) => P.locator('#glossary-panel').getByRole('row').filter({ has: P.getByRole('cell', { name: n, exact: true }) });
await rowOf(A, 'GLV-Kestrel').getByRole('button', { name: '修改' }).click(); await A.getByRole('textbox', { name: '希望的中文译法' }).fill('红隼平台'); await A.getByRole('button', { name: '保存', exact: true }).click(); await sleep(1500);
await rowOf(A, 'GLV-Drop').getByRole('button', { name: '删除' }).click(); await A.getByRole('dialog', { name: '删除这条术语？' }).getByRole('button', { name: '删除' }).click(); await sleep(1500);
const rowsA = await A.locator('#glossary-panel').getByRole('row').allInnerTexts();
log('AC6 A (chromium) rows:', JSON.stringify(rowsA));
await shot(A, 'AC6-chromium-A-after-edits');
const F = await openPage(ff);
log('Firefox UA:', await F.evaluate(() => navigator.userAgent), 'localStorage keys:', await F.evaluate(() => Object.keys(localStorage).length));
await F.getByRole('button', { name: '术语表' }).click(); await sleep(2500);
const rowsF = await F.locator('#glossary-panel').getByRole('row').allInnerTexts();
log('AC6 Firefox rows:', JSON.stringify(rowsF), 'same=', JSON.stringify(rowsF) === JSON.stringify(rowsA));
await shot(F, 'AC6-AC12-firefox-sees-same');
// Firefox edits (AC12 another browser, no login)
await rowOf(F, 'GLV-Nimbus').getByRole('button', { name: '修改' }).click(); await F.getByRole('textbox', { name: '希望的中文译法' }).fill('云雀二号'); await F.getByRole('button', { name: '保存', exact: true }).click(); await sleep(1500);
await F.getByRole('button', { name: '新增术语' }).click(); await F.getByRole('textbox', { name: '外语原文' }).fill('GLV-FromFirefox'); await F.getByRole('textbox', { name: '希望的中文译法' }).fill('火狐新增'); await F.getByRole('button', { name: '保存', exact: true }).click(); await sleep(1500);
await rowOf(F, 'GLV-Kestrel').getByRole('button', { name: '删除' }).click(); await F.getByRole('dialog', { name: '删除这条术语？' }).getByRole('button', { name: '删除' }).click(); await sleep(1500);
await shot(F, 'AC12-firefox-edited');
log('AC12 cookies in firefox ctx:', JSON.stringify(await F.context().cookies()));
// A: before refresh still old (assumption 5), then 刷新
log('A rows before refresh:', JSON.stringify(await A.locator('#glossary-panel').getByRole('row').allInnerTexts()));
await A.getByRole('button', { name: '刷新' }).click(); await sleep(2000);
log('A rows after refresh:', JSON.stringify(await A.locator('#glossary-panel').getByRole('row').allInnerTexts()), 'status:', JSON.stringify(await A.getByRole('status').allInnerTexts()));
await shot(A, 'AC6-chromium-A-after-refresh');
// fresh chromium context = cleared browser data; and reload of A
const C = await openPage(cr);
await C.getByRole('button', { name: '术语表' }).click(); await sleep(2000);
log('AC6 fresh chromium context rows:', JSON.stringify(await C.locator('#glossary-panel').getByRole('row').allInnerTexts()));
await shot(C, 'AC6-fresh-context');
await A.evaluate(() => { localStorage.clear(); sessionStorage.clear(); }); await A.context().clearCookies(); await A.reload(); await sleep(1500);
const g = A.getByRole('dialog', { name: '使用引导' }); if (await g.isVisible().catch(() => false)) await g.getByRole('button', { name: '知道了' }).click();
await A.getByRole('button', { name: '术语表' }).click(); await sleep(2000);
log('AC6 A after clearing storage + reload rows:', JSON.stringify(await A.locator('#glossary-panel').getByRole('row').allInnerTexts()));
await shot(A, 'AC6-cleared-data-reload');
save('AC6-api.json', await api('GET', '/api/glossary'));
// ---- XSS-ish text
await api('POST', '/api/glossary/terms', { source: 'GLV-<b>x</b>', target: '<img src=x onerror=alert(1)>' });
await C.getByRole('button', { name: '刷新' }).click(); await sleep(1500);
log('html-ish rendered as text:', JSON.stringify(await rowOf(C, 'GLV-<b>x</b>').allInnerTexts()), 'img count in panel:', await C.locator('#glossary-panel img').count());
// ---- LF-008 load failure + retry
const L = await openPage(cr);
let fail = true;
await L.route('**/api/glossary**', (r) => (fail ? r.abort() : r.continue()));
await L.getByRole('button', { name: '术语表' }).click(); await sleep(2500);
log('LF-008 panel:', (await L.locator('#glossary-panel').innerText()).replace(/\n+/g, ' | '));
await shot(L, 'LF-008-load-failed');
await L.getByRole('button', { name: '重试' }).click(); await sleep(1500);
log('LF-008 retry still failing:', JSON.stringify(await L.getByRole('status').allInnerTexts()), JSON.stringify(await L.getByRole('alert').allInnerTexts()));
fail = false;
await L.getByRole('button', { name: '重试' }).click(); await sleep(2000);
log('LF-008 retry ok rows:', (await L.locator('#glossary-panel').getByRole('row').count()));
await shot(L, 'LF-008-retry-ok');
// save failure
fail = true;
await L.getByRole('button', { name: '新增术语' }).click(); await L.getByRole('textbox', { name: '外语原文' }).fill('GLV-SaveFail'); await L.getByRole('textbox', { name: '希望的中文译法' }).fill('保存失败');
await L.getByRole('button', { name: '保存', exact: true }).click(); await sleep(1500);
log('save fail alerts:', JSON.stringify(await L.getByRole('alert').allInnerTexts()), 'kept:', await L.getByRole('textbox', { name: '外语原文' }).inputValue());
await shot(L, 'obs-save-failed');
fail = false;
await L.getByRole('button', { name: '保存', exact: true }).click(); await sleep(1500);
log('save retry exists:', (await api('GET', '/api/glossary')).body.terms.some((t) => t.source === 'GLV-SaveFail'));
await cr.close(); await ff.close();
