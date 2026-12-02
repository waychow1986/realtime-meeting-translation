import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TranslationLine, TranslationRequest } from '../../src/shared/contracts.js';
import type { GlossaryTerm } from '../../src/shared/glossary.js';
import type { Translator, TranslateOptions } from '../../src/server/translation/translator.js';
import { buildRealApp, type RealApp } from '../support/realApp.js';
import { deleteTestBlob, testBlobName } from '../support/glossaryBlob.js';

/**
 * H1 (plan §9.1): with the matched pairs in the prompt, the real model writes the glossary target verbatim.
 * Real chat model + real glossary store (own blob, removed afterwards). AC4, AC8, AC10, AC15, AC16, FR-021, FR-025, FR-027.
 */
const blobName = testBlobName();
let real: RealApp;
const observed: Array<{ request: TranslationRequest; glossary: TranslateOptions['glossary'] }> = [];

const TERMS = [
  { source: 'Apollo', target: '日神号' },
  { source: 'Helix', target: '盘龙' },
  { source: 'Kubernetes', target: 'Kubernetes' },
  { source: 'アポロ', target: '日神号' },
  { source: 'ヘリックス', target: '盘龙' },
  { source: '아폴로', target: '日神号' },
  { source: '헬릭스', target: '盘龙' },
];
const TERM_STRINGS = [...new Set(TERMS.flatMap((t) => [t.source, t.target]))];
const created: GlossaryTerm[] = [];

beforeAll(async () => {
  real = await buildRealApp(
    {},
    {
      glossaryBlobName: blobName,
      wrapTranslator: (inner: Translator): Translator => ({
        translate: (request, options) => {
          observed.push({ request, glossary: options.glossary });
          return inner.translate(request, options);
        },
      }),
    },
  );
});

afterAll(async () => {
  await real?.app.close();
  await deleteTestBlob(blobName);
});

async function addTerm(source: string, target: string): Promise<GlossaryTerm> {
  const res = await real.app.inject({
    method: 'POST',
    url: '/api/glossary/terms',
    headers: { ...real.sameOriginHeaders, 'content-type': 'application/json' },
    payload: { source, target },
  });
  expect(res.statusCode).toBe(201);
  const term = (res.json() as { term: GlossaryTerm }).term;
  created.push(term);
  return term;
}

async function translate(text: string, sourceLanguage: string): Promise<string> {
  const res = await real.app.inject({
    method: 'POST',
    url: '/api/translations',
    headers: { ...real.sameOriginHeaders, 'content-type': 'application/json' },
    payload: { kind: 'final', text, sourceLanguage },
  });
  expect(res.statusCode).toBe(200);
  const lines = res.payload
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as TranslationLine);
  expect(lines.at(-1)).toEqual({ type: 'done' });
  return lines.map((l) => (l.type === 'delta' ? l.text : '')).join('');
}

const HAN = /\p{Script=Han}/u;

