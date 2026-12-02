import { describe, expect, it } from 'vitest';
import {
  countText,
  deletedMessage,
  fieldErrors,
  filterTerms,
  isDirty,
  lengthText,
  savedMessage,
  sortTerms,
} from '../../src/web/glossaryModel.js';
import { GLOSSARY_MESSAGES as M } from '../../src/web/messages.js';

const t = (id: string, source: string, target: string) => ({ id, source, target });
const APOLLO = t('1', 'apollo', '日神号');
const HELIX = t('2', 'Helix', '盘龙');
const ZEPHYR = t('3', 'Zephyr', '和风');

describe('sortTerms (FR-003, A-4, TD-1014)', () => {
  it('orders by source alphabetically ignoring case', () => {
    expect(sortTerms([ZEPHYR, HELIX, APOLLO]).map((x) => x.source)).toEqual(['apollo', 'Helix', 'Zephyr']);
  });

  it('keeps digits and non-Latin sources in the same list, numbers in numeric order', () => {
    const list = [t('a', 'FY27', '财年'), t('b', '東京', '东京'), t('c', 'FY3', '财年3'), t('d', '5G', '五G'), APOLLO];
    expect(sortTerms(list).map((x) => x.source)).toEqual(['5G', 'apollo', 'FY3', 'FY27', '東京']);
  });

  it('does not change the input array', () => {
    const list = [ZEPHYR, APOLLO];
    sortTerms(list);
    expect(list).toEqual([ZEPHYR, APOLLO]);
  });
});

describe('filterTerms (FR-005, A-3)', () => {
  it('matches source or target, ignoring case and surrounding spaces', () => {
    expect(filterTerms([APOLLO, HELIX, ZEPHYR], '和')).toEqual([ZEPHYR]);
    expect(filterTerms([APOLLO, HELIX, ZEPHYR], ' HEL ')).toEqual([HELIX]);
    expect(filterTerms([APOLLO, HELIX, ZEPHYR], '')).toEqual([APOLLO, HELIX, ZEPHYR]);
    expect(filterTerms([APOLLO, HELIX, ZEPHYR], '无此词')).toEqual([]);
  });
});

describe('countText (FR-002, LF-004)', () => {
  it('shows the total and the limit', () => {
    expect(countText({ total: 3, shown: 3, searching: false })).toBe('共 3 条（最多 500 条）');
  });

  it('prefixes the number found while searching', () => {
    expect(countText({ total: 12, shown: 1, searching: true })).toBe('找到 1 条，共 12 条（最多 500 条）');
  });

  it('explains the limit when full', () => {
    expect(countText({ total: 500, shown: 500, searching: false })).toBe(
      '共 500 条（最多 500 条）。已达上限，不能再新增；请先删除不再使用的术语。',
    );
  });
});

describe('fieldErrors (FR-010, LF-006)', () => {
  const terms = [t('1', 'Apollo', '日神号'), HELIX];

  it('has no errors for a valid new term', () => {
    expect(fieldErrors({ source: 'Zephyr', target: '和风' }, terms, null)).toEqual({});
  });

  it('explains empty and whitespace-only values', () => {
    expect(fieldErrors({ source: ' 　', target: '' }, terms, null)).toEqual({
      source: '请填写原文（不能为空或只有空格）',
      target: '请填写中文译法（不能为空或只有空格）',
    });
  });

  it('gives the current length when too long', () => {
    expect(fieldErrors({ source: 'a'.repeat(101), target: '中'.repeat(102) }, terms, null)).toEqual({
      source: '原文最多 100 个字符，现在是 101 个',
      target: '中文译法最多 100 个字符，现在是 102 个',
    });
  });

  it('names the existing term for a duplicate source, except the term being edited', () => {
    expect(fieldErrors({ source: 'APOLLO ', target: 'x' }, terms, null)).toEqual({
      source: '该原文已存在：“Apollo → 日神号”（英文字母不区分大小写），同一原文只能有一条',
    });
    expect(fieldErrors({ source: 'apollo', target: '日神号' }, terms, '1')).toEqual({});
  });
});

describe('lengthText', () => {
  it('counts trimmed characters', () => {
    expect(lengthText('  Apollo ')).toBe('6 / 100');
    expect(lengthText('👍🏽')).toBe('1 / 100');
  });
});

describe('saved and deleted messages (FR-012)', () => {
  it('explains the effect on captions', () => {
    expect(savedMessage('Apollo', '日神号', false)).toEqual([
      '已保存“Apollo → 日神号”。之后新出现的字幕按此译法翻译，已显示的字幕不变。',
    ]);
    expect(deletedMessage('Apollo', false)).toEqual(['已删除“Apollo”。之后的新字幕不再按此译法翻译，已显示的字幕不变。']);
  });

  it('adds the recognition hint line while listening', () => {
    expect(savedMessage('Apollo', '日神号', true)).toEqual([
      '已保存“Apollo → 日神号”。之后新出现的字幕按此译法翻译，已显示的字幕不变。',
      M.listeningHint,
    ]);
    expect(deletedMessage('Apollo', true)[1]).toBe('识别提示词从下次点击“开始”起按最新术语表设置。');
  });
});

describe('isDirty (FR-014)', () => {
  it('is false for an untouched new row and an unchanged edit', () => {
    expect(isDirty({ source: '', target: '' }, null)).toBe(false);
    expect(isDirty({ source: 'Apollo', target: '日神号' }, { source: 'Apollo', target: '日神号' })).toBe(false);
  });

  it('is true once anything was typed or changed', () => {
    expect(isDirty({ source: 'A', target: '' }, null)).toBe(true);
    expect(isDirty({ source: 'Apollo', target: '日神' }, { source: 'Apollo', target: '日神号' })).toBe(true);
  });
});
