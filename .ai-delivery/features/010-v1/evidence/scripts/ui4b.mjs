import { launch, openPage, shot, log, setLog, sleep, api, save, cleanup, hscroll } from './h.mjs';
setLog('ui4');
const cr = await launch();
for (const [s,t] of [['GLV-Mobile Long Source Name','手机端新增'],['GLV-Apollo Plus','日神加']]) await api('POST','/api/glossary/terms',{source:s,target:t});
// 1440 list for LF-003..005
const D = await openPage(cr);
await D.getByRole('button', { name: '术语表' }).click(); await sleep(2000);
log('1440 aria-expanded', await D.getByRole('button', { name: '术语表', exact: true }).getAttribute('aria-expanded'), 'search placeholder', await D.getByRole('searchbox', { name: '查找术语' }).getAttribute('placeholder'), 'refresh title', await D.getByRole('button', { name: '刷新' }).getAttribute('title'));
log('1440 headers', JSON.stringify(await D.getByRole('columnheader').allInnerTexts()), 'aria-sort', await D.getByRole('columnheader').first().getAttribute('aria-sort'));
log('1440 hscroll', JSON.stringify(await hscroll(D)), 'panel box', JSON.stringify(await D.locator('#glossary-panel').boundingBox()), 'caption box', JSON.stringify(await D.locator('#caption-panel').boundingBox()));
await shot(D, 'LF-002-LF-003-LF-004-LF-005-panel-1440');
await cleanup(() => true);
await cr.close();
