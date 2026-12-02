import { launch, openPage, shot, log, setLog, sleep, api, save, cleanup, hscroll, BASE } from './h.mjs';
setLog('ui2');
// ---- FR-052 / AC2 / AC19 via public API
const out = {};
const before = await api('GET', '/api/glossary');
out.empty = await api('POST', '/api/glossary/terms', { source: '', target: 'x' });
out.blank = await api('POST', '/api/glossary/terms', { source: ' 　 ', target: '  ' });
out.tooLong = await api('POST', '/api/glossary/terms', { source: 'B'.repeat(101), target: '长'.repeat(101) });
out.dupCase = await api('POST', '/api/glossary/terms', { source: '  ZEPHYR ', target: 'x' });
out.ok100 = await api('POST', '/api/glossary/terms', { source: 'GLV-' + 'b'.repeat(96), target: '甲'.repeat(100) });
out.trim = await api('POST', '/api/glossary/terms', { source: '  GLV Trim  Mid  ', target: '  修剪 ' });
out.extraField = await api('POST', '/api/glossary/terms', { source: 'GLV-x', target: 'y', foo: 1 });
out.noOrigin = await (async () => { const r = await fetch(BASE + '/api/glossary/terms', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ source: 'GLV-noorigin', target: 'y' }) }); return { status: r.status, body: await r.text() }; })();
out.after = await api('GET', '/api/glossary');
save('AC19-AC2-api-rules.json', { before, ...out });
log('api statuses', Object.entries(out).map(([k, v]) => `${k}=${v.status}`).join(' '));
log('trim stored:', JSON.stringify(out.after.body.terms.find((t) => t.source.startsWith('GLV Trim'))));
// ---- 500 cap
await cleanup((t) => t.source.startsWith('GLV-') || t.source.startsWith('GLV ') || /^A{100}$/.test(t.source));
let g = await api('GET', '/api/glossary');
const need = 500 - g.body.terms.length;
log('filling', need);
for (let i = 0; i < need; i++) { const r = await api('POST', '/api/glossary/terms', { source: `GLV-fill-${String(i).padStart(3, '0')}`, target: `填充${i}` }); if (r.status !== 201) log('fill fail', i, r.status, JSON.stringify(r.body).slice(0, 80)); }
g = await api('GET', '/api/glossary'); log('count now', g.body.terms.length);
const full = await api('POST', '/api/glossary/terms', { source: 'GLV-501', target: '超' });
log('501 ->', full.status, full.body.error);
const b = await launch();
let p = await openPage(b);
await p.getByRole('button', { name: '术语表' }).click(); await sleep(2500);
const addBtn = p.getByRole('button', { name: '新增术语' });
log('500: add disabled', await addBtn.isDisabled(), 'count:', await p.locator('#glossary-count').innerText());
await shot(p, 'AC19-500-full');
const panel = p.locator('#glossary-panel');
const row = (name) => panel.getByRole('row').filter({ has: p.getByRole('cell', { name, exact: true }) });
await row('GLV-fill-000').getByRole('button', { name: '修改' }).click();
await p.getByRole('textbox', { name: '希望的中文译法' }).fill('满时修改'); await p.getByRole('button', { name: '保存', exact: true }).click(); await sleep(1500);
g = await api('GET', '/api/glossary'); log('500: modify ok', g.body.terms.find((t) => t.source === 'GLV-fill-000')?.target, 'count', g.body.terms.length);
await row('GLV-fill-001').getByRole('button', { name: '删除' }).click(); await p.getByRole('dialog', { name: '删除这条术语？' }).getByRole('button', { name: '删除' }).click(); await sleep(1500);
log('after delete one: add disabled', await addBtn.isDisabled(), 'count:', await p.locator('#glossary-count').innerText());
await shot(p, 'AC19-499-after-delete');
save('AC19-500-api.json', { fullAttempt: full, countAt500: 500, afterModifyDelete: (await api('GET', '/api/glossary')).body.terms.length });
await p.context().close();
await cleanup((t) => t.source.startsWith('GLV-'));
log('cleaned, count', (await api('GET', '/api/glossary')).body.terms.length);
// ---- AC17: A editing, B deletes
await api('POST', '/api/glossary/terms', { source: 'GLV-Orion', target: '猎户' });
const A = await openPage(b), B = await openPage(b);
await A.getByRole('button', { name: '术语表' }).click(); await sleep(2000);
await B.getByRole('button', { name: '术语表' }).click(); await sleep(2000);
const rowA = A.locator('#glossary-panel').getByRole('row').filter({ has: A.getByRole('cell', { name: 'GLV-Orion', exact: true }) });
await rowA.getByRole('button', { name: '修改' }).click();
await A.getByRole('textbox', { name: '希望的中文译法' }).fill('猎户支付');
const rowB = B.locator('#glossary-panel').getByRole('row').filter({ has: B.getByRole('cell', { name: 'GLV-Orion', exact: true }) });
await rowB.getByRole('button', { name: '删除' }).click(); await B.getByRole('dialog', { name: '删除这条术语？' }).getByRole('button', { name: '删除' }).click(); await sleep(1500);
await A.getByRole('button', { name: '保存', exact: true }).click(); await sleep(2000);
log('AC17 A panel:', (await A.locator('#glossary-panel').innerText()).replace(/\n+/g, ' | '));
log('AC17 A alerts:', JSON.stringify(await A.getByRole('alert').allInnerTexts()));
await shot(A, 'AC17-deleted-by-other');
save('AC17-api-after.json', await api('GET', '/api/glossary'));
// A deletes a term already deleted by B
await api('POST', '/api/glossary/terms', { source: 'GLV-Gone', target: '消失' });
await A.getByRole('button', { name: '刷新' }).click(); await B.getByRole('button', { name: '刷新' }).click(); await sleep(2000);
const rB2 = B.locator('#glossary-panel').getByRole('row').filter({ has: B.getByRole('cell', { name: 'GLV-Gone', exact: true }) });
await rB2.getByRole('button', { name: '删除' }).click(); await B.getByRole('dialog', { name: '删除这条术语？' }).getByRole('button', { name: '删除' }).click(); await sleep(1500);
const rA2 = A.locator('#glossary-panel').getByRole('row').filter({ has: A.getByRole('cell', { name: 'GLV-Gone', exact: true }) });
await rA2.getByRole('button', { name: '删除' }).click(); await A.getByRole('dialog', { name: '删除这条术语？' }).getByRole('button', { name: '删除' }).click(); await sleep(1500);
log('AC17b A alerts:', JSON.stringify(await A.getByRole('alert').allInnerTexts()), 'rows', JSON.stringify(await A.locator('#glossary-panel').getByRole('row').allInnerTexts()));
await shot(A, 'AC17-delete-already-deleted');
// last-write-wins
await api('POST', '/api/glossary/terms', { source: 'GLV-LWW', target: '初始' });
await A.getByRole('button', { name: '刷新' }).click(); await B.getByRole('button', { name: '刷新' }).click(); await sleep(2000);
for (const [P, val] of [[A, '甲的译法'], [B, '乙的译法']]) {
  const r = P.locator('#glossary-panel').getByRole('row').filter({ has: P.getByRole('cell', { name: 'GLV-LWW', exact: true }) });
  await r.getByRole('button', { name: '修改' }).click(); await P.getByRole('textbox', { name: '希望的中文译法' }).fill(val);
}
await A.getByRole('button', { name: '保存', exact: true }).click(); await sleep(1500);
await B.getByRole('button', { name: '保存', exact: true }).click(); await sleep(1500);
log('LWW api:', (await api('GET', '/api/glossary')).body.terms.find((t) => t.source === 'GLV-LWW')?.target);
await A.context().close(); await B.context().close();
await cleanup((t) => t.source.startsWith('GLV-'));
await b.close();
