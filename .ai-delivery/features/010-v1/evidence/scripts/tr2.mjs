import { api, BASE, save, log, setLog, cleanup } from './h.mjs';
setLog('translate-api-cjk');
async function tr(text, sourceLanguage) {
  const r = await fetch(BASE + '/api/translations', { method: 'POST', headers: { Origin: BASE, 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'final', text, sourceLanguage, inputSource: 'microphone' }) });
  const out = (await r.text()).trim().split('\n').map((l) => JSON.parse(l));
  return out.filter((o) => o.type === 'delta').map((o) => o.text).join('');
}
await cleanup(() => true);
await api('POST', '/api/glossary/terms', { source: 'Apollo', target: '日神号' });
const R = [];
for (const [t, l] of [
  ['Apolloのチームは来週リリースします。', 'ja-JP'],
  ['Apollo のチームは来週リリースします。', 'ja-JP'],
  ['来週はApolloをリリースします。', 'ja-JP'],
  ['Apollo는 다음 주에 출시됩니다.', 'ko-KR'],
  ['Apollo 팀은 다음 주에 출시합니다.', 'ko-KR'],
  ['El equipo de Apollo lanzará la versión la próxima semana.', 'es-ES'],
  ["Apollo's budget was approved.", 'en-US'],
]) { const o = await tr(t, l); R.push({ lang: l, input: t, output: o, hasTerm: o.includes('日神号') }); log(l, t, '=>', o); }
save('translate-api-cjk.json', R);
await cleanup(() => true);
