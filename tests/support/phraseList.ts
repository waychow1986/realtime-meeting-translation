/**
 * Where the Speech SDK (1.53) puts the phrase list inside the JSON body of a `speech.context` WebSocket message:
 * `dgi.groups[type = "Generic"].items[].text` (verified on the real service by speechPhraseList.int.test.ts, H3).
 * Returns undefined when the message carries no phrase list.
 */
export function phrasesInContext(context: unknown): string[] | undefined {
  const dgi = (context as { dgi?: { groups?: Array<{ type?: string; items?: Array<{ text?: string }> }> } } | null)?.dgi;
  const texts = dgi?.groups
    ?.filter((g) => g.type === 'Generic')
    .flatMap((g) => g.items ?? [])
    .map((i) => i.text ?? '');
  return texts && texts.length > 0 ? texts : undefined;
}
