# 编码计划：“只显示中文”类测试遇到翻译偶发失败时误报（Feature 013-v1）

> 依据：意图第 2 版（已确认，AC-1～AC-10）、`spec.md`（FR-001～FR-014、PQ-001 人的答案“调整”）、`.ai-delivery/system-current.md`（下称“现状”）、项目宪章与仓库现状。现状中已有的结构、约定与命令一律沿用，本计划只写本次改什么。本次**只改测试与测试的运行编排**，不改 `src/**`、接口、依赖、IaC、服务的部署方式。

> **第 2 版修订（实现会话以 `replan` 退回，测试环境 `chat-model` 被同时运行的端到端命令压到限流）**：第 1 版的步骤 1～8 已实现（提交 `3f758eb`），代码与用例本版不变。本版只修订：§0 摘要的“不改”、§4 新增步骤 9（端到端命令重新编排）与“不改的文件”、§5.2 `fullEndToEndCommands` 由 4 条改为 2 条（TD-1315）、§5.3 `functionalTests` 缩减为 TOL-1（TD-1316）、§6.6、§9.1 H3 改写并新增 H4、§9.2 新增配额风险。依据：`reports/implementation.md`“测试环境退回的判断”。

## 0. 结论摘要

- **误报有两个来源，都要改**（仓库现状核对结果）：
  1. **判定**：4 个文件的“只显示中文 / 不出现原文”检查对所有字幕条目一视同仁，失败句（`li.caption[data-status="failed"]`，文字为“⚠ 这句没能翻译”+ 识别原文）含谚文 / 假名 / 英文原句，于是判不通过；句数检查只数 `data-status="final"`，失败句那一句不算，于是“少一句”。
  2. **等待**：这些用例都先 `waitForFinalCaptions(page, 句数)`（`tests/e2e/fixtures.ts`）等到“中文定稿条数 ≥ 句数”。有 1 句失败时永远只有 句数−1 条定稿，用例要等满 120 秒超时才失败。只改判定不改等待，误报仍在。
- **做法**：新增一个不依赖 Playwright 的纯判定模块 `tests/e2e/captionVerdict.ts`，把“哪些条目算已标明的失败句、豁免什么、失败句上限、专门在考的句子、句数与顺序、失败句的时限与稳定、小窗比对、导出比对”写成返回**违规记录**（只有规则名、计数与位置，不含任何文字）的函数；4 个文件中涉及的检查改为调用它，并断言违规记录为空。等待改为“中文定稿 + 已标明的失败句 ≥ 句数”（`waitForSettledCaptions`）。
- **没有失败句时判定不变**（AC-9 / FR-005）：模块在没有失败句时与原检查逐条等价；其余与本次无关的检查（流式时序、跟随滚动、提示样式、重译次数等）原样保留。
- **怎么证明**：
  - 单元测试 `tests/unit/captionVerdict.test.ts`：用按真实 DOM 形态构造的时间线 / 条目逐条覆盖 AC-1～AC-10 与 FR-013、FR-014 的通过与不通过情形（含产品正常时造不出来的“未标明的原文”等反例）。
  - 真实服务端到端核验 `TOL-1`～`TOL-6`（加在这 4 个文件里，沿用 `translationOverride.ts` 只让指定句的定稿请求失败，其余走真实服务，意图假设 4）：1 句非考点失败时 4 个文件的检查都通过（含小窗与导出），考点句失败、失败 2 句时判定恰好报出对应违规。
- **端到端运行编排（第 2 版）**：测试环境中全量命令、`functionalTests` 与冒烟同时运行，共用 `chat-model` 测试实例约每分钟 300 次请求的上限；第 1 版下最多 6 个页面同时翻译（约每分钟 390 次），句子被限流后标为没能翻译，连没改的用例也失败。改为全量 2 条命令 + `functionalTests` 只跑 TOL-1，同时翻译的页面最多 4 个（约每分钟 260 次），见 §5.2、§5.3。不放宽断言、不加重跑（FR-009、FR-012）。
- **不改**：`src/**`、`docs/dependencies.json`、`infra/**`、`scripts/**`、Playwright / Vitest 配置、4 个文件以外的用例、`.ai-delivery/smoke/**`。`docs/deployment.json` 只改 `fullEndToEndCommands`（第 2 版，TD-1315）。
- **规模**：一次交付即可完成，不拆分（§10）。

## 1. 现状要点（只列与本次相关、决定做法的事实）

| 事实 | 出处 | 对本次的影响 |
| --- | --- | --- |
| 失败句 DOM：`li.caption[data-status="failed"]` 内 `span.caption-failed-label`（文字“⚠ 这句没能翻译”）+ `span.caption-failed-source`（识别原文，可带 `lang`）；`textContent` = `⚠ 这句没能翻译` + 原文 | 现状 §7.1；`tests/e2e/failedCaption.spec.ts` `expectFailedRow` | 识别“已标明的失败句”只看状态与标签（FR-001、FR-002） |
| 失败句判定前继续显示最后一条临时译文（`finalizing`），判定后为终态 `failed`，不再变化、不移出 | 现状 §8.2 | 失败前的事件照临时字幕规则查（FR-003、意图假设 2）；失败后的稳定检查（FR-014） |
| 小窗经 `MirroredCaptionView` 同步 `setFailed` | 现状 §8.5 | 小窗中的失败句与主页面逐次比对一致（FR-010） |
| 导出中失败句一行 `HH:MM:SS 【这句没能翻译】原文：识别原文` | 现状 §8.7 | FIN-1～FIN-4 导出比对（FR-013） |
| `INSTRUMENTATION` 时间线每条 `{ at, index, status, kind, text }`，没有 `data-segment-id`；小窗采样每行 `[segmentId, status, text, kind]` | `tests/e2e/fixtures.ts` | 时间线条目与页面条目对不上号 → 本次给时间线加 `id`（TD-1305） |
| `waitForFinalCaptions` 只数 `data-status="final"` 且有文字的条目 | `tests/e2e/fixtures.ts` | 等待改为“已落定”条目（TD-1304） |
| 失败注入：`overrideTranslations(context, [{ kind: 'final', sentence, attempt: 'all', action: 'error', code }])`，句序号 = 识别文字第一次出现在定稿请求中的顺序 | `tests/e2e/translationOverride.ts`、现状 §11 | TOL-1～TOL-6 的造数方式；不需要新的测试入口 |
| 冒烟 SMK-007 用 `-g "FIN-1"` 选 `captionFlow.spec.ts` 中的用例 | `.ai-delivery/smoke/index.json` | 新用例标题不得含“FIN-”，现有 FIN 用例标题不改（TD-1311） |
| 全量端到端 4 条命令按文件分组，`tests/unit/e2eCommands.test.ts` 要求每个 spec 文件恰在一条命令中 | 现状 §4 | 不新增 spec 文件；第 2 版把 4 条合并为 2 条（TD-1315），该单元测试不改即可检查 |
| 全量命令、`functionalTests` 与整组冒烟由平台**同时**执行，共用 `chat-model` 测试实例（50K TPM，`GlobalStandard`） | `runtime/candidate.md`；`infra/chat-model/main.tf`；依赖声明 `chat-model.sharing` | 同时翻译的页面数决定请求速率（§5.2 并发预算） |
| 一个持续翻译的页面约每分钟 65 次翻译请求；本机远程模式压测时约每分钟 300～320 次开始出现 `upstream_throttled`；测试环境退回时最多 6 个页面同时翻译（约每分钟 390 次） | `reports/implementation.md`“测试环境退回的判断”第 2～4 条 | 第 1 版 H3 不成立；同时持续翻译的页面须不超过 4 个（含冒烟） |
| 平台单条命令有时限；第 11 号 Feature 中单条约 45 分钟的命令“正好顶到时限”，退回意见要求每条明显短于 45 分钟 | `features/011-v1/plan.md` TD-1107、R3 | 合并后每条估计约 30 分钟（H4） |

