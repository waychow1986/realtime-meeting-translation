import { describe, expect, it } from 'vitest';
import { compileMatcher } from '../../src/server/glossary/matcher.js';

const term = (source: string, target: string) => ({ id: source, source, target });

describe('compileMatcher (TD-1007, FR-021, A-5, A-7)', () => {
  it('returns nothing for an empty glossary', () => {
    expect(compileMatcher([]).match('Apollo launches today')).toEqual([]);
  });

  it('matches Latin sources case-insensitively', () => {
    const m = compileMatcher([term('Apollo', '日神号')]);
    for (const text of ['Apollo is live', 'we ship apollo today', 'APOLLO!']) {
      expect(m.match(text)).toEqual([{ source: 'Apollo', target: '日神号' }]);
    }
  });

  it('returns a term once even when it occurs several times, ordered by first occurrence', () => {
    const m = compileMatcher([term('Apollo', '日神号'), term('Kubernetes', 'Kubernetes')]);
    expect(m.match('Kubernetes runs Apollo, and apollo again')).toEqual([
      { source: 'Kubernetes', target: 'Kubernetes' },
      { source: 'Apollo', target: '日神号' },
    ]);
  });

  it('matches whole words only', () => {
    const m = compileMatcher([term('Helix', '盘龙')]);
    expect(m.match('Helixa is a different product')).toEqual([]);
    expect(m.match('the preHelix stage')).toEqual([]);
    expect(m.match("Helix's roadmap")).toEqual([{ source: 'Helix', target: '盘龙' }]);
    expect(m.match('Helix-2 is next')).toEqual([{ source: 'Helix', target: '盘龙' }]);
    expect(m.match('Helix2')).toEqual([]);
  });

  it('prefers the longer source at the same place', () => {
    const m = compileMatcher([term('Apollo', '日神号'), term('Apollo Plus', '日神加强版')]);
    expect(m.match('Apollo Plus is better')).toEqual([{ source: 'Apollo Plus', target: '日神加强版' }]);
    expect(m.match('Apollo Plus and Apollo')).toEqual([
      { source: 'Apollo Plus', target: '日神加强版' },
      { source: 'Apollo', target: '日神号' },
    ]);
  });

  it('handles sources starting or ending with non-letters', () => {
    const m = compileMatcher([term('C++', 'C加加'), term('.NET', '点网')]);
    expect(m.match('we use C++ and .NET daily')).toEqual([
      { source: 'C++', target: 'C加加' },
      { source: '.NET', target: '点网' },
    ]);
    expect(m.match('ASP.NETCore')).toEqual([]);
  });

  it('escapes regular expression metacharacters', () => {
    const m = compileMatcher([term('a.b', '甲'), term('(x)', '乙')]);
    expect(m.match('axb')).toEqual([]);
    expect(m.match('a.b and (x)')).toEqual([
      { source: 'a.b', target: '甲' },
      { source: '(x)', target: '乙' },
    ]);
  });

  it('matches Han, kana and Hangul sources inside continuous text', () => {
    const m = compileMatcher([term('アポロ', '日神号'), term('東京本社', '总部'), term('아폴로', '日神号')]);
    expect(m.match('今日はアポロの発表です')).toEqual([{ source: 'アポロ', target: '日神号' }]);
    expect(m.match('東京本社で会議')).toEqual([{ source: '東京本社', target: '总部' }]);
    expect(m.match('아폴로는 오늘 출시됩니다')).toEqual([{ source: '아폴로', target: '日神号' }]);
  });

  it('matches Latin sources directly attached to Han, kana or Hangul text (FR-025, verify feedback)', () => {
    const m = compileMatcher([term('Apollo', '日神号'), term('Project Zephyr', '和风计划')]);
    const hit = [{ source: 'Apollo', target: '日神号' }];
    for (const text of [
      'Apolloのチームは、来週、新しいバージョンをリリースします。',
      '新しいバージョンはApolloを使います。',
      'apolloチーム',
      'Apollo는 오늘 출시됩니다',
      '우리는Apollo를 씁니다',
      '我们用Apollo发布',
    ]) {
      expect(m.match(text)).toEqual(hit);
    }
    expect(m.match('来週Project Zephyrが始まります')).toEqual([{ source: 'Project Zephyr', target: '和风计划' }]);
    // still whole words with respect to Latin letters and digits next to the CJK text
    expect(m.match('Apolloxの話')).toEqual([]);
    expect(m.match('のxApollo')).toEqual([]);
    expect(m.match('Apollo2のチーム')).toEqual([]);
  });

  it('matches multi-word sources with the same spacing', () => {
    const m = compileMatcher([term('Project Zephyr', '和风计划')]);
    expect(m.match('project zephyr starts')).toEqual([{ source: 'Project Zephyr', target: '和风计划' }]);
  });

  it('compiles and matches 500 terms quickly', () => {
    const terms = Array.from({ length: 500 }, (_, i) => term(`GLTEST-${i}-word`, `译${i}`));
    const text = 'The GLTEST-250-word release and GLTEST-499-word plan with Apollo and more text '.repeat(10);
    const started = performance.now();
    const m = compileMatcher(terms);
    const hits = m.match(text);
    const elapsed = performance.now() - started;
    expect(hits.map((h) => h.target)).toEqual(['译250', '译499']);
    expect(elapsed).toBeLessThan(5);
  });
});
