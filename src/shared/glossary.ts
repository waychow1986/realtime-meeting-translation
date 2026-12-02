/** Team glossary: shared types, limits and save rules used by both the server and the page (TD-1015, FR-010, FR-052). */

export const GLOSSARY_MAX_TERMS = 500;
/** Per field, counted in user-perceived characters (grapheme clusters). */
export const GLOSSARY_MAX_CHARS = 100;
/** Schema-level rough upper bound in code points; the business rule above is what users see. */
export const GLOSSARY_SCHEMA_MAX_LENGTH = 400;

export const TERM_ID_PATTERN_SOURCE = '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
export const TERM_ID_PATTERN = new RegExp(TERM_ID_PATTERN_SOURCE);

export interface GlossaryTerm {
  id: string;
  source: string;
  target: string;
}

export interface GlossaryResponse {
  terms: GlossaryTerm[];
  maxTerms: typeof GLOSSARY_MAX_TERMS;
  maxChars: typeof GLOSSARY_MAX_CHARS;
}

export interface TermInput {
  source: string;
  target: string;
}

export type TermField = 'source' | 'target';
export type TermProblemReason = 'empty' | 'too_long';

export interface TermProblem {
  field: TermField;
  reason: TermProblemReason;
  /** Current length, only for `too_long`. */
  length?: number;
}

/** Removes leading/trailing whitespace (incl. tabs, full-width spaces); inner spaces stay as typed (A-1). */
export function trimTermText(s: string): string {
  return s.trim();
}

let segmenter: Intl.Segmenter | undefined;

/** Number of user-perceived characters (A-2): an emoji or a combining sequence counts as one. */
export function countChars(s: string): number {
  segmenter ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  let n = 0;
  for (const _ of segmenter.segment(s)) n += 1;
  return n;
}

/** Comparison key for "same source": case-insensitive, surrounding whitespace ignored (assumption 1). */
export function sourceKey(s: string): string {
  return trimTermText(s).normalize('NFC').toLowerCase();
}

/** Empty / too-long checks on the trimmed values; both fields are reported when both are wrong. */
export function checkTermInput(input: TermInput): TermProblem[] {
  const problems: TermProblem[] = [];
  for (const field of ['source', 'target'] as const) {
    const value = trimTermText(input[field]);
    if (value.length === 0) {
      problems.push({ field, reason: 'empty' });
      continue;
    }
    const length = countChars(value);
    if (length > GLOSSARY_MAX_CHARS) problems.push({ field, reason: 'too_long', length });
  }
  return problems;
}
