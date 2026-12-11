import { describe, expect, it } from 'vitest';
import type { TranscriptEntry } from '../../src/web/captionTranscript.js';
import { exportFileName, exportLanguageLabel, formatExport } from '../../src/web/exportText.js';

/** Local wall-clock time (the result does not depend on the process time zone). */
function at(hours: number, minutes: number, seconds: number, ms = 0, day = 25): number {
  return new Date(2026, 10, day, hours, minutes, seconds, ms).getTime();
}

/** language: the code the sentence was translated with (015); null = the recognizer gave none. */
function entry(id: number, text: string, finalizedAt: number, language: string | null = 'en-US'): TranscriptEntry {
  return { id, kind: 'caption', text, finalizedAt, ...(language === null ? {} : { sourceLanguage: language }) };
}

function failed(id: number, source: string, judgedAt: number, language: string | null = 'en-US'): TranscriptEntry {
  return { id, kind: 'failed', text: source, finalizedAt: judgedAt, ...(language === null ? {} : { sourceLanguage: language }) };
}

const EXPORTED_AT = new Date(2026, 10, 25, 16, 2, 10);

function lines(text: string): string[] {
  return text.split('\n');
}

describe('formatExport', () => {
  it('writes the export date once, a blank line, then one "HH:MM:SS text" line per caption, each ending in \\n', () => {
    const text = formatExport(
      [entry(1, '我们下午三点开始讨论预算。', at(14, 5, 32)), entry(2, '下一项是人员安排。', at(14, 5, 40))],
      EXPORTED_AT,
    );
    expect(text).toBe('导出日期：2026-11-25\n\n14:05:32 【英语】我们下午三点开始讨论预算。\n14:05:40 【英语】下一项是人员安排。\n');
  });

  it('uses the local clock, 24-hour, two digits per field', () => {
    const text = formatExport(
      [entry(1, '早', at(9, 5, 7)), entry(2, '晚', at(23, 59, 59))],
      new Date(2026, 0, 3, 23, 59, 59, 500),
    );
    expect(lines(text)).toEqual(['导出日期：2026-01-03', '', '09:05:07 【英语】早', '23:59:59 【英语】晚', '']);
  });

  it('drops the fraction of a second instead of rounding', () => {
    const text = formatExport([entry(1, '一', at(14, 5, 32, 999))], EXPORTED_AT);
    expect(lines(text)[2]).toBe('14:05:32 【英语】一');
  });

  it('across midnight writes only the export date (once) and time of day on each line', () => {
    const text = formatExport(
      [entry(1, '午夜前', at(23, 59, 58)), entry(2, '午夜后', at(0, 0, 5, 0, 26))],
      new Date(2026, 10, 26, 0, 1, 0),
    );
    expect(lines(text)).toEqual(['导出日期：2026-11-26', '', '23:59:58 【英语】午夜前', '00:00:05 【英语】午夜后', '']);
    expect(text.match(/导出日期/g)).toHaveLength(1);
  });

  it('keeps the exact caption text and writes each line break inside a caption as one space', () => {
    const text = formatExport(
      [entry(1, '第一行\r\n第二行\n第三行\r第四行\u2028第五行\u2029第六行', at(10, 0, 0)), entry(2, '含😀的字幕', at(10, 0, 1))],
      EXPORTED_AT,
    );
    expect(lines(text).slice(2)).toEqual(['10:00:00 【英语】第一行 第二行 第三行 第四行 第五行 第六行', '10:00:01 【英语】含😀的字幕', '']);
  });

  it('orders lines by caption id (page order), not by input order', () => {
    const text = formatExport([entry(3, '三', at(10, 0, 3)), entry(1, '一', at(10, 0, 1)), entry(2, '二', at(10, 0, 2))], EXPORTED_AT);
    expect(lines(text).slice(2, 5)).toEqual(['10:00:01 【英语】一', '10:00:02 【英语】二', '10:00:03 【英语】三']);
  });

  describe('captions that became final out of page order (D-1 / TD-911)', () => {
    it('a single overtaken caption takes the earliest final time among the captions after it', () => {
      const text = formatExport(
        [entry(1, '一', at(14, 5, 41)), entry(2, '二', at(14, 5, 38)), entry(3, '三', at(14, 5, 45))],
        EXPORTED_AT,
      );
      expect(lines(text).slice(2, 5)).toEqual(['14:05:38 【英语】一', '14:05:38 【英语】二', '14:05:45 【英语】三']);
    });

    it('several consecutive overtaken captions all take the earliest later final time; others keep their own', () => {
      const text = formatExport(
        [
          entry(1, '一', at(10, 0, 20)),
          entry(2, '二', at(10, 0, 21)),
          entry(3, '三', at(10, 0, 12)),
          entry(4, '四', at(10, 0, 25)),
        ],
        EXPORTED_AT,
      );
      expect(lines(text).slice(2, 6)).toEqual(['10:00:12 【英语】一', '10:00:12 【英语】二', '10:00:12 【英语】三', '10:00:25 【英语】四']);
    });

    it('millisecond reversal within the same second stays in that second', () => {
      const text = formatExport([entry(1, '一', at(14, 5, 32, 900)), entry(2, '二', at(14, 5, 32, 100))], EXPORTED_AT);
      expect(lines(text).slice(2, 4)).toEqual(['14:05:32 【英语】一', '14:05:32 【英语】二']);
    });

    it('when the last caption became final first, every earlier line takes its time', () => {
      const text = formatExport(
        [entry(1, '一', at(10, 0, 10)), entry(2, '二', at(10, 0, 12)), entry(3, '三', at(10, 0, 5))],
        EXPORTED_AT,
      );
      expect(lines(text).slice(2, 5)).toEqual(['10:00:05 【英语】一', '10:00:05 【英语】二', '10:00:05 【英语】三']);
    });

    it('a caption that was not overtaken keeps its own final time', () => {
      const text = formatExport(
        [entry(1, '一', at(10, 0, 1)), entry(2, '二', at(10, 0, 9)), entry(3, '三', at(10, 0, 4)), entry(4, '四', at(10, 0, 8))],
        EXPORTED_AT,
      );
      expect(lines(text).slice(2, 6)).toEqual(['10:00:01 【英语】一', '10:00:04 【英语】二', '10:00:04 【英语】三', '10:00:08 【英语】四']);
    });
  });
});

