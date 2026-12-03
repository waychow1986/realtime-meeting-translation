import { annotationsOf, ensureSpeechAudio, sentencesOf } from '../support/tts.js';
import {
  failSentence,
  failedSentences,
  failedSourceTexts,
  mainRows,
  overriddenSentences,
  waitForSettledCaptions,
} from './captionRows.js';
import {
  judgeCaptions,
  judgeMeaning,
  judgeOrder,
  settledSlots,
  unexplainedSourceWindows,
  type ShownRow,
  type Violation,
} from './captionVerdict.js';
import {
  RUNNING,
  captionTexts,
  captionTimeline,
  captureStartedAt,
  expect,
  hanRatio,
  startButton,
  statusText,
  stopButton,
  test,
  waitUntilAudioOffset,
  type Harness,
} from './fixtures.js';
import { overrideTranslations, translationCalls, type OverrideRule, type TranslationCall } from './translationOverride.js';

test.use({ audioSet: 'meeting' });

/**
 * IQA-002/004/005 with the six-sentence meeting material through the fake microphone, real dev services.
 *
 * Feature 013: a sentence the page marks as “⚠ 这句没能翻译” counts as its sentence and its recognized text on the
 * page is not a violation — at most one per run, never sentence 1 (the sentence whose streaming this case examines);
 * it must turn failed within 30 s after it was spoken and not change afterwards (captionVerdict.ts). TOL-3 / TOL-4
 * inject the failure of one sentence's final translation; every other request goes to the real services.
 */

/** Latin spellings the reference translation may legitimately keep (names, quarter abbreviations). */
const ALLOWED_LATIN = /Michael|Q3/gi;

/** The sentence whose streaming IQA-002 examines (1-based). */
const EXAMINED = [1];

interface MeetingRun {
  violations: Violation[];
  rows: ShownRow[];
  calls: TranslationCall[];
}

