import { ensureSpeechAudio, sentencesOf, type SentenceSetName } from '../support/tts.js';
import { failSentence, failedSentences, mainRows, overriddenSentences, pipRows, waitForSettledCaptions } from './captionRows.js';
import { judgeCaptions, judgePip, type ShownRow, type Violation } from './captionVerdict.js';
import {
  captionEntries,
  captionTexts,
  captionTimeline,
  expect,
  startSystemAudio,
  stopButton,
  test,
  type Harness,
} from './fixtures.js';
import { overrideTranslations, translationCalls, type OverrideRule, type TranslationCall } from './translationOverride.js';

/**
 * IQA-301 / IQA-302 (AC-1, AC-2, AC-3, AC-6): Korean and Japanese drama material played through 系统声音 against
 * the real dev speech and chat-model services, three independent runs each (fresh browser context, retries 0).
 * Japanese source text is detected by kana (an all-Han untranslated Japanese sentence cannot be told from Chinese;
 * accepted limitation). The first Korean run also opens the caption window and compares it with the main page.
 *
 * Feature 013: a sentence the page marks as “⚠ 这句没能翻译” (its final translation failed, real service or injected)
 * is not a violation and counts as its sentence — at most one per run (captionVerdict.ts). TOL-1 / TOL-2 inject the
 * failure of chosen sentences' final translations; every other request goes to the real services.
 */

const LEAD_IN_MS = 6_000;
const SOURCE_SCRIPT: Record<'ko-drama' | 'ja-drama', RegExp> = {
  'ko-drama': /\p{Script=Hangul}/u,
  'ja-drama': /[\p{Script=Hiragana}\p{Script=Katakana}]/u,
};

type PipRow = [string, string, string, string];

interface DramaRun {
  /** Only-Chinese verdict of the main page and, when open, of the caption window (counts and positions only). */
  violations: Violation[];
  /** Main-page and caption-window rows read before stopping. */
  rows: ShownRow[];
  pip: ShownRow[];
  calls: TranslationCall[];
}

async function runDrama(
  harness: Harness,
  set: 'ko-drama' | 'ja-drama',
  options: { withPip: boolean; rules: OverrideRule[] },
): Promise<DramaRun> {
  test.setTimeout(180_000);
  const { page, context } = harness;
  const sentences = sentencesOf(set);
  const audio = await ensureSpeechAudio(set);
  const source = SOURCE_SCRIPT[set];
  if (options.rules.length > 0) await overrideTranslations(context, options.rules);

  const zero = await startSystemAudio(harness, set, LEAD_IN_MS);
  let pipOpenedAt = 0;
  if (options.withPip) {
    await page.locator('#pip-button').click();
    await expect.poll(() => page.evaluate<boolean>('!!documentPictureInPicture.window')).toBe(true);
    pipOpenedAt = Date.now();
  }
  await waitForSettledCaptions(page, sentences.length, 120_000);
  const remaining = zero + audio.durationMs - 1_000 - Date.now();
  if (remaining > 0) await page.waitForTimeout(remaining);
  const timeline = await captionTimeline(page);
  const rows = await mainRows(page);
  const pip = options.withPip ? await pipRows(page) : [];
  const pending = [...(await captionTexts(page, 'interim')), ...(await captionTexts(page, 'finalizing'))];
  const samples = options.withPip
    ? await page.evaluate<{ at: number; main: PipRow[]; pip: PipRow[] }[]>('window.__rtmt.pip.samples.slice()')
    : [];
  const calls = options.rules.length > 0 ? await translationCalls(page) : [];
  await stopButton(page).click();

  // Counts only in the assertion messages (no caption content in the report).
  const isSourceTrace = (text: string) => source.test(text) || sentences.includes(text.trim());
  const violations = judgeCaptions({ sentenceCount: sentences.length, examined: [], timeline, rows, isSourceTrace });
  expect(timeline.filter((event) => event.kind === 'notice').length, 'notices').toBe(0);
  expect(captionEntries(timeline).length, 'caption entries with text').toBe(sentences.length);
  expect(pending.filter((text) => text.trim()).length, 'interim captions left').toBe(0);

  if (options.withPip) {
    const open = samples.filter((sample) => sample.at >= pipOpenedAt);
    expect(open.length, 'caption window samples').toBeGreaterThan(0);
    violations.push(...judgePip(open, pipOpenedAt, { sentenceCount: sentences.length, isSourceTrace }));
  }
  return { violations, rows, pip, calls };
}

for (const set of ['ko-drama', 'ja-drama'] as const satisfies readonly SentenceSetName[]) {
  const language = set === 'ko-drama' ? '韩语' : '日语';
  test.describe(`${language}素材：定稿字幕全部是中文（系统声音，真实服务）`, () => {
    test.use({ audioSet: set });

    for (const run of [1, 2, 3]) {
      const withPip = set === 'ko-drama' && run === 1;
      test(`${set === 'ko-drama' ? 'IQA-301' : 'IQA-302'} 第 ${run} 次运行${withPip ? '（小窗打开）' : ''}：每条定稿是中文、无提示，任何时刻不出现${set === 'ko-drama' ? '谚文' : '假名'}或原句`, async ({
        harness,
      }) => {
        const { violations } = await runDrama(harness, set, { withPip, rules: [] });
        expect(violations, 'only-Chinese checks').toEqual([]);
      });
    }
  });
}

test.describe('只显示中文检查遇到没能翻译的句子（系统声音，真实服务，只让指定句的定稿翻译失败）', () => {
  test.describe('韩语素材', () => {
    test.use({ audioSet: 'ko-drama' });

    test('TOL-1 第 3 句没能翻译（小窗打开）：主页面与小窗都只把它标为“这句没能翻译”，只显示中文检查通过', async ({ harness }) => {
      const { violations, rows, pip, calls } = await runDrama(harness, 'ko-drama', { withPip: true, rules: [failSentence(3)] });
      expect(overriddenSentences(calls), 'injected failure hit sentence 3').toEqual([3]);
      expect(failedSentences(rows), 'main page: marked failed sentence').toEqual([3]);
      expect(failedSentences(pip), 'caption window: marked failed sentence').toEqual([3]);
      expect(violations, 'only-Chinese checks').toEqual([]);
    });
  });

  test.describe('日语素材', () => {
    test.use({ audioSet: 'ja-drama' });

    test('TOL-2 第 2、5 句没能翻译：失败句超过 1 句，只显示中文检查恰好报出失败句过多', async ({ harness }) => {
      const { violations, rows, calls } = await runDrama(harness, 'ja-drama', { withPip: false, rules: [failSentence(2), failSentence(5)] });
      expect(overriddenSentences(calls), 'injected failures hit sentences 2 and 5').toEqual([2, 5]);
      expect(failedSentences(rows), 'main page: marked failed sentences').toEqual([2, 5]);
      expect(violations, 'only-Chinese checks').toEqual([{ rule: 'failed-limit', failed: 2 }]);
    });
  });
});