“专门在考的句子”（spec 领域术语、意图假设 3）按各用例现状落到句序号（1 起，按发言顺序 = 页面落定条目顺序）：

| 用例 | 素材句数 | 专门在考的句子 |
| --- | --- | --- |
| IQA-301、IQA-302（chinese-only） | 6 | 无 |
| IQA-303、IQA-304（non-chinese） | 6 | 第 2 句 |
| IQA-305/307（non-chinese） | 6 | 第 2、3、4 句 |
| IQA-306（non-chinese，`long` 素材只有 1 句） | 1 | 第 1 句（即那唯一一句；第 3 个临时翻译属于这一句） |
| IQA-312（non-chinese） | 6 | 第 1 句 |
| IQA-002/004/005（streaming） | 6 | 第 1 句 |
| FIN-1～FIN-4（captionFlow） | 6 | 无 |

## 2. 技术决定

| 编号 | 决定 | 理由 / 出处 |
| --- | --- | --- |
| TD-1301 | 判定逻辑集中在新文件 `tests/e2e/captionVerdict.ts`：纯函数，只从 `../../src/shared/chineseText.js` 导入，不导入 `@playwright/test`；4 个文件与单元测试共用 | 4 个文件要按同一规则豁免、计数、比对（spec FR-001～FR-010）；纯函数才能在 `npm test` 中用构造的输入覆盖反例（AC-3～AC-7、AC-10），产品正常运行时造不出“未标明的原文” |
| TD-1302 | 判定函数返回 `Violation[]`（§3.2），每条只有规则名、计数、位置（条目序号、句序号、状态、行号）；用例以 `expect(violations, '<检查名>').toEqual([])` 断言 | FR-011 / AC-10：Playwright 的失败信息会打印 `Received` 值，违规记录不含文字，失败信息就不含字幕与原文；同时让 TOL 核验能断言“恰好报出哪条违规” |
| TD-1303 | “已标明的失败句”：主页面 / 小窗条目 `status === 'failed'` 且标签文字为 `⚠ 这句没能翻译`（时间线与小窗采样中为 `text` 以该标签开头）。其他任何条目（含 `failed` 但无标签）都不豁免 | FR-001、FR-002、意图假设 1；标签文字取现状 §7.1，与 `failedCaption.spec.ts` 的 `LABEL` 相同（测试中写成字面量，不依赖产品模块，沿用 `UNTRANSLATED_NOTICE` 的做法） |
| TD-1304 | 新增 `waitForSettledCaptions(page, count, timeoutMs)`：等到主页面“已落定条目”（`data-status="final"` 且有文字，含提示条目——与 `waitForFinalCaptions` 现有口径相同；或已标明的失败句）≥ `count`。4 个文件中的 `waitForFinalCaptions` 调用改用它；`waitForFinalCaptions` 本身不改（其他用例还在用） | §0 误报来源 2；没有失败句时两者等价（FR-005） |
| TD-1305 | `tests/e2e/fixtures.ts` 的 `INSTRUMENTATION` 时间线事件增加字段 `id`（`data-segment-id`），`CaptionEvent` 接口加 `id: string`；只增字段，不改记录时机与其他字段 | 把页面上的落定条目（顺序、句序号）对回它的时间线，做失败句的“讲完后 30 秒内进入失败、之后不再变化”（FR-014）与“失败前的临时译文”检查（FR-003）。已核对：其他用例没有对整条事件对象做 `toEqual` 字面量比较（`grep "toEqual([{"` 无结果），加字段不改变它们的判定 |
| TD-1306 | 落定序列（slots）取**停止前读到的主页面 DOM 顺序**：每个落定条目对应一句，第 k 条 = 第 k 句；中文定稿（无 `data-kind`）、提示条目（`data-kind="notice"`）、已标明的失败句三类。句数检查 = 落定条目数等于素材句数；顺序检查沿用现有锚点（`meeting` 素材每句一个中文锚点）：每句锚点只出现在自己那一条中文定稿里，失败句那一条按空文字处理 | FR-006、FR-007、意图范围第 4 项；页面顺序就是现有用例判顺序的依据（`captionTexts` 按 DOM 顺序）。`ko-drama`/`ja-drama`/`long` 素材没有锚点，现有用例也只查条数，照旧 |
| TD-1307 | 失败句上限按**整次运行的时间线**数：曾出现过已标明失败状态的不同条目数 > 1 即违规；专门在考的句子按其句序号判，落定序列中该位置是失败句即违规 | FR-008、FR-009；时间线比停止时的快照更全（失败是终态，二者正常时相同） |
| TD-1308 | 原文痕迹检查逐个时间线事件判：事件属于“已标明的失败句”状态时豁免，其他事件（含同一条目失败前的 `interim`/`finalizing`）照旧判。原文痕迹的定义由各文件传入，保持现有口径：chinese-only 为谚文 / 假名或等于某原句；non-chinese 为谚文或等于某原句；streaming 为页面文字中含原句连续 4 个英文单词 | FR-001～FR-003、意图假设 2；不改各文件“什么算原文”的现有口径（FR-005） |
| TD-1309 | streaming 的“页面文字不含原句 4 词片段”改为：对每个 4 词片段，页面 `body` 文字中的出现次数 ≤ 各已标明失败句 `.caption-failed-source` 文字中的出现次数之和 | FR-001 中“streaming.spec.ts 页面文字中的原句片段”只豁免失败句；按次数比较而不是从页面文字里删子串，不依赖 `innerText` 的换行拼接方式 |
| TD-1310 | 失败句的时限与稳定（FR-014）：只在原本就有按句时限或稳定检查的用例中做——captionFlow（原有“讲完后 30 秒内定稿”）做时限 + 稳定；streaming（原有“定稿后不再变化”）做稳定，并因已知句末时刻一并做时限。chinese-only、non-chinese 原来没有这类检查，不新增 | FR-014“同一用例中按句检查时限与稳定的检查……改为对失败句检查”；不给其他用例加新检查（不做的事第 5 条） |
| TD-1311 | 6 个真实服务核验用例用编号 `TOL-1`～`TOL-6`，加在这 4 个文件中，复用各文件改好的运行与判定函数；标题不含“FIN-”“IQA-”，现有用例的标题全部不改 | 新增文件需要改全量端到端命令分组，加在原文件中不需要；SMK-007 以 `-g "FIN-1"` 选用例，新标题若含“FIN-1”会被冒烟一并选中；`-g "TOL-"` 可单独运行核验 |
| TD-1312 | TOL 中的失败一律用 `{ kind: 'final', sentence: N, attempt: 'all', action: 'error', code: 'upstream_unavailable' }`（首次与自动重试都失败，意图 AC-1“重试后仍失败”）；其余请求走真实服务 | 意图假设 4、现状 §11；不增加只在测试环境开放的入口 |
| TD-1313 | 涉及的检查中原本会把字幕文字打进失败信息的断言改为计数 / 位置：`toHaveLength` 于文字数组或事件数组、`toEqual` 于文字数组、`toMatch(keyPoint)` 于字幕、`caption line: ${row}` 等；与本次无关的既有断言不改 | FR-011 / AC-10；不做的事第 5 条 |
| TD-1315 | （第 2 版）`fullEndToEndCommands` 由 4 条合并为 2 条（§5.2），按文件分组、不拆文件、不带筛选，三个 `glossary.*` 文件留在同一条 | 测试环境同时持续翻译的页面须 ≤ 4 个（§5.2 并发预算），全量 2 条 + `functionalTests` 1 条 + 冒烟 1 组恰为 4；FR-009、FR-012 不允许放宽断言或重跑，只能减并发。不选“3 条全量 + 去掉 `functionalTests`”：`functionalTests` 是平台在第 8 步执行的本次端到端用例（`runtime/independent-test.md`），保留它；不选提高配额：改依赖，属技术负责人决定，作为 H3 的后备（§9.1） |
| TD-1316 | （第 2 版）`functionalTests` 缩减为只跑 TOL-1（`chinese-only.spec.ts -g "TOL-1 "`） | 第 1 版的 TOL-1～TOL-6 与全量命令中的同一批用例完全重复；TOL-1 覆盖本次主路径（1 句非考点失败时主页面与小窗的只显示中文检查通过，AC-1、AC-2、AC-8），翻译时间约 1.5 分钟，比 6 条短得多，压低峰值持续时间。其余 TOL 只在全量命令中运行一次 |
| TD-1314 | captionFlow 的证据附件 `caption-timeline.json` 中，已标明失败状态的事件把 `text` 写成空串并加 `failed: true`、`sourceLength`（原文字符数），不写原文 | FR-011“豁免失败句时同样不记录其原文”；其余字段照旧（现有做法） |