async function runMeeting(harness: Harness, rules: OverrideRule[]): Promise<MeetingRun> {
  const { page, context } = harness;
  const audio = await ensureSpeechAudio('meeting');
  const annotations = annotationsOf('meeting');
  const sentences = sentencesOf('meeting');
  expect(audio.timings).toHaveLength(sentences.length);
  const s1 = audio.timings[0]!;
  expect(s1.endMs - s1.startMs).toBeGreaterThanOrEqual(8_000);
  if (rules.length > 0) await overrideTranslations(context, rules);

  const partialRequests: number[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && /"kind"\s*:\s*"partial"/.test(request.postData() ?? '')) partialRequests.push(Date.now());
  });

  await page.goto('/');
  await startButton(page).click();
  await expect(statusText(page)).toHaveText(RUNNING, { timeout: 10_000 });
  const t0 = await captureStartedAt(page);

  // AC-05: wait for all six sentences to settle, then let the trailing silence pass (but stop before the WAV replays).
  await waitForSettledCaptions(page, sentences.length, 120_000);
  await waitUntilAudioOffset(page, audio.durationMs);
  const rows = await mainRows(page);
  const pending = [...(await captionTexts(page, 'interim')), ...(await captionTexts(page, 'finalizing'))];
  const timeline = await captionTimeline(page);
  const calls = rules.length > 0 ? await translationCalls(page) : [];
  await stopButton(page).click();

  // IQA-002 (AC-02): the first caption appears and keeps changing while S1 is still being spoken.
  const s1End = t0 + s1.endMs;
  const firstCaption = timeline.filter((event) => event.index === 0 && event.text.trim());
  expect(firstCaption.length).toBeGreaterThan(0);
  expect(firstCaption[0]!.at).toBeLessThan(s1End);
  const textsDuringS1 = new Set(firstCaption.filter((event) => event.at < s1End).map((event) => event.text));
  expect(textsDuringS1.size).toBeGreaterThanOrEqual(2);
  expect(partialRequests.filter((at) => at < s1End).length).toBeGreaterThanOrEqual(1);

  // IQA-005 (AC-05): exactly one settled entry per sentence (Chinese final, or the one marked failed sentence), in
  // order, nothing left half-way; the failed sentence turned failed within 30 s and never changed afterwards.
  expect(pending.filter((text) => text.trim()).length, 'interim captions left').toBe(0);
  const slots = settledSlots(rows);
  const violations = judgeCaptions({
    sentenceCount: sentences.length,
    examined: EXAMINED,
    timeline,
    rows,
    // The source text of this English material is judged on the page text below (4-word windows), as before.
    isSourceTrace: () => false,
    // Chinese is judged by the Han ratio of the meaning check below, as before.
    isChineseFinal: () => true,
    timing: { sentenceEndsAt: audio.timings.map((timing) => t0 + timing.endMs), limitMs: 30_000 },
    stability: true,
  });
  violations.push(...judgeOrder(slots, annotations.map((annotation) => new RegExp(annotation.anchor, 'i'))));
  // A Chinese final caption never changes after it was marked final.
  const finalIndexes = new Set(timeline.filter((event) => event.status === 'final').map((event) => event.index));
  for (const index of finalIndexes) {
    const events = timeline.filter((event) => event.index === index);
    const firstFinal = events.findIndex((event) => event.status === 'final');
    expect(new Set(events.slice(firstFinal).map((event) => event.text)).size, `caption entry ${index} after its final`).toBe(1);
  }

  // IQA-004 (AC-04): every Chinese final is Chinese and carries all key points of its own sentence's reference.
  violations.push(
    ...judgeMeaning(slots, (text, sentence) => {
      const annotation = annotations[sentence - 1];
      if (!annotation) return [];
      const failed: ('han-ratio' | 'key-point')[] = [];
      if (hanRatio(text.replace(ALLOWED_LATIN, '')) < 0.7) failed.push('han-ratio');
      for (const keyPoint of annotation.keyPoints) if (!new RegExp(keyPoint, 'i').test(text)) failed.push('key-point');
      return failed;
    }),
  );
  // No 4 consecutive words of a spoken sentence on the page, except inside the marked failed sentence.
  const pageText = await page.locator('body').innerText();
  expect(unexplainedSourceWindows(pageText, await failedSourceTexts(page), sentences, 4), 'source 4-word windows on the page').toBe(0);
  return { violations, rows, calls };
}

test('IQA-002/004/005 六句会议发言：句中流式更新中文字幕，定稿与含义一致，按顺序不重不漏', async ({ harness }) => {
  const { violations } = await runMeeting(harness, []);
  expect(violations, 'only-Chinese, count, order and meaning checks').toEqual([]);
});

test.describe('只显示中文检查遇到没能翻译的句子（麦克风，真实服务，只让指定句的定稿翻译失败）', () => {
  test('TOL-3 会议第 4 句没能翻译：按“中文定稿 + 失败句”计句数与顺序，失败句按时进入失败且不再变化，检查通过', async ({ harness }) => {
    const { violations, rows, calls } = await runMeeting(harness, [failSentence(4)]);
    expect(overriddenSentences(calls), 'injected failure hit sentence 4').toEqual([4]);
    expect(failedSentences(rows), 'marked failed sentence').toEqual([4]);
    expect(violations, 'only-Chinese, count, order and meaning checks').toEqual([]);
  });

  test('TOL-4 专门在考的第 1 句没能翻译：检查恰好报出“在考的句子没能翻译”', async ({ harness }) => {
    const { violations, rows, calls } = await runMeeting(harness, [failSentence(1)]);
    expect(overriddenSentences(calls), 'injected failure hit sentence 1').toEqual([1]);
    expect(failedSentences(rows), 'marked failed sentence').toEqual([1]);
    expect(violations, 'only-Chinese, count, order and meaning checks').toEqual([{ rule: 'examined-failed', sentence: 1 }]);
  });
});