describe('formatExport with failed sentences (012 FR-014～FR-016)', () => {
  it('writes a failed sentence as "HH:MM:SS 【这句没能翻译】原文：<source>" between its neighbours', () => {
    const text = formatExport(
      [
        entry(1, '我们下午三点开始讨论预算。', at(14, 5, 32)),
        failed(2, 'Next, the hiring plan for the third quarter.', at(14, 5, 41)),
        entry(3, '最后是办公室搬迁。', at(14, 5, 50)),
      ],
      EXPORTED_AT,
    );
    expect(text).toBe(
      '导出日期：2026-11-25\n\n' +
        '14:05:32 【英语】我们下午三点开始讨论预算。\n' +
        '14:05:41 【英语】【这句没能翻译】原文：Next, the hiring plan for the third quarter.\n' +
        '14:05:50 【英语】最后是办公室搬迁。\n',
    );
  });

  it('writes each line break inside the source text as one space', () => {
    const text = formatExport([failed(1, 'one\r\ntwo\nthree\rfour\u2028five\u2029six', at(10, 0, 0))], EXPORTED_AT);
    expect(lines(text)[2]).toBe('10:00:00 【英语】【这句没能翻译】原文：one two three four five six');
  });

  it('keeps times non-decreasing across both kinds of lines', () => {
    const text = formatExport(
      [entry(1, '一', at(10, 0, 1)), failed(2, 'Two.', at(10, 0, 9)), entry(3, '三', at(10, 0, 4)), failed(4, 'Four.', at(10, 0, 8))],
      EXPORTED_AT,
    );
    expect(lines(text).slice(2, 6)).toEqual([
      '10:00:01 【英语】一',
      '10:00:04 【英语】【这句没能翻译】原文：Two.',
      '10:00:04 【英语】三',
      '10:00:08 【英语】【这句没能翻译】原文：Four.',
    ]);
  });

  it('exports a file holding only failed sentences', () => {
    const text = formatExport([failed(2, 'Two.', at(9, 0, 2)), failed(1, 'One.', at(9, 0, 1))], EXPORTED_AT);
    expect(lines(text)).toEqual([
      '导出日期：2026-11-25',
      '',
      '09:00:01 【英语】【这句没能翻译】原文：One.',
      '09:00:02 【英语】【这句没能翻译】原文：Two.',
      '',
    ]);
  });
});