## 3. 接口契约与数据模型

### 3.1 产品接口与服务之间的接口：不变

`/healthz`、`/api/speech-token`、`/api/translations`、`/api/glossary*` 及其字段、错误码全部不变，契约仍以 `src/shared/contracts.ts` 与现状 §6 为准；没有服务之间的调用。被测页面的 DOM 契约（现状 §7.1、§8.5、§8.7）本次只读不改。

### 3.2 测试侧判定模块 `tests/e2e/captionVerdict.ts`（新增）

```ts
/** 现状 §7.1 的标签文字；写成字面量，不导入产品模块。 */
export const FAILED_LABEL = '⚠ 这句没能翻译';
export const EXPORT_FAILED_PREFIX = '【这句没能翻译】原文：';

/** 与 fixtures.ts 的 CaptionEvent 结构相同（TD-1305 加了 id）。 */
export interface TimelineEvent { at: number; index: number; id: string; status: string; kind: string; text: string }

/** 主页面或小窗中一条有文字的字幕条目（DOM 顺序）。 */
export interface ShownRow {
  id: string;          // data-segment-id
  status: string;      // data-status
  kind: string;        // data-kind，'' 或 'notice'
  text: string;        // textContent
  label: string | null;   // .caption-failed-label 的文字，没有为 null
  source: string | null;  // .caption-failed-source 的文字，没有为 null
}

/** 落定序列中的一条：第 sentence 句（1 起）。 */
export interface Slot { sentence: number; id: string; kind: 'final' | 'notice' | 'failed'; text: string /* failed 为 '' */ }

export type Violation =
  | { rule: 'source-trace'; where: 'main' | 'pip'; entry: number; status: string }        // 非豁免条目出现原文痕迹（entry=时间线 index；小窗为行号）
  | { rule: 'failed-limit'; failed: number }                                                 // 失败句 > 1
  | { rule: 'examined-failed'; sentence: number }                                            // 专门在考的句子成了失败句
  | { rule: 'count'; expected: number; finals: number; notices: number; failed: number }     // 落定条目数 ≠ 句数
  | { rule: 'order'; sentence: number; positions: number[] }                                 // 锚点不在自己那一条（positions 为出现位置，1 起）
  | { rule: 'non-chinese-final'; sentence: number }                                          // 中文定稿不是中文
  | { rule: 'failed-late'; sentence: number; lateByMs: number }                              // 讲完后超过 30 秒才进入失败
  | { rule: 'failed-changed'; sentence: number; changes: number }                            // 进入失败后又变化（状态 / 文字）
  | { rule: 'pip-mismatch'; samples: number }                                                // 小窗与主页面不一致的采样数
  | { rule: 'export'; line: number; expected: 'final' | 'failed' | 'none'; actual: 'final' | 'failed' | 'missing' | 'different' }
  | { rule: 'meaning'; sentence: number; check: 'anchor' | 'key-point' | 'han-ratio' };     // 由 streaming / captionFlow 用同一记录形态写出

export function isMarkedFailed(item: { status: string; text: string; label?: string | null }): boolean;
/** 主页面 DOM 行 → 落定序列；只取 final（含提示）与已标明失败句，其余行不进序列（由各文件原有检查处理）。 */
export function settledSlots(rows: ShownRow[]): Slot[];

export interface VerdictInput {
  sentenceCount: number;
  examined: number[];                     // 句序号（1 起），见 §1 表
  timeline: TimelineEvent[];
  rows: ShownRow[];                       // 停止前读到的主页面条目
  isSourceTrace(text: string): boolean;   // 各文件现有口径（TD-1308）
  isChineseFinal?(text: string): boolean; // 有则对中文定稿逐条判（默认 isChineseTranslation）
  timing?: { sentenceEndsAt: number[]; limitMs: number }; // 有则做失败句时限（TD-1310）
  stability?: boolean;                    // true 则做失败句稳定（TD-1310）
}
/** 豁免、上限、考点、句数、中文定稿、原文痕迹、失败句时限与稳定；没有失败句时与原检查等价。 */
export function judgeCaptions(input: VerdictInput): Violation[];
/** 锚点顺序：anchors[k] 只出现在第 k+1 条，且该条是中文定稿；失败句那一句的锚点不得出现在任何条目。 */
export function judgeOrder(slots: Slot[], anchors: RegExp[]): Violation[];
/** 小窗：逐次采样与主页面一致（行 = [id, status, text, kind]）；最后一次采样按 settledSlots 规则计数；小窗中未标明的原文痕迹。 */
export function judgePip(samples: { at: number; main: string[][]; pip: string[][] }[], since: number,
  input: Pick<VerdictInput, 'sentenceCount' | 'isSourceTrace'>): Violation[];
/** 导出比对（FR-013）：第 k 行对应第 k 条中文定稿或失败句（提示条目不导出），中文定稿逐字相同，失败句为 EXPORT_FAILED_PREFIX + 原文；多、缺、错位都报。 */
export function judgeExport(lines: string[], rows: ShownRow[]): Violation[];
/** streaming 的 4 词片段（TD-1309）：返回页面文字中超出失败句原文出现次数的片段个数。 */
export function unexplainedSourceWindows(pageText: string, failedSources: string[], sentences: string[], size: number): number;
```

规则细节（实现以此为准）：

- `judgeCaptions` 的上限与考点只在出现失败句时才可能报出；没有失败句时它报出的只有 `count`、`non-chinese-final`、`source-trace`，与各文件原来的“条数 = 句数”“每条定稿是中文”“不出现原文”同义（FR-005）。
- `count` 的 `finals`/`notices`/`failed` 是落定序列中各类条数；`expected` 为素材句数。
- `failed-late`：第 s 句的已标明失败事件中最早一条的 `at` − `sentenceEndsAt[s-1]` > `limitMs`（30 000）时报，`lateByMs` 为超出的毫秒数。
- `failed-changed`：该条目第一条已标明失败事件之后，时间线中同一 `index` 的事件条数（任何变化都会产生新事件）；DOM 位置由落定序列与 `judgeOrder` 保证。
- 所有 `Violation` 不含字幕、原文、导出行文字（AC-10），单元测试有专门检查（§7.1 U-10）。

### 3.3 测试侧页面辅助 `tests/e2e/captionRows.ts`（新增，依赖 Playwright）

