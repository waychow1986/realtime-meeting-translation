import type { GlossaryTerm } from '../../shared/glossary.js';

/** A glossary entry found in the recognised text; only these pairs are sent to the model (TD-1009). */
export interface MatchedTerm {
  source: string;
  target: string;
}

export interface GlossaryMatcher {
  /** Terms occurring in `text`, each once, in order of first occurrence. */
  match(text: string): MatchedTerm[];
}

/** Scripts written without spaces between words: matched as continuous text, no word boundary (A-7, plan §9.3 item 1). */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const WORD_CHAR = /[\p{L}\p{N}]/u;
const BOUNDARY_CHAR = /[\p{L}\p{N}\p{M}]/u;

function needsBoundary(ch: string | undefined): boolean {
  return ch !== undefined && WORD_CHAR.test(ch) && !UNSPACED.test(ch);
}

/**
 * Whether a neighbouring character continues the same word. Han, kana and Hangul are written directly against
 * Latin words ("Apolloの", "Apollo는", "发布Apollo"), so they end a Latin word instead of extending it (FR-025).
 */
function continuesWord(ch: string | undefined): boolean {
  return ch !== undefined && BOUNDARY_CHAR.test(ch) && !UNSPACED.test(ch);
}

interface TrieNode {
  next: Map<string, TrieNode>;
  /** Index into the entry list when a source ends here. */
  entry?: number;
}

interface Entry {
  out: MatchedTerm;
  leadBoundary: boolean;
  tailBoundary: boolean;
}

/** Code points of NFC text, each folded to lower case for case-insensitive comparison. */
function fold(text: string): string[] {
  return [...text.normalize('NFC')].map((ch) => ch.toLowerCase());
}

/**
 * Leftmost-longest scan over a code point trie (TD-1007): at each position the longest source that also satisfies
 * its word boundaries wins (A-5). Sources whose first/last character is a letter or digit of a space-separated script
 * only match as whole words (FR-021), where Han, kana and Hangul neighbours count as word ends (FR-025); Han, kana and
 * Hangul edges match inside continuous text (A-7).
 * A trie is used instead of one large regular expression because V8 needs ~0.5 s to compile a 500-way
 * alternation with per-term lookarounds; this scan is linear in text length × longest source.
 */
export function compileMatcher(terms: readonly GlossaryTerm[]): GlossaryMatcher {
  const root: TrieNode = { next: new Map() };
  const entries: Entry[] = [];
  for (const t of terms) {
    const chars = [...t.source.normalize('NFC')];
    if (chars.length === 0) continue;
    let node = root;
    for (const ch of fold(t.source)) {
      let child = node.next.get(ch);
      if (!child) {
        child = { next: new Map() };
        node.next.set(ch, child);
      }
      node = child;
    }
    if (node.entry !== undefined) continue; // same source key twice: keep the first
    node.entry = entries.length;
    entries.push({
      out: { source: t.source, target: t.target },
      leadBoundary: needsBoundary(chars[0]),
      tailBoundary: needsBoundary(chars[chars.length - 1]),
    });
  }
  if (entries.length === 0) return { match: () => [] };

  return {
    match(text) {
      const raw = [...text.normalize('NFC')];
      const folded = raw.map((ch) => ch.toLowerCase());
      const found: MatchedTerm[] = [];
      const seen = new Set<number>();
      let i = 0;
      while (i < folded.length) {
        const prevIsWord = i > 0 && continuesWord(raw[i - 1]);
        let node: TrieNode | undefined = root;
        let best: { entry: number; end: number } | undefined;
        for (let j = i; j < folded.length && node; j += 1) {
          node = node.next.get(folded[j] ?? '');
          if (node?.entry === undefined) continue;
          const entry = entries[node.entry];
          if (!entry) continue;
          if (entry.leadBoundary && prevIsWord) continue;
          if (entry.tailBoundary && continuesWord(raw[j + 1])) continue;
          best = { entry: node.entry, end: j + 1 };
        }
        if (!best) {
          i += 1;
          continue;
        }
        if (!seen.has(best.entry)) {
          seen.add(best.entry);
          const entry = entries[best.entry];
          if (entry) found.push(entry.out);
        }
        i = best.end;
      }
      return found;
    },
  };
}