describe('translation follows the glossary with the real model', () => {
  it('translates without glossary instructions while the glossary is empty (FR-027)', async () => {
    const out = await translate('The Apollo release is scheduled for next Monday.', 'en-US');
    expect(HAN.test(out)).toBe(true);
    expect(observed.at(-1)?.glossary).toEqual([]);
  });

  it('writes every matched target verbatim in 12 sentences (H1, AC4, AC16)', async () => {
    for (const t of TERMS) await addTerm(t.source, t.target);
    const cases: Array<[string, string, string[]]> = [
      ['The Apollo release is scheduled for next Monday.', 'en-US', ['日神号']],
      ['Apollo and Helix will share the same database.', 'en-US', ['日神号', '盘龙']],
      ['We moved Apollo to Kubernetes last week.', 'en-US', ['日神号', 'Kubernetes']],
      ['Please ask the Helix team about the apollo budget.', 'en-US', ['盘龙', '日神号']],
      ['Apollo is faster than before, and Apollo is cheaper too.', 'en-US', ['日神号']],
      ['Helix needs two more engineers before the deadline.', 'en-US', ['盘龙']],
      ['アポロの新しいバージョンは来週リリースされます。', 'ja-JP', ['日神号']],
      ['ヘリックスとアポロは同じサーバーを使っています。', 'ja-JP', ['盘龙', '日神号']],
      ['アポロの予算について、明日もう一度話し合いましょう。', 'ja-JP', ['日神号']],
      ['아폴로 출시는 다음 주 월요일로 예정되어 있습니다.', 'ko-KR', ['日神号']],
      ['헬릭스 팀이 아폴로 데이터베이스를 관리합니다.', 'ko-KR', ['盘龙', '日神号']],
      ['아폴로는 이전보다 훨씬 빨라졌습니다.', 'ko-KR', ['日神号']],
    ];
    const misses: string[] = [];
    for (const [text, lang, targets] of cases) {
      const out = await translate(text, lang);
      expect(HAN.test(out)).toBe(true);
      for (const target of targets) if (!out.includes(target)) misses.push(`${lang} case ${cases.findIndex((c) => c[0] === text) + 1}: ${target}`);
    }
    expect(misses).toEqual([]);
  });

  it('uses the target at every occurrence in one sentence (AC4)', async () => {
    const out = await translate('Apollo is faster than before, and Apollo is cheaper too.', 'en-US');
    expect(out.split('日神号').length - 1).toBeGreaterThanOrEqual(2);
  });

  it('does not apply Helix to Helixa (AC15)', async () => {
    const out = await translate('Helixa is a different product from our partner.', 'en-US');
    expect(out).not.toContain('盘龙');
    expect(observed.at(-1)?.glossary).toEqual([]);
  });

  it('applies Latin terms written directly against Japanese or Korean text (FR-025, verify feedback AC4)', async () => {
    const cases: Array<[string, string]> = [
      ['Apolloのチームは、来週、新しいバージョンをリリースします。', 'ja-JP'],
      ['新しいバージョンはApolloを使います。', 'ja-JP'],
      ['Apollo는 다음 주에 출시됩니다.', 'ko-KR'],
    ];
    const misses: string[] = [];
    for (const [text, lang] of cases) {
      const out = await translate(text, lang);
      expect(HAN.test(out)).toBe(true);
      expect(observed.at(-1)?.glossary?.map((g) => g.target)).toContain('日神号');
      if (!out.includes('日神号')) misses.push(`${lang}: ${cases.findIndex((c) => c[0] === text) + 1}`);
    }
    expect(misses).toEqual([]);
  });

  it('keeps an English target and still yields Chinese (AC16)', async () => {
    const out = await translate('Kubernetes makes our deployments much simpler.', 'en-US');
    expect(out).toContain('Kubernetes');
    expect(HAN.test(out)).toBe(true);
  });

  it('leaves Chinese speech untouched (FR-025)', async () => {
    const out = await translate('我们下周发布Apollo的新版本。', 'zh-CN');
    expect(out).not.toContain('日神号');
    expect(observed.at(-1)?.glossary).toEqual([]);
  });

  it('stops using a deleted term (AC8)', async () => {
    const apollo = created.find((t) => t.source === 'Apollo');
    expect(apollo).toBeDefined();
    const res = await real.app.inject({
      method: 'DELETE',
      url: `/api/glossary/terms/${apollo!.id}`,
      headers: real.sameOriginHeaders,
    });
    expect(res.statusCode).toBe(200);
    const out = await translate('The Apollo release is scheduled for next Monday.', 'en-US');
    expect(out).not.toContain('日神号');
  });

  it('never writes term contents to the log (AC10)', () => {
    const raw = real.sink.raw();
    for (const s of TERM_STRINGS) expect(raw).not.toContain(s);
    const completed = real.sink.records().filter((r) => r.event === 'translation_completed');
    expect(completed.some((r) => typeof r.glossaryTerms === 'number' && r.glossaryTerms > 0)).toBe(true);
    expect(completed.filter((r) => typeof r.glossaryMissed === 'number').every((r) => r.glossaryMissed === 0)).toBe(true);
  });
});