| 函数 | 作用 |
| --- | --- |
| `mainRows(page): Promise<ShownRow[]>` | 读主页面 `#captions > li.caption` 中有文字的条目（含 `.caption-failed-label`、`.caption-failed-source` 的文字），DOM 顺序 |
| `pipRows(page): Promise<ShownRow[]>` | 同上，读小窗 `#pip-captions`；小窗未打开返回 `[]` |
| `failedSourceTexts(page): Promise<string[]>` | 主页面已标明失败句的 `.caption-failed-source` 的 `innerText`（TD-1309） |
| `waitForSettledCaptions(page, count, timeoutMs = 90_000)` | TD-1304 |

### 3.4 `tests/e2e/fixtures.ts` 的改动（只增字段）

- `INSTRUMENTATION` 的 `snapshot` 写入的事件多一个 `id: item.dataset.segmentId || ''`；去重键不变（仍是 `status + kind + text`），所以事件条数与时机不变。
- `export interface CaptionEvent` 增加 `id: string`。

### 3.5 持久数据

无。测试不读写术语表或任何服务端数据。

## 4. 改动的文件与顺序

测试先行（`../reference/skills/tdd.md`）：先写会失败的单元测试，再写判定模块；4 个文件的改动各自先加 TOL 核验（在旧判定下应失败或超时，记录一次），再改判定使其通过。

### 步骤 1：单元测试先行 —— `tests/unit/captionVerdict.test.ts`（新增）

按 §7.1 的矩阵写全部用例；此时 `captionVerdict.ts` 不存在，`npm test` 失败（预期）。

### 步骤 2：判定模块 —— `tests/e2e/captionVerdict.ts`（新增）

按 §3.2 实现，`npm test` 全部通过；`npm run lint`、`npm run typecheck` 通过。

### 步骤 3：页面辅助与时间线 —— `tests/e2e/captionRows.ts`（新增）、`tests/e2e/fixtures.ts`（TD-1305）

### 步骤 4：`tests/e2e/chinese-only.spec.ts`（IQA-301/302 + TOL-1、TOL-2）

1. 把现有用例体抽成 `runDrama(harness, set, { withPip, rules })`，返回 `{ violations, failedSeen }`；现有 6 个用例 = `rules: []`，断言 `violations` 为空，标题不变。
2. 等待：`waitForFinalCaptions` → `waitForSettledCaptions`。
3. 停止前读 `mainRows`、时间线、小窗采样，判定：
   - `judgeCaptions({ sentenceCount: 6, examined: [], isSourceTrace: 谚文/假名正则 或 等于某原句 })` —— 取代 `final caption count`、`non-Chinese finals`、`events with source script`、`events equal to a source sentence`；
   - `notices` 为 0 照旧（FR-004），失败句不是提示条目；
   - `captionEntries(timeline).length === 6`、待定条目数为 0：保留原意，改为计数断言（TD-1313）；
   - 小窗（run 1）：`judgePip(samples, pipOpenedAt, …)` 取代“采样不一致数”“小窗中文定稿数 = 句数”“小窗出现谚文”（FR-010）。
4. 新增 `TOL-1`：韩语素材、系统声音、小窗打开，注入第 3 句失败 → `violations` 为空，`failedSeen === 1`，主页面与小窗各有 1 条已标明失败句且位于第 3 条（AC-1、AC-2、AC-8）。
5. 新增 `TOL-2`：日语素材、系统声音，注入第 2、5 句失败 → `violations` 恰为 `[{ rule: 'failed-limit', failed: 2 }]`（AC-4）。

### 步骤 5：`tests/e2e/streaming.spec.ts`（IQA-002/004/005 + TOL-3、TOL-4）

1. 用例体抽成 `runMeeting(harness, { rules })`，返回 `{ violations, failedSeen }`，IQA-002 的流式时序断言（第 1 句讲话期间出现并变化、讲话期间有临时请求）原样保留在函数里（不做的事第 5 条）。
2. 等待改为 `waitForSettledCaptions`。
3. 判定：
   - `judgeCaptions({ sentenceCount: 6, examined: [1], isSourceTrace: () => false, stability: true, timing: { sentenceEndsAt: t0 + timings[i].endMs, limitMs: 30_000 } })` —— 取代 `finals` 条数、考点、上限，以及“定稿后不再变化”对失败句的扩展（FR-014）；中文定稿“定稿后不再变化”的原断言保留，失败信息改为条目序号；
   - `judgeOrder(slots, anchors)` 取代 `occurrences(finals, anchor) == [index]`；
   - 含义与要点（汉字比例 ≥ 0.7、每个要点）只对中文定稿槽位、按其句序号对应注释（FR-007），写成 `meaning` 违规；
   - 页面文字 4 词片段：`unexplainedSourceWindows(bodyText, failedSourceTexts, sentences, 4) === 0`（TD-1309）；
   - 待定条目为 0：改为计数。
4. 新增 `TOL-3`：注入第 4 句失败 → `violations` 为空、`failedSeen === 1`（AC-1、AC-2、FR-014）。
5. 新增 `TOL-4`：注入第 1 句失败 → `violations` 恰为 `[{ rule: 'examined-failed', sentence: 1 }]`（AC-3）。

### 步骤 6：`tests/e2e/captionFlow.spec.ts`（FIN-1～FIN-4 + TOL-5）

1. `runFlow` 增加选项 `rules: OverrideRule[]`（默认 `[]`）；有规则时在 `page.goto` 前 `overrideTranslations`。FIN-1～FIN-4 调用与标题不变。
2. Stage C：
   - “每条有文字的字幕都是中文定稿”：有文字的条目数 = 中文定稿数 + 已标明失败句数（失败句不算违规，FR-001）；
   - `judgeCaptions({ sentenceCount: 6, examined: [], isSourceTrace: () => false, stability: true, timing: { …, limitMs: 30_000 } })` 取代“每句一条定稿”及对失败句的时限 / 稳定（FR-014）；中文定稿的“30 秒内定稿”原断言改为只对中文定稿槽位、按句序号取句末时刻；
   - `judgeOrder` 取代锚点断言；汉字比例只对中文定稿（`meaning` 违规）；
   - 小窗（FIN-1、FIN-2）：`pipFinals(page) toEqual finals` 改为小窗落定序列与主页面逐条相同（id、状态、文字），只报不一致条数；
   - `exportedTexts` 的失败信息 `caption line: ${row}` 改为行号（TD-1313）；`expect(exported).toEqual(finals)` 改为 `judgeExport(lines, rows)` 为空（FR-013）；
   - 证据附件按 TD-1314 处理失败句；跟随滚动、往回翻看、迟到条目等其余检查不改。
3. 新增 `TOL-5`：麦克风、窄窗口 900×600、小窗打开（与 FIN-1 相同的流程），注入第 3 句失败 → 全部检查通过，导出第 3 行为失败句行（AC-1、AC-8、FR-013、FR-014）。标题写“会议 6 句·第 3 句没能翻译（麦克风·窄窗口·小窗）”，不含“FIN-”。

### 步骤 7：`tests/e2e/non-chinese.spec.ts`（IQA-303～307、IQA-312 + TOL-6）

