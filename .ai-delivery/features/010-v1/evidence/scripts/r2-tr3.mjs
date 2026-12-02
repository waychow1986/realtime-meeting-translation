import { api, BASE, save, log, setLog, cleanup } from './h.mjs';
setLog('r2-translate-api');
async function tr(text, sourceLanguage) {
  const r = await fetch(BASE + '/api/translations', { method: 'POST', headers: { Origin: BASE, 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'final', text, sourceLanguage, inputSource: 'microphone' }) });
  const raw = await r.text();
  const out = raw.trim().split('\n').map((l) => { try { return JSON.parse(l); } catch { return { raw: l }; } });
  return { status: r.status, text: out.filter((o) => o.type === 'delta').map((o) => o.text).join(''), other: out.filter((o) => o.type !== 'delta') };
}
await cleanup(() => true);
log('add Apollo', JSON.stringify((await api('POST', '/api/glossary/terms', { source: 'Apollo', target: '日神号' })).body));
log('add Helix', JSON.stringify((await api('POST', '/api/glossary/terms', { source: 'Helix', target: '盘龙' })).body));
log('glossary', JSON.stringify((await api('GET', '/api/glossary')).body));
const CASES = [
  // [text, lang, expectTerm(日神号/盘龙 expected?), which]
  ['Apolloのチームは来週リリースします。', 'ja-JP', true, '日神号'],
  ['Apolloのチームは、来週、新しいバージョンをリリースします。', 'ja-JP', true, '日神号'],
  ['来週はApolloをリリースします。', 'ja-JP', true, '日神号'],
  ['新しいApollo計画です。', 'ja-JP', true, '日神号'],
  ['apolloの報告書を金曜日までに送ってください。', 'ja-JP', true, '日神号'],
  ['Apolloのチームは、Apolloの新しいバージョンを来週出します。', 'ja-JP', true, '日神号'],
  ['Apollo는 다음 주에 출시됩니다.', 'ko-KR', true, '日神号'],
  ['Apollo의 팀은 새 버전을 출시합니다.', 'ko-KR', true, '日神号'],
  ['다음 주에Apollo를 출시합니다.', 'ko-KR', true, '日神号'],
  ['Apollo のチームは来週リリースします。', 'ja-JP', true, '日神号'],
  ['Apollo 팀은 다음 주에 출시합니다.', 'ko-KR', true, '日神号'],
  ['The Apollo team finished the first test, and Apollo is now ready.', 'en-US', true, '日神号'],
  ['El equipo de Apollo lanzará la versión la próxima semana.', 'es-ES', true, '日神号'],
  // must NOT match (part of a Latin word)
  ['Helixaのプロトタイプをテストしました。', 'ja-JP', false, '盘龙'],
  ['Helixのダッシュボードは準備できました。', 'ja-JP', true, '盘龙'],
  ['We also tested the Helixa prototype from our partner.', 'en-US', false, '盘龙'],
  ['Apollo2のチームは来週リリースします。', 'ja-JP', false, '日神号'],
];
const R = [];
for (const [t, l, exp, term] of CASES) {
  const o = await tr(t, l);
  const has = o.text.includes(term);
  R.push({ lang: l, input: t, expectContains: exp ? term : `不含 ${term}`, output: o.text, status: o.status, contains: has, ok: has === exp });
  log(l, JSON.stringify(t), '=>', JSON.stringify(o.text), has === exp ? 'OK' : 'MISMATCH');
}
save('r2-translate-api.json', R);
log('summary', R.filter((x) => x.ok).length + '/' + R.length + ' ok');
await cleanup(() => true);
log('cleaned', JSON.stringify((await api('GET', '/api/glossary')).body));