describe('exportLanguageLabel (015 FR-004～FR-006)', () => {
  it.each([
    ['en-US', '英语'],
    ['en-GB', '英语'],
    ['en', '英语'],
    ['zh-CN', '中文'],
    ['zh-TW', '中文'],
    ['zh-HK', '中文'],
    ['zh-Hans-CN', '中文'],
    ['ja-JP', '日语'],
    ['ko-KR', '韩语'],
  ])('writes %s as %s, without telling regional variants apart', (code, label) => {
    expect(exportLanguageLabel(code)).toBe(label);
  });

  it.each(['fr-FR', 'de', 'yue-HK', 'eng'])('writes a language outside the four names as its code (%s)', (code) => {
    expect(exportLanguageLabel(code)).toBe(code);
  });

  it.each([undefined, '', 'EN-US', 'x】y', 'en-US\n', 'en_US', 'english', 'e'])(
    'writes "语言未识别" when the language is missing or not a language code (%j)',
    (code) => {
      expect(exportLanguageLabel(code)).toBe('语言未识别');
    },
  );
});

describe('formatExport with the source language (015 FR-001～FR-006)', () => {
  it('writes 【<语言>】 right after "HH:MM:SS " on every caption line', () => {
    const text = formatExport(
      [
        entry(1, '首先回顾上季度的销售业绩。', at(10, 5, 12), 'en-US'),
        entry(2, '明年夏天全家人打算去北海道旅行。', at(10, 5, 20), 'ja-JP'),
        entry(3, '火车晚到了一个小时。', at(10, 5, 28), 'ko-KR'),
        entry(4, '接下来讨论招聘计划。', at(10, 5, 35), 'zh-CN'),
      ],
      EXPORTED_AT,
    );
    expect(lines(text)).toEqual([
      '导出日期：2026-11-25',
      '',
      '10:05:12 【英语】首先回顾上季度的销售业绩。',
      '10:05:20 【日语】明年夏天全家人打算去北海道旅行。',
      '10:05:28 【韩语】火车晚到了一个小时。',
      '10:05:35 【中文】接下来讨论招聘计划。',
      '',
    ]);
  });

  it('puts the language before 【这句没能翻译】 on a failed line', () => {
    const text = formatExport([failed(1, '来年の夏、北海道へ行きます。', at(10, 5, 20), 'ja-JP')], EXPORTED_AT);
    expect(lines(text)[2]).toBe('10:05:20 【日语】【这句没能翻译】原文：来年の夏、北海道へ行きます。');
  });

  it('still exports sentences without a language, written as 【语言未识别】', () => {
    const text = formatExport([entry(1, '一', at(10, 0, 1), null), failed(2, 'Two.', at(10, 0, 2), null)], EXPORTED_AT);
    expect(lines(text)).toEqual([
      '导出日期：2026-11-25',
      '',
      '10:00:01 【语言未识别】一',
      '10:00:02 【语言未识别】【这句没能翻译】原文：Two.',
      '',
    ]);
  });

  it('writes an unexpected code as 【语言未识别】 so nothing odd reaches the line', () => {
    const text = formatExport([entry(1, '一', at(10, 0, 1), 'x】\ny')], EXPORTED_AT);
    expect(lines(text)).toEqual(['导出日期：2026-11-25', '', '10:00:01 【语言未识别】一', '']);
  });

  it('writes a language outside the four names as its code', () => {
    const text = formatExport([entry(1, '我们开始吧。', at(10, 0, 1), 'fr-FR')], EXPORTED_AT);
    expect(lines(text)[2]).toBe('10:00:01 【fr-FR】我们开始吧。');
  });

  it('without the label every line is exactly what it was before (FR-007)', () => {
    const entries = [
      entry(1, '一\n行', at(10, 0, 9), 'ja-JP'),
      failed(2, 'Two.', at(10, 0, 4), 'ko-KR'),
      entry(3, '三', at(10, 0, 5), null),
      entry(4, '四', at(10, 0, 8), 'de'),
    ];
    const stripped = lines(formatExport(entries, EXPORTED_AT)).map((line) => line.replace(/^(\d\d:\d\d:\d\d )【[^】]*】/, '$1'));
    expect(stripped).toEqual([
      '导出日期：2026-11-25',
      '',
      '10:00:04 一 行',
      '10:00:04 【这句没能翻译】原文：Two.',
      '10:00:05 三',
      '10:00:08 四',
      '',
    ]);
  });
});

describe('exportFileName', () => {
  it('is 字幕-YYYYMMDD-HHMMSS.txt in local time', () => {
    expect(exportFileName(new Date(2026, 10, 25, 16, 2, 10, 999))).toBe('字幕-20261125-160210.txt');
    expect(exportFileName(new Date(2026, 0, 3, 9, 5, 7))).toBe('字幕-20260103-090507.txt');
  });
});