1. `expectNeverNonChinese(timeline, sentences)` 改为 `judgeCaptions` 的原文痕迹部分（谚文或等于某原句，已标明失败句豁免）+ 上限 + 考点，参数 `examined` 按 §1 表各用例传入；违规记录形态与原来打印的 `{ index, status, hangul }` 同为位置信息。
2. 等待改为 `waitForSettledCaptions`。
3. IQA-303/304：落定条目数（`entries` 长度、`finals` 长度）按 `count` 规则；“所有定稿是中文”只对中文定稿槽位；第 2 句的保持临时译文、恰一次重译等断言不改。抽出 `runRetranslate(harness, input, extraRules)` 供 TOL-6 复用。
4. IQA-305/307：`entries.forEach` 中“最后状态为 final”改为：第 2～4 句仍须为规定的提示条目（FR-004），其余句为中文定稿或已标明失败句（失败句只能 1 句，且考点 2～4 不能失败）；小窗“逐次采样相同”改为只报不一致采样数，小窗最后一次采样中谚文检查豁免已标明失败句（FR-010）；提示样式、字号、运行不中断断言不改。
5. IQA-306：`finals` 条数按 `count`，考点为第 1 句（唯一一句）；其余断言不改。
6. IQA-312：原文痕迹判定豁免第 2 句及以后的 1 句已标明失败句，考点第 1 句；其余断言不改。
7. 新增 `TOL-6`：IQA-303 的系统声音流程（第 2 句首次定稿返回谚文），另注入第 4 句失败 → 全部检查通过，第 2 句照旧重译后中文定稿（AC-1）。

### 步骤 8：说明与收尾

- `README.md`：在测试说明中补一段“只显示中文类检查对已标明失败句的处理与 TOL-1～TOL-6”（不改其他段落）。
- 实现报告 `.ai-delivery/features/013-v1/reports/implementation.md`：进度、实现中自定的事项（如断言信息措辞）、冒烟用例更新（见 §6.6）。
- 全部开发者命令（§5.3）通过；TOL-1～TOL-6 与 4 个文件的全部用例在本机远程模式各跑通一次，记录用时。

（步骤 1～8 已在第 1 版实现，提交 `3f758eb`。）

### 步骤 9（第 2 版）：端到端运行编排 —— `docs/deployment.json`、`runtime/deployment.json`、`README.md`

1. `docs/deployment.json`：`fullEndToEndCommands` 按 §5.2 的表整体替换为 2 条；其余字段（`services`、`operations`）不动（本计划已写出，平台按批准时的快照部署）。
2. `.ai-delivery/features/013-v1/runtime/deployment.json`：`functionalTests` 按 §5.3 替换为 1 条（本计划已写出）。
3. `README.md`：全量端到端一段改为“分 2 条命令”，表格按 §5.2 改写，并补一句“同时运行的端到端命令共用 `chat-model` 配额，新增持续翻译的命令前先按 §5.2 的并发预算核算”；Feature 013 一段的“单独运行”说明不变。
4. `npm test`（含 `tests/unit/e2eCommands.test.ts`，不改）通过。
5. 按 §9.1 H3、H4 的方法在本机远程模式模拟测试环境同时运行一次，结果（每条用时、通过 / 失败数、按分钟的翻译完成数与 `upstream_throttled` 数）写进实现报告。

### 不改的文件

`src/**`、`docs/dependencies.json`、`infra/**`（含探测脚本）、`scripts/**`、`Dockerfile`、`.dockerignore`、`package.json`、`package-lock.json`、`playwright*.config.ts`、`vitest*.config.ts`、`tests/e2e/translationOverride.ts`、`tests/unit/e2eCommands.test.ts`，以及 4 个文件以外的任何用例文件（`failedCaption.spec.ts` 等）。`docs/deployment.json` 中除 `fullEndToEndCommands` 以外的字段不改。

## 5. 依赖与部署声明

### 5.1 依赖（`docs/dependencies.json`）：不变

不新增、不修改依赖，沿用现状 §5.1 的 `speech`、`chat-model`、`glossary-store` 及其推荐形态、IaC、探测脚本（`infra/probes/speech.sh`、`infra/probes/chat-model.sh`、`infra/probes/glossary-store.sh`，均已存在）与共享说明。本次涉及的用例只用 `speech`（识别与合成素材）与 `chat-model`（翻译），dev、test 均为真实实例（FR-012、宪章“测试与质量”）。应用机密 `secrets` 仍为空。

### 5.2 部署声明（`docs/deployment.json`）：只改 `fullEndToEndCommands`（第 2 版）

- 服务、端口、健康检查、`description` 不变（产品不变）。

**并发预算**（TD-1315）：测试环境中同时运行的是全量命令、`functionalTests` 与整组冒烟（冒烟各用例依次执行，算 1 个页面；SMK-007 FIN-1、SMK-008 FAIL-1、SMK-009 PIPN-1 持续翻译）。按“每条命令任何时刻最多 1 个持续翻译的页面”保守计（`isolation`、`system`、`glossary.*` 等的第 2 个页面不出声或只读，不另计；`pip` 小窗不发请求）：

| 编排 | 同时持续翻译的页面（峰值） | 峰值请求速率（每页约每分钟 65 次） | 与约每分钟 300 次上限比较 |
| --- | --- | --- | --- |
| 第 1 版：全量 4 + `functionalTests`（TOL-1～6）+ 冒烟 | 6 | 约 390 | 超出，测试环境实测限流 |
| 第 2 版：全量 2 + `functionalTests`（TOL-1）+ 冒烟 | 4 | 约 260 | 余量约 13%；`functionalTests` 的翻译只持续约 1.5 分钟，其余时间最多 3 个页面（约 195） |

**命令**（编号沿用 `111`、`121`；`131`、`141` 不再使用；`151` 为 `functionalTests`，`161`～`181` 为冒烟，互不冲突）：

| 编号 | 命令 | 覆盖的文件（用例数） | 大致用时 |
| --- | --- | --- | --- |
| E2E-1 | `bash scripts/e2e-run.sh 111 tests/e2e/stall.spec.ts tests/e2e/failedCaption.spec.ts tests/e2e/pipNarrow.spec.ts tests/e2e/chinese-only.spec.ts tests/e2e/system.spec.ts` | `stall`（8）、`failedCaption`（5）、`pipNarrow`（1）、`chinese-only`（8，含 TOL-1、TOL-2）、`system`（10） | 约 30 分钟 |
| E2E-2 | `bash scripts/e2e-run.sh 121 tests/e2e/captionFlow.spec.ts tests/e2e/pip.spec.ts tests/e2e/stop.spec.ts tests/e2e/microphone.spec.ts tests/e2e/isolation.spec.ts tests/e2e/glossary.panel.spec.ts tests/e2e/glossary.sync.spec.ts tests/e2e/glossary.translate.spec.ts tests/e2e/captionSpacing.spec.ts tests/e2e/exportCaptions.spec.ts tests/e2e/non-chinese.spec.ts tests/e2e/ui.spec.ts tests/e2e/captions.spec.ts tests/e2e/streaming.spec.ts tests/e2e/topbar.spec.ts` | `captionFlow`（5，含 TOL-5）、`pip`、`stop`、`microphone`、`isolation`、三个 `glossary.*`、`captionSpacing`、`exportCaptions`、`non-chinese`（含 TOL-6）、`ui`、`captions`、`streaming`（含 TOL-3、TOL-4）、`topbar` | 约 28 分钟 |

用时估算（各含安装与合成素材约 2 分钟；数据来源：`stall` 与 `failedCaption`+`pipNarrow` 取 `features/012-v1/reports/implementation.md` 本机实测 15.5 / 6.7 分钟减安装；本 Feature 的 4 个文件取 `reports/implementation.md` 本机分段实测；其余沿用 `features/011-v1/plan.md` §5.2 的按文件估计）：

