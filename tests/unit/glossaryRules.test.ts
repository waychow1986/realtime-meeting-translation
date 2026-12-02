import { describe, expect, it } from 'vitest';
import {
  GLOSSARY_MAX_CHARS,
  GLOSSARY_MAX_TERMS,
  checkTermInput,
  countChars,
  sourceKey,
  trimTermText,
} from '../../src/shared/glossary.js';

describe('glossary limits (FR-010)', () => {
  it('allows 500 terms of up to 100 characters', () => {
    expect(GLOSSARY_MAX_TERMS).toBe(500);
    expect(GLOSSARY_MAX_CHARS).toBe(100);
  });
});

describe('trimTermText (A-1)', () => {
  it('removes leading and trailing whitespace including tabs and full-width spaces', () => {
    expect(trimTermText('  Apollo\t')).toBe('Apollo');
    expect(trimTermText('　日神号　')).toBe('日神号');
    expect(trimTermText('\n Apollo Plus \n')).toBe('Apollo Plus');
  });

  it('keeps inner spaces as typed', () => {
    expect(trimTermText(' Apollo  Plus ')).toBe('Apollo  Plus');
  });
});

describe('countChars (A-2, TD-1015)', () => {
  it('counts ASCII and Han characters one each', () => {
    expect(countChars('Apollo')).toBe(6);
    expect(countChars('日神号')).toBe(3);
  });

  it('counts an emoji and a combining sequence as one character each', () => {
    expect(countChars('👍🏽')).toBe(1);
    expect(countChars('é')).toBe(1);
    expect(countChars('👨‍👩‍👧')).toBe(1);
  });
});

describe('sourceKey (assumption 1)', () => {
  it('ignores case and surrounding whitespace', () => {
    expect(sourceKey('Apollo')).toBe(sourceKey('  APOLLO '));
    expect(sourceKey('apollo')).toBe(sourceKey('Apollo'));
  });

  it('normalises to NFC so composed and decomposed forms are the same', () => {
    expect(sourceKey('Café')).toBe(sourceKey('Café'));
  });

  it('keeps different words different', () => {
    expect(sourceKey('Helix')).not.toBe(sourceKey('Helixa'));
    expect(sourceKey('Apollo Plus')).not.toBe(sourceKey('ApolloPlus'));
  });
});

describe('checkTermInput (FR-010, AC2, AC19)', () => {
  it('accepts filled values', () => {
    expect(checkTermInput({ source: 'Apollo', target: '日神号' })).toEqual([]);
  });

  it('reports empty and whitespace-only values per field', () => {
    expect(checkTermInput({ source: '', target: '日神号' })).toEqual([{ field: 'source', reason: 'empty' }]);
    expect(checkTermInput({ source: 'Apollo', target: ' 　\t' })).toEqual([{ field: 'target', reason: 'empty' }]);
    expect(checkTermInput({ source: '  ', target: '' })).toEqual([
      { field: 'source', reason: 'empty' },
      { field: 'target', reason: 'empty' },
    ]);
  });

  it('accepts exactly 100 characters and rejects 101 with the current length', () => {
    expect(checkTermInput({ source: 'a'.repeat(100), target: '中'.repeat(100) })).toEqual([]);
    expect(checkTermInput({ source: 'a'.repeat(101), target: '中'.repeat(102) })).toEqual([
      { field: 'source', reason: 'too_long', length: 101 },
      { field: 'target', reason: 'too_long', length: 102 },
    ]);
  });

  it('counts length after trimming', () => {
    expect(checkTermInput({ source: `  ${'a'.repeat(100)}  `, target: 'x' })).toEqual([]);
  });

  it('counts emoji as one character towards the limit', () => {
    expect(checkTermInput({ source: '👍🏽'.repeat(100), target: 'x' })).toEqual([]);
  });
});
