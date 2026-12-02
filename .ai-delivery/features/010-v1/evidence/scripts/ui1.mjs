import { launch, openPage, shot, log, setLog, sleep, api, save, cleanup, hscroll } from './h.mjs';
setLog('ui1');
const PFX = (t) => /^(Zephyr|apollo|Apollo|Helix|Helix2|GLV-.*|X{100,}|A{100,}|Kubernetes)$/i.test(t.source);
await cleanup(PFX);
const b = await launch();
const p = await openPage(b);
const panel = p.locator('#glossary-panel');
const state0 = await p.evaluate(() => document.body.dataset.state);
await p.getByRole('button', { name: '术语表' }).click();
await p.getByRole('heading', { name: '术语表还没有术语' }).waitFor({ timeout: 8000 });
log('AC1 empty: heading visible; rows=', await panel.getByRole('row').count(), 'searchbox visible=', await p.getByRole('searchbox', { name: '查找术语' }).isVisible());
await shot(p, 'AC1-empty-1440');
save('AC1-empty-api.json', await api('GET', '/api/glossary'));
// add via empty-state button
await p.getByRole('button', { name: '新增第一条术语' }).click();
const src = p.getByRole('textbox', { name: '外语原文' }), tgt = p.getByRole('textbox', { name: '希望的中文译法' });
await src.waitFor({ timeout: 5000 });
await shot(p, 'LF-006-edit-row-new');
// empty save
await p.getByRole('button', { name: '保存', exact: true }).click(); await sleep(800);
log('AC2 both empty -> panel text:', (await panel.innerText()).replace(/\n+/g, ' | '));
await shot(p, 'AC2-empty-both');
// whitespace only, incl. full-width space
await src.fill('   '); await tgt.fill('　 　');
await p.getByRole('button', { name: '保存', exact: true }).click(); await sleep(800);
log('AC2 whitespace -> panel text:', (await panel.innerText()).replace(/\n+/g, ' | '));
log('aria-invalid src/tgt:', await src.getAttribute('aria-invalid'), await tgt.getAttribute('aria-invalid'), 'values kept:', JSON.stringify(await src.inputValue()), JSON.stringify(await tgt.inputValue()));
await shot(p, 'AC2-whitespace');
// only target empty
await src.fill('Zephyr'); await tgt.fill('  ');
await p.getByRole('button', { name: '保存', exact: true }).click(); await sleep(800);
log('AC2 target-only empty -> panel text:', (await panel.innerText()).replace(/\n+/g, ' | '));
await shot(p, 'AC2-target-empty');
save('AC2-after-invalid-api.json', await api('GET', '/api/glossary'));
// valid save
await tgt.fill('和风');
await p.getByRole('button', { name: '保存', exact: true }).click(); await sleep(1500);
log('toast:', await p.getByRole('status').allInnerTexts().then((a) => a.join(' || ')));
await shot(p, 'AC2-saved-zephyr');
save('AC2-after-save-api.json', await api('GET', '/api/glossary'));
// add two more via 新增术语
for (const [s, t] of [['apollo', '日神号'], ['Helix', '盘龙']]) {
  await p.getByRole('button', { name: '新增术语' }).click();
  await src.fill(s); await tgt.fill(t);
  await p.getByRole('button', { name: '保存', exact: true }).click(); await sleep(1500);
}
const rows = async () => (await panel.getByRole('row').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').trim());
log('AC14 rows:', JSON.stringify(await rows()));
log('count text:', await p.locator('#glossary-count').innerText());
await shot(p, 'AC14-LF-005-list-sorted');
// search
const sb = p.getByRole('searchbox', { name: '查找术语' });
for (const q of ['和', 'APOL', '盘', '无此词']) {
  await sb.fill(q); await sleep(500);
  log(`AC14 search "${q}" rows:`, JSON.stringify(await rows()), 'count:', await p.locator('#glossary-count').innerText(), 'body:', (await p.locator('#glossary-panel').innerText()).slice(-80).replace(/\n+/g, ' | '));
  if (q === '和' || q === '无此词') await shot(p, `AC14-search-${q === '和' ? 'he' : 'none'}`);
}
await sb.fill(''); await sleep(400);
log('AC14 cleared rows:', (await rows()).length);
// duplicate
await p.getByRole('button', { name: '新增术语' }).click();
await src.fill('  APOLLO '); await tgt.fill('别的');
await p.getByRole('button', { name: '保存', exact: true }).click(); await sleep(1000);
log('AC19 dup -> panel text:', (await panel.innerText()).replace(/\n+/g, ' | '));
await shot(p, 'AC19-duplicate');
// length 100 / 101
const s101 = 'A'.repeat(101), t101 = '长'.repeat(101);
await src.fill(s101); await tgt.fill(t101); await sleep(300);
log('counters:', (await panel.innerText()).match(/\d+ \/ 100/g));
await p.getByRole('button', { name: '保存', exact: true }).click(); await sleep(1000);
log('AC19 101 -> panel text:', (await panel.innerText()).replace(/\n+/g, ' | '));
await shot(p, 'AC19-101chars');
await src.fill('A'.repeat(100)); await tgt.fill('长'.repeat(100)); await sleep(300);
log('counters100:', (await panel.innerText()).match(/\d+ \/ 100/g));
await p.getByRole('button', { name: '保存', exact: true }).click(); await sleep(1500);
const g100 = await api('GET', '/api/glossary');
log('AC19 100 saved:', g100.body.terms.some((t) => t.source === 'A'.repeat(100) && t.target === '长'.repeat(100)));
save('AC19-after-ui-api.json', g100);
// modify: own source case-only (apollo -> Apollo), then Helix target/source
const row = (name) => panel.getByRole('row').filter({ has: p.getByRole('cell', { name, exact: true }) });
await row('apollo').getByRole('button', { name: '修改' }).click();
await src.fill(' Apollo '); await p.getByRole('button', { name: '保存', exact: true }).click(); await sleep(1500);
log('AC19 self case-only modify rows:', JSON.stringify(await rows()));
await row('Helix').getByRole('button', { name: '修改' }).click();
await shot(p, 'LF-006-edit-row-modify');
await src.fill('Helix2'); await tgt.fill('螺旋'); await p.getByRole('button', { name: '保存', exact: true }).click(); await sleep(1500);
log('AC3 modify toast:', await p.getByRole('status').allInnerTexts().then((a) => a.join(' || ')));
log('AC3 rows after modify:', JSON.stringify(await rows()));
await shot(p, 'AC3-modified');
save('AC3-after-modify-api.json', await api('GET', '/api/glossary'));
// modify to duplicate of another (Helix2 -> zephyr)
await row('Helix2').getByRole('button', { name: '修改' }).click();
await src.fill('zephyr'); await p.getByRole('button', { name: '保存', exact: true }).click(); await sleep(1000);
log('AC19 modify-dup text:', (await panel.innerText()).replace(/\n+/g, ' | '));
await p.getByRole('button', { name: '取消', exact: true }).click(); await sleep(500);
// delete with confirm
await row('Helix2').getByRole('button', { name: '删除' }).click();
const dlg = p.getByRole('dialog', { name: '删除这条术语？' });
await dlg.waitFor({ timeout: 4000 });
log('LF-009 dialog text:', (await dlg.innerText()).replace(/\n+/g, ' | '));
await shot(p, 'AC13-LF-009-delete-confirm');
await dlg.getByRole('button', { name: '取消' }).click(); await sleep(800);
log('AC13 after cancel rows:', JSON.stringify(await rows()));
save('AC13-after-cancel-api.json', await api('GET', '/api/glossary'));
await row('Helix2').getByRole('button', { name: '删除' }).click();
await dlg.getByRole('button', { name: '删除' }).click(); await sleep(1500);
log('AC13 delete toast:', await p.getByRole('status').allInnerTexts().then((a) => a.join(' || ')));
log('AC3/AC13 rows after delete:', JSON.stringify(await rows()));
await shot(p, 'AC3-AC13-deleted');
save('AC3-after-delete-api.json', await api('GET', '/api/glossary'));
// discard dialog AC18
await p.getByRole('button', { name: '新增术语' }).click();
await src.fill('GLV-discard'); await tgt.fill('放弃测试');
await p.getByRole('button', { name: '关闭术语表' }).click();
const dd = p.getByRole('dialog', { name: '放弃未保存的修改？' });
await dd.waitFor({ timeout: 4000 });
log('LF-010 dialog text:', (await dd.innerText()).replace(/\n+/g, ' | '));
await shot(p, 'AC18-LF-010-discard-confirm');
await dd.getByRole('button', { name: '继续编辑' }).click(); await sleep(500);
log('AC18 after continue: panel visible', await panel.isVisible(), 'values', await src.inputValue(), await tgt.inputValue());
await shot(p, 'AC18-continue-editing');
await p.keyboard.press('Escape'); await sleep(500);
log('AC18 Esc -> discard dialog visible:', await dd.isVisible());
await dd.getByRole('button', { name: '放弃并关闭' }).click(); await sleep(800);
log('AC18 after discard: panel visible', await panel.isVisible());
await shot(p, 'AC18-discarded-closed');
save('AC18-after-discard-api.json', await api('GET', '/api/glossary'));
// modify existing then discard
await p.getByRole('button', { name: '术语表' }).click(); await sleep(1500);
await row('Apollo').getByRole('button', { name: '修改' }).click();
await tgt.fill('不应保存'); await p.getByRole('button', { name: '关闭术语表' }).click(); await sleep(400);
log('AC18 modify-close dialog visible:', await dd.isVisible());
await dd.getByRole('button', { name: '放弃并关闭' }).click(); await sleep(800);
const gA = await api('GET', '/api/glossary');
log('AC18 Apollo target after discard:', gA.body.terms.find((t) => t.source === 'Apollo')?.target);
// no-change close doesn't ask
await p.getByRole('button', { name: '术语表' }).click(); await sleep(1500);
await p.getByRole('button', { name: '关闭术语表' }).click(); await sleep(500);
log('AC18 no-edit close: dialog visible', await dd.isVisible(), 'panel visible', await panel.isVisible());
log('state before/after', state0, await p.evaluate(() => document.body.dataset.state));
log('page errors', JSON.stringify(p.__errors));
await b.close();