| 文件 | 估计（分钟） | 所在命令 |
| --- | --- | --- |
| `stall` | 13.5 | E2E-1 |
| `failedCaption`、`pipNarrow` | 4.7 | E2E-1 |
| `chinese-only`（IQA-301 ×3、IQA-302 ×3、TOL-1、TOL-2） | 6.1 | E2E-1 |
| `system` | 4 | E2E-1 |
| `captionFlow`（FIN-1～4、TOL-5） | 7 | E2E-2 |
| `pip`、`stop`、`microphone`、`isolation` | 2 | E2E-2 |
| 三个 `glossary.*` | 3 | E2E-2 |
| `captionSpacing`、`exportCaptions` | 4 | E2E-2 |
| `non-chinese`（含 TOL-6） | 4.3 | E2E-2 |
| `ui` | 3 | E2E-2 |
| `captions`、`topbar` | 1 | E2E-2 |
| `streaming`（含 TOL-3、TOL-4） | 1.8 | E2E-2 |

合计 E2E-1 ≈ 28.3 + 2 ≈ 30 分钟，E2E-2 ≈ 26.1 + 2 ≈ 28 分钟；全量运行的总时长由约 20 分钟变为约 30 分钟，换取不被限流。每条仍明显短于约 45 分钟的单条时限（H4）。

- 分组规则沿用 TD-1107：按文件整体分组、不用 `-g` 拆分；三个 `glossary.*` 改同一份共享术语表，留在同一条（E2E-2）中依次运行。
- `operations.errorLogRules` 不变：服务端没有改动，没有新的日志写法。
- `testIdentities`：不需要。应用没有登录与测试账号；失败注入在测试自己的浏览器页面中进行，不造服务端数据（§6.3）。

### 5.3 开发者命令（`.ai-delivery/features/013-v1/runtime/deployment.json`，本计划已写出）

| 类别 | 命令 | 全量一次的大致用时 |
| --- | --- | --- |
| setup | `npm ci` | 约 1 分钟 |
| `staticAnalysis` | `npm run lint`、`npm run typecheck` | 约 40 秒 |
| `build` | `npm run build` | 约 10 秒 |
| `developerTests` | `npm test`（含新增 `tests/unit/captionVerdict.test.ts`，§7.1） | 约 40 秒 |
| `integrationTests` | `npm run test:integration`（不变；本次不改服务端） | 约 7 分钟 |
| `functionalTests` | `bash scripts/e2e-run.sh 151 tests/e2e/chinese-only.spec.ts -g "TOL-1 "` | 约 3.5 分钟：安装与合成素材约 2 分钟，TOL-1 约 1.5 分钟 |

`functionalTests` 只运行代表用例 TOL-1（第 2 版，TD-1316；`"TOL-1 "` 带空格，与冒烟候选同一写法）。TOL-1～TOL-6 与 4 个文件中改了判定的现有用例（无失败句时判定不变，AC-9）都在同时执行的 `fullEndToEndCommands` 中运行（§5.2），所以测试环境中每个 TOL 仍至少运行一次，TOL-1 两次。经 `scripts/e2e-run.sh` 运行的理由与现有命令相同（与全量命令、冒烟同时执行，需要各自的副本、临时目录与虚拟屏幕，现状 §4）。

## 6. 可测性约定

现状 §11 的约定全部沿用（Playwright + headed Chromium + Xvfb、`workers: 1`、`retries: 0`；假麦克风 / 播放器标签页；`INSTRUMENTATION` 时间线与小窗采样；远程模式取 `AIDH_SERVICE_WEB_URL`；生产代码中没有测试开关）。以下只写本次用到或新增的部分。

### 6.1 接口契约的位置

产品接口不变，仍以 `src/shared/contracts.ts` 与现状 §6 为准。本次的测试侧契约（判定模块、违规记录、页面辅助、时间线 `id` 字段）见本计划 §3，代码位置 `tests/e2e/captionVerdict.ts`、`tests/e2e/captionRows.ts`、`tests/e2e/fixtures.ts`。

### 6.2 关键控件的无障碍角色与可见名称

产品界面不变。本次用到的：“开始”“停止”（`button`）、当前状态（`status`）、输入方式（`radio`“麦克风”/“系统声音”）、“弹出字幕小窗”（`#pip-button`）、“导出字幕”（`button`，`exact`）、“字幕显示”面板中的 `radio`“特大”等，均为现有定位方式。失败句按 DOM 契约定位：`li.caption[data-status="failed"]` 内 `.caption-failed-label`（“⚠ 这句没能翻译”）与 `.caption-failed-source`（现状 §7.1）。

### 6.3 造数与清理

- 失败句由测试自己的页面造出：`overrideTranslations(context, [{ kind: 'final', sentence: N, attempt: 'all', action: 'error', code: 'upstream_unavailable' }])`（TD-1312）。只改变测试浏览器中这一句定稿请求的返回，其余请求都发往真实服务；不需要也不新增只在测试环境开放的入口。
- 产品正常时造不出的状态（未标明的原文、非中文定稿、乱序、多一句、失败后又变化、导出错位等）只在单元测试中用构造的时间线与条目覆盖（§7.1），不在端到端中篡改产品 DOM。
- 不造服务端数据，没有要清理的数据；字幕只在页面内存中，关闭浏览器上下文即消失。

### 6.4 测试身份

无。部署声明不写 `testIdentities`（§5.2）。

### 6.5 公开观察点

产品没有有意改变的行为，不新增观察点。测试读取的现有观察点：

| 观察内容 | 从哪里读 | 取值 |
| --- | --- | --- |
| 字幕形态 | 主页面 `#captions > li.caption`、小窗 `#pip-captions > li.caption` 的 `data-status`、`data-kind`、`data-segment-id` | `interim`、`finalizing`、`final`（无 `data-kind` 为中文定稿，`notice` 为提示）、`interrupted`、`failed` |
| 失败句内容 | `.caption-failed-label`、`.caption-failed-source` 文字 | “⚠ 这句没能翻译”；识别原文 |
| 导出文件 | “导出字幕”下载的文本 | 现状 §8.7 格式 |
| 测试侧记录 | `window.__rtmt.timeline`（本次加 `id`）、`window.__rtmt.pip.samples`、`window.__rtmtTranslations` | 字幕变化时间线、小窗采样、翻译请求记录（`overridden: 'error'` 表示注入命中） |

### 6.6 端到端用例怎么运行

- 对着测试环境：平台同时运行 `functionalTests`（§5.3，TOL-1）、2 条 `fullEndToEndCommands`（§5.2）与整组冒烟。
- 本机模拟测试环境（远程模式）：`npm run build && PORT=8099 npm start` 后，`AIDH_SERVICE_WEB_URL=http://localhost:8099 bash scripts/e2e-run.sh 151 tests/e2e/chinese-only.spec.ts tests/e2e/streaming.spec.ts tests/e2e/captionFlow.spec.ts tests/e2e/non-chinese.spec.ts -g "TOL-"`（只跑全部 TOL，约 10 分钟；不要与其他端到端命令同时运行，否则会多占一个翻译页面）。
- 本地（自起服务）：`npm run build && xvfb-run -a --server-args="-screen 0 1920x1080x24" npx playwright test tests/e2e/chinese-only.spec.ts tests/e2e/streaming.spec.ts tests/e2e/captionFlow.spec.ts tests/e2e/non-chinese.spec.ts`（全部 23 个用例，约 40 分钟）；只跑核验加 `-g "TOL-"`（约 10 分钟）。
- 冒烟：SMK-007（`captionFlow.spec.ts -g "FIN-1"`）仍只选中 FIN-1（TD-1311），标题与命令不变；它现在也不会因真实服务偶发失败一句而误报。实现报告的“冒烟用例更新”写“无需更新”，并给出候选：`TOL-1`（主路径：1 句失败时只显示中文检查与小窗比对通过）`bash scripts/e2e-run.sh 191 tests/e2e/chinese-only.spec.ts -g "TOL-1 "`，约 3.5 分钟（含安装）。

## 7. 怎么证明做对

