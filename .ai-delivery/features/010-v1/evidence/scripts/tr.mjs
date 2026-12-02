import { api, BASE, save, log, setLog, cleanup, sleep } from './h.mjs';
setLog('translate-api');
async function tr(text, sourceLanguage = 'en-US') {
  const r = await fetch(BASE + '/api/translations', { method: 'POST', headers: { Origin: BASE, 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'final', text, sourceLanguage, inputSource: 'microphone' }) });
  const t = await r.text();
  const out = t.trim().split('\n').map((l) => { try { return JSON.parse(l); } catch { return l; } });
  return { status: r.status, text: out.filter((o) => o.type === 'delta').map((o) => o.text).join(''), end: out[out.length - 1] };
}
const R = { steps: [] };
const step = async (label, text, lang) => { const x = await tr(text, lang); R.steps.push({ label, input: text, ...x }); log(label, '|', text, '=>', x.text, JSON.stringify(x.end)); return x; };
await cleanup(() => true);
await step('baseline-empty', 'The Apollo team met the Helix group and the Helixa vendor about Kubernetes.');
for (const [s, t] of [['Apollo', '日神号'], ['Helix', '盘龙'], ['Kubernetes', 'Kubernetes']]) R.steps.push({ label: 'add ' + s, res: (await api('POST', '/api/glossary/terms', { source: s, target: t })).status });
await step('AC4 twice', 'The Apollo team finished the first test, and Apollo is now ready.');
await step('AC4 lowercase', 'we will ship apollo next week.');
await step('AC15 Helixa only', 'We also tested the Helixa prototype from our partner.');
await step('AC15 Helix', 'The Helix dashboard is ready for review.');
await step('AC16 Kubernetes', 'We deployed everything on Kubernetes yesterday.');
await step('FR-025 chinese', '我们明天讨论 Apollo 项目。', 'zh-CN');
await step('ja', 'Apolloのチームは来週リリースします。', 'ja-JP');
const g = await api('GET', '/api/glossary'); const ap = g.body.terms.find((t) => t.source === 'Apollo');
await api('PUT', '/api/glossary/terms/' + ap.id, { source: 'Apollo', target: '日神计划' });
await step('AC5 after modify', 'The Apollo team finished the first test, and Apollo is now ready.');
await api('DELETE', '/api/glossary/terms/' + ap.id);
await step('AC8 after delete', 'The Apollo team finished the first test, and Apollo is now ready.');
save('translate-api.json', R);
await cleanup(() => true);
