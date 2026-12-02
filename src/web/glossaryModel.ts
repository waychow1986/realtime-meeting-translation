import {
  GLOSSARY_MAX_CHARS,
  GLOSSARY_MAX_TERMS,
  checkTermInput,
  countChars,
  sourceKey,
  trimTermText,
  type GlossaryTerm,
  type TermInput,
} from '../shared/glossary.js';
import { GLOSSARY_MESSAGES as M } from './messages.js';

/** Pure view logic of the glossary panel (plan §4 step 6); the DOM lives in glossaryPanel.ts. */

const collator = new Intl.Collator('en', { sensitivity: 'base', numeric: true });

/** Alphabetical by source, case-insensitive; ties by id so the order is stable (FR-003, TD-1014). */
export function sortTerms(terms: readonly GlossaryTerm[]): GlossaryTerm[] {
  return [...terms].sort((a, b) => collator.compare(a.source, b.source) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Source or target contains the query, ignoring case; an empty query shows everything (FR-005, A-3). */
export function filterTerms(terms: readonly GlossaryTerm[], query: string): GlossaryTerm[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...terms];
  return terms.filter((t) => t.source.toLowerCase().includes(q) || t.target.toLowerCase().includes(q));
}

export function countText({ total, shown, searching }: { total: number; shown: number; searching: boolean }): string {
  return (searching ? M.countFound(shown) : '') + M.count(total) + (total >= GLOSSARY_MAX_TERMS ? M.countFull : '');
}

export interface FieldErrors {
  source?: string;
  target?: string;
}

/** In-place reasons why a term cannot be saved, checked in the page before submitting (LF-006, plan §2.6). */
export function fieldErrors(input: TermInput, terms: readonly GlossaryTerm[], selfId: string | null): FieldErrors {
  const errors: FieldErrors = {};
  for (const p of checkTermInput(input)) {
    if (p.field === 'source') errors.source = p.reason === 'empty' ? M.sourceEmpty : M.sourceTooLong(p.length ?? 0);
    else errors.target = p.reason === 'empty' ? M.targetEmpty : M.targetTooLong(p.length ?? 0);
  }
  if (!errors.source) {
    const key = sourceKey(input.source);
    const dup = terms.find((t) => t.id !== selfId && sourceKey(t.source) === key);
    if (dup) errors.source = M.duplicate(dup.source, dup.target);
  }
  return errors;
}

export function lengthText(value: string): string {
  return `${countChars(trimTermText(value))} / ${GLOSSARY_MAX_CHARS}`;
}

export function isOverLength(value: string): boolean {
  return countChars(trimTermText(value)) > GLOSSARY_MAX_CHARS;
}

/** Lines of the confirmation shown after saving (FR-012). */
export function savedMessage(source: string, target: string, listening: boolean): string[] {
  return listening ? [M.saved(source, target), M.listeningHint] : [M.saved(source, target)];
}

export function deletedMessage(source: string, listening: boolean): string[] {
  return listening ? [M.deleted(source), M.listeningHint] : [M.deleted(source)];
}

/** Anything typed in a new row, or any change to an existing one, counts as unsaved (FR-014). */
export function isDirty(current: TermInput, original: TermInput | null): boolean {
  const base = original ?? { source: '', target: '' };
  return current.source !== base.source || current.target !== base.target;
}