### 7.1 单元测试 `tests/unit/captionVerdict.test.ts`（`npm test`）

输入按真实形态构造：时间线事件 `{ at, index, id, status, kind, text }`，失败句文字为 `⚠ 这句没能翻译` + 原文，主页面行带 `label`/`source`；原文痕迹口径用与 4 个文件相同的函数（谚文 / 假名正则、等于原句）。

| 编号 | 情形 | 预期 | 覆盖 |
| --- | --- | --- | --- |
| U-1 | 6 句全部中文定稿，无失败 | `[]` | AC-9 |
| U-2 | 无失败，第 3 条定稿含谚文 / 等于原句 / 第 2 条临时字幕含假名 | 依次报 `non-chinese-final` 或 `source-trace`，与原检查同判 | AC-9、AC-6 |
| U-3 | 第 3 句已标明失败（原文含谚文、与原句相同），其余中文定稿 | `[]`；`settledSlots` 给出 5 条 final + 第 3 条 failed | AC-1、AC-2 |
| U-4 | 同 U-3，但该句失败前的 `finalizing` 事件含谚文 | `source-trace`（entry、状态 `finalizing`） | AC-6、意图假设 2 |
| U-5 | 同 U-3，第 3 句是考点（`examined: [3]`）；考点为 2～4 中任一 | `examined-failed` | AC-3 |
| U-6 | 两句已标明失败（含两句都不是考点） | `failed-limit`（`failed: 2`） | AC-4 |
| U-7 | 中文定稿 + 失败句 = 5 / 7；同一句一条定稿一条失败（7 条） | `count` | AC-5 |
| U-8 | 锚点：失败句在第 3 条但第 3 句锚点出现在第 4 条；中文定稿乱序 | `order` | AC-5 |
| U-9 | `status: 'failed'` 但无标签、显示原文；`interrupted` / `final` / `notice` 条目显示原文 | `source-trace` | AC-7 |
| U-10 | 对 U-2～U-9、U-12～U-15 的全部违规记录做 `JSON.stringify`，任何输入字幕 / 原文 / 导出行文字都不是其子串 | 不含 | AC-10 |
| U-11 | 小窗采样：与主页面一致且含 1 句失败句 → `[]`；某次采样不一致 → `pip-mismatch`；小窗出现未标明的谚文 → `source-trace`（`where: 'pip'`）；小窗最后落定条数不等于句数 → `count` | 如左 | AC-8 |
| U-12 | 时限：失败事件在句末后 29 秒 → `[]`；31 秒 → `failed-late` | 如左 | FR-014 |
| U-13 | 稳定：失败事件之后同一条目又出现事件（状态变 `final` 或文字变化） | `failed-changed` | FR-014 |
| U-14 | 导出：与页面一致（含失败句行）→ `[]`；缺失败句行、多一行、失败句行错位、有页面没有的失败句行、中文行文字不同 | `export`，行号正确 | FR-013 |
| U-15 | streaming 4 词片段：片段只出现在失败句原文中 → 0；片段同时出现在中文定稿区 → 1 | 如左 | FR-001、TD-1309 |

### 7.2 集成测试

`npm run test:integration` 不变（本次不改服务端），照常执行以确认未受影响。

### 7.3 端到端核验（真实 `speech` 与 `chat-model`，只对指定句注入定稿失败）

| 用例 | 文件 | 流程 | 注入 | 预期 | 覆盖 |
| --- | --- | --- | --- | --- | --- |
| TOL-1 | chinese-only | 韩语、系统声音、小窗打开（同 IQA-301 第 1 次） | 第 3 句 | 违规为空；主页面与小窗第 3 条为已标明失败句；`__rtmtTranslations` 中第 3 句定稿请求 `overridden: 'error'` | AC-1、AC-2、AC-8 |
| TOL-2 | chinese-only | 日语、系统声音（同 IQA-302） | 第 2、5 句 | 违规恰为 `[{ rule: 'failed-limit', failed: 2 }]` | AC-4 |
| TOL-3 | streaming | 会议 6 句、麦克风（同 IQA-002/004/005） | 第 4 句 | 违规为空（含页面 4 词片段、失败句时限与稳定） | AC-1、AC-2、FR-014 |
| TOL-4 | streaming | 同上 | 第 1 句 | 违规恰为 `[{ rule: 'examined-failed', sentence: 1 }]` | AC-3 |
| TOL-5 | captionFlow | 麦克风、900×600、小窗（同 FIN-1） | 第 3 句 | FIN 全部检查通过；导出第 3 行为失败句行 | AC-1、AC-8、FR-013、FR-014 |
| TOL-6 | non-chinese | 韩语、系统声音，第 2 句首次定稿返回谚文（同 IQA-303） | 第 4 句 | 全部检查通过，第 2 句重译后中文定稿 | AC-1 |

另：实现会话在本次改动前的代码上运行一次 TOL-1、TOL-3（预期判不通过或等待超时），记录失败摘要（只含计数），作为“旧判定会误报”的复现证据（tdd.md 修复缺陷时先复现）。

没有失败句时的判定不变（AC-9）由 4 个文件全部现有用例（IQA-301～307、312，IQA-002/004/005，FIN-1～FIN-4）在全量端到端中照常通过证明；U-1、U-2 证明同一输入下新旧判定一致。

### 7.4 验收标准覆盖

| 验收标准 | 单元 | 端到端 |
| --- | --- | --- |
| AC-1 1 句非考点失败时只显示中文检查通过 | U-3 | TOL-1、TOL-3、TOL-5、TOL-6 |
| AC-2 句数按合计、含义只查中文定稿 | U-3、U-7 | TOL-1、TOL-3、TOL-5 |
| AC-3 考点句失败 → 不通过 | U-5 | TOL-4 |
| AC-4 2 句及以上失败 → 不通过 | U-6 | TOL-2 |
| AC-5 合计不等于句数或乱序 → 不通过 | U-7、U-8 | —（产品正常时造不出，§6.3） |
| AC-6 中文定稿 / 临时字幕含原文或不允许的提示 → 不通过 | U-2、U-4；提示规则沿用各文件原断言 | —（同上） |
| AC-7 未标明的原文 → 不通过 | U-9 | —（同上） |
| AC-8 小窗 | U-11 | TOL-1、TOL-5 |
| AC-9 无失败时判定不变 | U-1、U-2 | 4 个文件全部现有用例 |
| AC-10 断言信息只含计数与位置 | U-10 | 全部（违规记录形态，TD-1302、TD-1313） |

## 8. 宪章对照

| 条款 | 本计划 |
| --- | --- |
| 保持已批准的业务意图和范围 | 只改 4 个文件中涉及的检查与其等待方式；产品、其他用例、与本次无关的检查不改（§4“不改的文件”） |
| 最简单架构 | 一个纯判定模块 + 一个页面辅助；不新增依赖、不新增 spec 文件；全量命令只做合并（第 2 版，为降低共用配额上的并发，TD-1315） |
| 凭据留在服务端；不记录 secret 或客户内容 | 违规记录与断言信息不含字幕与原文（TD-1302、TD-1313）；证据附件不写失败句原文（TD-1314）；不涉及任何凭据 |
| 每项能力有可独立执行的验收场景 | TOL-1～TOL-6 可用 `-g "TOL-"` 单独运行；单元矩阵 `npm test` |
| 外部 integration 针对真实测试服务；Mock 不替代 functional 证据 | 全部端到端照旧连真实 `speech`、`chat-model`，只对指定一句的定稿请求注入失败（意图假设 4）；不可能由真实产品造出的反例只用于判定逻辑的单元测试，不作为产品功能证据 |

## 9. 风险、待验证假设与规格问题

### 9.1 待验证假设（实现中验证；附验证失败时的后备做法）

| 编号 | 假设 | 依据 | 怎么验证 | 不成立时 |
| --- | --- | --- | --- | --- |
| H1 | 失败句原文的 4 词片段在 `body.innerText` 中的写法与 `.caption-failed-source` 的 `innerText` 相同（小写后、按 `[a-z']+` 取词） | 两者都是 `innerText`，原文在一个 `span` 内，`overflow-wrap: anywhere` 只影响换行显示不插入字符 | TOL-3 通过；U-15 | 两边都先把空白折叠为单个空格再取词；仍不一致时改用 `textContent` 做两边的取词来源，并在实现报告中记录 |
| H2 | 注入的句序号与页面第 N 条对应（识别把素材分成与原句相同的句子） | `failedCaption.spec.ts` 同一做法在 `meeting` 素材上稳定（012 实现报告） | TOL 用例断言注入命中且失败句位于第 N 条 | 用例按实际命中的句序号判定（读 `__rtmtTranslations` 中 `overridden: 'error'` 的 `sentence`），不放宽“恰 1 句”与考点判定 |
| H3 | （第 2 版改写）按 §5.2 的编排（全量 2 条 + `functionalTests` TOL-1 + 冒烟），测试环境同时持续翻译的页面不超过 4 个（约每分钟 260 次请求），`chat-model` 测试实例不限流 | 第 1 版的 H3 已被测试环境与本机压测否定（约每分钟 390 次时限流；本机约每分钟 320 次的下一分钟出现 120 次 `upstream_throttled`，约每分钟 164 次时为 0），见 `reports/implementation.md`。4 个页面约每分钟 260 次，低于观察到的开始限流水平。推断：50K TPM 的部署约每分钟 300 次请求上限（按 Azure OpenAI 每 1K TPM 约 6 RPM 的比例；未查到 test 实例的实际配额，dev 与 test 声明为同一规格） | 实现会话本机远程模式（dev 实例；服务 `LOG_LEVEL=info`，日志放仓库外）**同时**启动：E2E-1、E2E-2、`functionalTests` 三条命令，以及按冒烟清单顺序依次执行的 SMK-005～SMK-009（一个 shell 内串行）。记录：服务日志按分钟统计的翻译完成数与 `upstream_throttled` 数（须为 0）、每条命令的通过 / 失败数（须全部通过）、每分钟峰值请求数。另用同一方法做一次“5 个页面”的对照（多加一条 TOL 命令），确认余量方向：5 个页面时出现限流而 4 个不出现，说明预算的上限判断成立 | 不放宽断言、不加重跑。4 个页面时仍有 `upstream_throttled`：停下，提交已做的改动后以 `replan` 结束，在结果中以需要决定（`decide`，`technical`）提出：① 由技术负责人为 `chat-model` 的 test 实例提高容量（例如 100K TPM，依赖声明与依赖任务的变化）；② 把全量减为 1 条（约 58 分钟，超出约 45 分钟的单条时限，需平台放宽时限，不推荐）。附按分钟统计的证据 |
| H4 | （第 2 版新增）合并后每条全量命令在测试环境约 30 分钟，在平台单条时限（约 45 分钟，未见明文，依据 `features/011-v1/plan.md` R3 的经历）以内 | §5.2 用时估算 | H3 的同时运行中记录每条命令的用时；测试环境的全量结果 | 任何一条本机超过 38 分钟：在两条之间整文件挪动重新平衡（例如把 `system` 挪到 E2E-2），属于非实质调整，在实现报告中说明并同步 README 与本表；两条合计超过约 80 分钟、无法平衡到 40 分钟以内时，按 H3 的后备 ① 以 `replan` 提出提高配额（配额提高后可恢复 3～4 条） |

### 9.2 风险

- **（第 2 版）测试环境的 `chat-model` 配额由全量命令、`functionalTests` 与冒烟共用**：50K TPM 的 test 实例约每分钟 300 次请求（推断，见 H3），三类命令都由平台同时执行。被限流的句子在产品的自动重试后仍失败时被标为没能翻译，这对 TOL 判定的影响最直接：AC-4 / FR-009 规定一次运行最多 1 句，TOL-1/3/5/6 已注入 1 句，任何一句额外的限流都会使其判不通过；考点句（如 streaming 第 1 句）被限流也会判不通过（AC-3）；其他文件的既有用例（stall、export、glossary、SMK-006）同样会失败。第 2 版把峰值降到约每分钟 260 次（§5.2），余量约 13%，不大：今后冒烟集再登记持续翻译的用例不会增加峰值（冒烟依次执行），但新增全量命令或让 `functionalTests` 运行更多用例会增加峰值，须先按 §5.2 的并发预算核算（写进 README，步骤 9）。全量总时长由约 20 分钟增至约 30 分钟。
- **核验本身受真实服务偶发失败影响**：TOL 已注入 1～2 句失败，若真实服务再让另一句失败，TOL-1/3/5/6 会因“失败句 2 句”判不通过，TOL-2 会变为 3 句。这是规格要求的上限本身的结果（FR-009），不重跑（FR-012）；概率与原用例偶发失败相同量级。
- **反例只有单元证据**：AC-5～AC-7 的“产品出错”情形（未标明的原文、乱序、多一句）在真实产品上造不出，只能用构造输入验证判定逻辑（§6.3）；端到端只证明真实页面形态下“1 句失败通过、考点失败与 2 句失败不通过”。
- **`fixtures.ts` 是共享辅助**：时间线加 `id` 字段对所有用例生效；已核对没有用例对整条事件对象做字面量比较，风险低（TD-1305）。
- **没有锚点的素材**（`ko-drama`、`ja-drama`、`long`）只能按条数判句数，失败句是否在“自己那一句”的位置只能由条数与考点位置间接保证——与现有用例对中文定稿的口径相同，不是本次引入的限制。

### 9.3 规格中需要技术负责人知悉的问题（不阻断，按下列做法实现）

1. **FR-011 / AC-10 的范围**：这 4 个文件里还有与“只显示中文”和句数无关的既有断言，失败时会打印中文字幕文字（例如 IQA-303/304 的 `expect(event.text).toBe(held)`、IQA-305/307 的 `expect(last.text).toBe(UNTRANSLATED_NOTICE)`、IQA-312 的 `expect(last.text).toBe(held.text)`）。按意图“不做的事”第 5 条不改它们；本计划只保证涉及的检查失败时信息只含计数与位置。它们打印的都是中文译文或固定提示，不会打印失败句原文。若需要一并改，请在批准时说明（属于扩大范围）。
2. **IQA-306 的考点就是唯一一句**：`long` 素材只有 1 句，“第 3 个临时翻译返回谚文的那一句”就是它，所以 IQA-306 中任何一次失败都判不通过（FR-008），与规格一致，这里只说明后果。
3. **FR-014 的适用范围**：按“同一用例中按句检查时限与稳定的检查”的字面，只在 captionFlow 与 streaming 中对失败句做时限与稳定检查（TD-1310）；chinese-only、non-chinese 原来没有这类检查，不新增。streaming 原来只有“定稿后不再变化”，本计划对失败句同时做 30 秒时限（句末时刻在该用例中已知，规格 FR-014 把两者写成一条规则）。

## 10. 拆分建议

不拆分。改动集中在 4 个用例文件、1 个新判定模块、1 个页面辅助、`fixtures.ts` 的一个字段与 1 个单元测试文件，一次实现会话可以完成（估计单元与模块约半天，4 个文件改造与 TOL 本机运行约 1 天）。第 2 版的步骤 9 只改两份声明与 README，加一次约 35 分钟的同时运行验证，在同一交付内完成。
