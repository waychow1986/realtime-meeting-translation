# 编码计划：翻译失败的句子留在字幕区，并补字幕小窗窄窗口跟随测试（Feature 012-v1）

> 依据：意图第 2 版（已确认，AC-1～AC-9）、`spec.md`（FR-001～FR-024、LF-001～LF-006、A-1～A-6）、批准的原型第 1 轮（`prototype/`，人的答案 R1～R3 均按推荐）、`.ai-delivery/system-current.md`（下称“现状”）、项目宪章与仓库现状。现状中已有的结构、约定与命令一律沿用，本计划只写本次改什么。

## 0. 结论摘要

- **失败句保留（AC-1～AC-5、AC-8）**：现状中定稿翻译的所有失败（自动重试也失败、被直接拒绝）都走 `CaptionPipeline.finalize` 末尾的 `dropSegment`，把这一句从字幕区移除（`src/web/captionPipeline.ts`）。本次把这一处改为 `markFailed`：字幕段进入新的终态 `failed`，经 `CaptionView` 新方法 `setFailed(id, sourceText, sourceLanguage)` 在原位置显示“⚠ 这句没能翻译”标签与识别原文。“连续 3 句失败 / 连续 3 次网络失败”的计数、重试次数与间隔、临时译文、“（此句未能翻译成中文）”提示、空识别结果的移除都不变。
- **小窗一致（AC-3）**：`setFailed` 与其他写入一样经 `MirroredCaptionView` 同时写主页面和小窗；小窗打开时复制主页面现有条目（现有做法），失败句的子元素一并复制。样式写在共用的 `styles.css`。
- **导出（AC-9）**：`CaptionTranscript` 在字幕段变为 `failed` 时也记一条（`kind: 'failed'`，文字为识别原文，时刻为判定失败的时刻）；`formatExport` 对这类条目写 `HH:MM:SS 【这句没能翻译】原文：<识别原文>`，与中文定稿行一起按页面顺序排列并保持时间不倒序。按钮可用条件仍是“记录数 > 0”，因而只有失败句时也可导出；说明文字改为 R3 的新文案。
- **小窗窄窗口跟随测试（AC-6、AC-7）**：新增端到端用例 `PIPN-1`（`tests/e2e/pipNarrow.spec.ts`）。一次性实验证实：测试环境小窗不是 560×260，是因为 Playwright 把浏览器上下文的视口模拟套到了小窗页面上；对小窗页面调用 `setViewportSize({ width: 560, height: 260 })` 即恢复到应用请求的默认尺寸，落入窄窗口布局（§1）。用例在默认字号下播放 6 句会议素材，记录小窗每次字幕变化后最新一条是否完整可见；最后在同一小窗中注入“撤掉 TD-1102”的样式，确认同一检查会判为不可见（灵敏度自检）。实现时另外在真正撤掉 TD-1102 的代码上运行一次并记录失败输出。新用例文件列入 `docs/deployment.json` 的全量端到端命令（新增第 4 条）。
- **不改**：服务端、接口、依赖、IaC、探测脚本、日志、Dockerfile、上次的布局修复（`contain: size`）。
- **规模**：一次交付即可完成，不拆分（§10）。

## 1. 一次性实验（仓库外临时目录 `/tmp/pipexp.*`，已删除）

目的：AC-6 要求以 560×260 打开小窗，但第 11 号 Feature 记录到测试环境中小窗实际与主窗口同尺寸（`features/011-v1/reports/implementation.md` H5）。这决定新用例怎么拿到默认尺寸。

做法：用全局安装的 Playwright 1.65.1，在 `xvfb-run`（1920×1080×24）下以 headed Chromium 打开一个只含现有 `src/web/styles.css` 的静态页，按 `pip.ts` 的写法 `requestWindow({ width: 560, height: 260 })` 打开小窗、构造 `body.pip > .pip-bar + .pip-scroll > ol`，放入特大字号的长字幕。

| 上下文设置 | 小窗 `innerWidth×innerHeight` | 窄窗口媒体查询 | `.pip-scroll` 可滚动余量 | 文档溢出 |
| --- | --- | --- | --- | --- |
| `viewport: 900×600`（与 FIN-1 相同） | 900×600 | 命中 | 460 | 0 |
| 同上，再对小窗页面 `setViewportSize(560×260)` | 560×260 | 命中 | 2062 | 0 |
| 同上，再注入 `body.pip .pip-scroll { contain: none }`（等于撤掉 TD-1102） | 560×260 | 命中 | 0 | 2388 |
| `viewport: null`（不做视口模拟） | 560×260 | 命中 | 1736 | 0 |

结论：
1. 小窗会作为同一浏览器上下文中的一个 `Page` 出现（`context.waitForEvent('page')`），并继承上下文的视口模拟，所以 FIN-1/FIN-2 中小窗与主窗口同尺寸。对这个 `Page` 调用 `setViewportSize(560×260)` 后，小窗视口就是应用请求的默认尺寸，窄窗口布局生效。
2. 撤掉 TD-1102 时，`.pip-scroll` 不再滚动、整个小窗文档被撑高，最新一条在视口之外；检查能区分修复前后。
3. **特大字号下一句长字幕的高度（约 320 px）超过小窗字幕区高度（约 230 px）**，这时无论修复与否“最新一条完整可见”都不可能成立。因此新用例用默认字号“中”（32 px），并把“每条字幕不高于小窗字幕区”作为前置条件检查（§9.1 H2）。

## 2. 技术决定

| 编号 | 决定 | 理由 / 出处 |
| --- | --- | --- |
| TD-1201 | 失败句是字幕段的新终态 `failed`（`SegmentStatus` 增加 `'failed'`，DOM 为 `li.caption[data-status="failed"]`），不复用 `final` | 现有用例与导出都以 `data-status="final"` 表示“中文定稿字幕”（如 `waitForFinalCaptions`、`stall.spec.ts` 的 `finalCount`、`captionFlow.spec.ts` 的 `FINAL_CAPTIONS`）；单独的状态让这些选择器与计数含义不变（FR-018），也让 CSS、导出记录与公开观察点各自只认一个值 |
| TD-1202 | `CaptionView` 增加 `setFailed(id, sourceText, sourceLanguage?)`，管线调用顺序为 `setFailed` → `setStatus(id, 'failed')`，随后 `release(seg)` | 与现有提示条目的 `setNotice` → `setStatus('final')` 同一模式（现状 §12“字幕写入”）；`CaptionTranscript` 在 `setStatus` 时落记录，记录发生在页面已显示之后 |
| TD-1203 | `finalize` 中**凡不是 `aborted` 的失败结果**都改为 `markFailed`（原来的 `dropSegment` 调用点），包括非中文结果重译请求本身重试后仍失败的情况；计数逻辑（`NOT_COUNTED`、`failedSegments`、`checkAvailability`）原样保留 | FR-001、A-1“哪些失败属于哪一类沿用现状”：现状中这些情况都走同一个移除分支；重译请求也是定稿翻译请求（`kind: 'final'`），它“首次失败、重试也失败”时属于 FR-001(a)。不保留它会让这句话照旧静默消失，正是需求要解决的问题。`invalid_request`、`forbidden` 与 `upstream_rejected` 一样不重试，属于 FR-001(b) |
| TD-1204 | `markFailed` 不要求本次运行仍有效（不检查 `isLive`）；`translateWithRetry` 与 `finalize` 的控制流不改 | A-2：重试那次网络失败使“连续 3 次网络失败”成立时，现状代码在 `trackNetwork` 里先结束运行，再把结果交回 `finalize` 处理（今天是移除）；本次同一位置改为保留，所以这句留在字幕区。首次请求触发结束时，`translateWithRetry` 在等待重试后因运行已结束返回 `undefined`，这句保持“临时”样式（现有处理，FR-011） |
| TD-1205 | 失败句的 DOM：`<li class="caption" data-segment-id data-status="failed"><span class="caption-failed-label"><span aria-hidden="true">⚠ </span>这句没能翻译</span><span class="caption-failed-source" lang="<识别语言>">识别原文</span></li>`；全部用 `createElement` + `textContent` 生成，不使用 `innerHTML` | FR-003、LF-001（原型 `shared.js` 的结构）、spec §11 与现状 §9.1“只用 textContent 渲染”；`lang` 取管线已校验的 `sourceLanguage`（`LANGUAGE_CODE_PATTERN`），没有时不写，便于读屏按原文语言朗读（spec §5.8 辅助显示）；“⚠”对读屏隐藏，读出“这句没能翻译”加原文 |
| TD-1206 | 样式：`:root` 新增 `--caption-failed: #e3b341`、`--caption-failed-source: #d0d7de`；`.caption[data-status='failed']` 字号 `calc(var(--caption-size) * 0.75)`、颜色 `--caption-failed-source`、左侧 `4px double var(--caption-failed)`、`font-style: normal`；`.caption-failed-label` 取原型的标签样式（琥珀色、半透明底、圆角、`white-space: nowrap`、字号 `max(13px, calc(var(--caption-size) * 0.5))`、右边距 10 px）；`.caption-failed-source { overflow-wrap: anywhere; }` | LF-001～LF-004 与原型 `proto.css` 第 97～109 行；行高与内边距沿用 `.caption` 的行距变量（FR-008、A-5）；不改正常字幕、临时字幕与提示条目的任何规则（LF-002） |
| TD-1207 | 导出记录 `TranscriptEntry` 增加 `kind: 'caption' \| 'failed'`；`formatExport` 对 `failed` 写前缀 `【这句没能翻译】原文：`，换行替换规则与时间不倒序规则对两类条目一视同仁 | FR-014～FR-016、R1；时刻取 `setStatus(id, 'failed')` 时的 `now()`，即判定失败的时刻（FR-015、意图假设 5） |
| TD-1208 | 导出按钮仍按 `transcript.count() > 0` 判断；只把 `#export-hint` 的文字改为“还没有可导出的字幕。出现中文定稿字幕或没能翻译的句子后即可导出。” | FR-017、R3、LF-005；记录数已包含失败句，`main.ts` 无需改逻辑 |
| TD-1209 | 新文案集中在 `messages.ts`：`FAILED_CAPTION_LABEL = '这句没能翻译'`、`EXPORT_FAILED_PREFIX = '【这句没能翻译】原文：'`；说明文字仍写在 `index.html`（现状就写在那里） | 现状 §12 文案约定 |
| TD-1210 | 失败注入沿用现有做法：测试在页面中用初始化脚本包装 `fetch`，只把指定句子的定稿请求答成 NDJSON `error` 行，其余请求照常发往真实服务；在 `tests/e2e/translationOverride.ts` 的 `OverrideRule` 中增加动作 `error`（带 `code`）与匹配方式 `attempt: 'all'`（这一句的每个定稿请求，含重试与重译），并在调用记录中写下该请求的 `text` | 现状 §11“生产代码中没有测试开关；故障注入通过浏览器初始化脚本包装 fetch”；真实翻译服务无法按需在某一句上失败。按句子序号注入使失败句落在前后两句之间（AC-1）；记录 `text` 用来逐字核对页面与导出中的原文（A-3） |
| TD-1211 | `PIPN-1` 通过 `context.waitForEvent('page')` 拿到小窗页面，`setViewportSize({ width: 560, height: 260 })` 后先断言 `innerWidth === 560`、`innerHeight === 260` 且 `matchMedia('(max-width: 1099.98px)')` 命中，再点“开始” | §1 实验结论 1；只改测试驱动的视口模拟，不改产品 |
| TD-1212 | `PIPN-1` 用默认字号“中”，并断言每条字幕高度 ≤ `.pip-scroll` 的 `clientHeight`（前置条件） | §1 实验结论 3 |
| TD-1213 | `PIPN-1` 末尾在小窗中注入 `body.pip .pip-scroll { contain: none; }`，确认同一检查判为“最新一条不可见”，然后关闭小窗；这一步只检验用例的检查手段，不是产品行为断言 | AC-6“在撤掉修复的代码上这条测试失败”：第 9 步独立核验不能改代码，灵敏度自检让每次全量运行都能看到检查确实能发现回退；真正撤掉 TD-1102 的一次运行由实现会话做并记录（§4 步骤 6） |
| TD-1214 | 全量端到端命令新增第 4 条 `bash scripts/e2e-run.sh 141 tests/e2e/failedCaption.spec.ts tests/e2e/pipNarrow.spec.ts`，原 3 条不变 | AC-7；现状 §4 的分组与 `tests/unit/e2eCommands.test.ts` 的规则（每个文件恰好一条命令、编号唯一、不带筛选）；新文件放单独一条，不拉长原有最长的命令 |

## 3. 接口契约与数据模型

### 3.1 对外接口与服务之间的接口：不变

`/healthz`、`/api/speech-token`、`/api/translations`（请求字段、NDJSON 行、错误码 `upstream_unavailable` / `upstream_throttled` / `upstream_rejected` / `timeout`）、`/api/glossary*` 全部不变，契约仍以 `src/shared/contracts.ts` 与现状 §6 为准。本次没有服务之间的调用。浏览器把失败原因映射为“可重试 / 直接拒绝”的现有规则（`translateClient.ts` 的 `TranslateFailureReason`，`captionPipeline.ts` 的 `RETRYABLE`、`NOT_COUNTED`）不变：

| 失败原因（`TranslateFailureReason`） | 来源 | 现有处理 | 本次结果 |
| --- | --- | --- | --- |
| `upstream_throttled`、`upstream_unavailable`、`timeout`（NDJSON `error` 行）；`network`；`rate_limited`（HTTP 429，等待 `Retry-After`，最多 2 秒）；`http_error`（其他 HTTP 状态） | 可重试 | 等 1 秒（或 `Retry-After`）重试一次，仍失败则移除并计入“连续失败” | 重试仍失败 → **保留为失败句**，计数不变（FR-001(a)） |
| `upstream_rejected`（NDJSON）；`invalid_request`（HTTP 400/413） | 不重试、不计数 | 立即移除 | **立即保留为失败句**，仍不计数（FR-001(b)） |
| `forbidden`（HTTP 403） | 不重试、计数 | 立即移除并计数 | **立即保留为失败句**，仍计数（FR-001(b)） |
| `aborted` | 停止 / 新一次运行 | 不处理 | 不变（FR-020） |

### 3.2 浏览器内部接口（`src/web/`）

```ts
// captionPipeline.ts
export type SegmentStatus = 'interim' | 'finalizing' | 'final' | 'interrupted' | 'dropped' | 'failed';

export interface CaptionView {
  append(id: number): void;
  setText(id: number, text: string): void;
  setNotice(id: number, text: string): void;
  /**
   * 新增（FR-001～FR-005、TD-1202）：把这一条改为“没能翻译的句子”——标签“这句没能翻译”+ 识别原文。
   * sourceText 为该句定稿时发去翻译的整句识别文字（非空，≤ 2000 字符）；sourceLanguage 已按 LANGUAGE_CODE_PATTERN 校验，可缺省。
   * 只能以纯文本写入。管线随后调用 setStatus(id, 'failed')。
   */
  setFailed(id: number, sourceText: string, sourceLanguage?: string): void;
  setStatus(id: number, status: SegmentStatus): void;
  remove(id: number): void;
}
```

- `CaptionPipeline` 新私有方法 `markFailed(seg)`：`stopPartials(seg)`；`seg.status = 'failed'`；`view.setFailed(seg.id, seg.sourceText, seg.sourceLanguage)`；`view.setStatus(seg.id, 'failed')`；`release(seg)`。`finalize` 末尾 `this.dropSegment(seg)` 改为 `this.markFailed(seg)`，其后两行计数与 `checkAvailability()` 原样保留。`dropSegment` 只剩识别结果为空时使用（FR-021）。
- `CaptionPipeline` 文件顶部注释“Implementations must only ever render the translated (Chinese) text”与 `sourceText` 字段注释“never rendered”改为说明唯一例外是 `setFailed`。
- `DomCaptionView.setFailed`：在 `update()` 中用 `replaceChildren(label, source)` 写入 TD-1205 的结构（因此跟随规则与其他变更相同，FR-008、FR-013）。`setText`、`setNotice` 不变。
- `MirroredCaptionView.setFailed`：先写主页面，再 `mirror(view => view.setFailed(...))`（小窗写入异常时断开小窗，与现有方法相同）。
- `CaptionWindow`（`pip.ts`）不改：打开时 `importNode(item, true)` 深复制主页面条目，失败句的子元素与 `lang` 一并复制。

### 3.3 导出记录与导出文件

```ts
// captionTranscript.ts
export interface TranscriptEntry {
  id: number;                    // 与字幕段 id / data-segment-id 相同，升序即页面顺序（不变）
  kind: 'caption' | 'failed';    // 新增：caption = 中文定稿字幕；failed = 没能翻译的句子
  text: string;                  // caption：写到页面上的中文；failed：识别原文（与页面上显示的相同）
  finalizedAt: number;           // caption：成为定稿的时刻；failed：判定失败的时刻（Date.now() 毫秒）
}
```

- `CaptionTranscript`：`pending` 项增加 `failedSource?: string`；`setFailed` 先转发再记下原文；`setStatus(id, 'failed')` 时若有 `failedSource` 就按 id 插入一条 `kind: 'failed'` 记录并通知监听者；`setStatus(id, 'final')` 的现有规则（提示条目、空文字不记录）不变，记录的 `kind` 为 `'caption'`。`count()` 为两类之和。
- `formatExport`（文件其余格式不变，FR-016）：

```
导出日期：YYYY-MM-DD
                                    ← 空行
HH:MM:SS <中文定稿字幕>              ← kind = caption（不变）
HH:MM:SS 【这句没能翻译】原文：<识别原文>   ← kind = failed（新增，FR-014）
```

  每行以 `\n` 结尾；两类行中的 `\r\n`、`\r`、`\n`、U+2028、U+2029 都替换为空格；“某行时刻晚于其后各行时写其后最早的时刻”对两类行一起计算（FR-015）。文件名、类型、下载方式不变。

### 3.4 页面结构与文案（测试依赖的契约）

| 位置 | 内容 |
| --- | --- |
| 失败句 | `#captions > li.caption[data-status="failed"]`（小窗中为 `#pip-captions > li.caption[data-status="failed"]`），子元素 `.caption-failed-label`（可见文字“⚠ 这句没能翻译”，其中“⚠ ”为 `aria-hidden`）与 `.caption-failed-source`（识别原文，`lang` 为识别语言） |
| 导出说明 | `#export-hint`（`role="note"`）：“还没有可导出的字幕。出现中文定稿字幕或没能翻译的句子后即可导出。” |
| 其余 | 不变：正常定稿 `data-status="final"`（无 `data-kind`）；提示条目 `data-status="final"`、`data-kind="notice"`；临时 `interim` / `finalizing`；被中断 `interrupted` |

### 3.5 持久数据

无变化。失败句的原文与其他字幕一样只在页面内存（DOM 与 `CaptionTranscript`）中，刷新即清空；不写 `localStorage`，不发往服务端，不写日志（spec §11、现状 §7.2）。

## 4. 改动的文件与顺序

按测试先行（`tdd` 技能）的顺序。每完成一步在本地 `git commit`，提交信息写明对应的 AC。

### 步骤 1：单元测试先行（AC-1～AC-5、AC-9 的逻辑部分）

| 文件 | 改动 |
| --- | --- |
| `tests/unit/captionPipeline.test.ts` | `FakeView` 增加 `setFailed`（记下 `failed: Map<id, { source, language }>`，`visible()` 对失败句返回原文）。新增用例见 §7.1。下列 3 个既有用例断言的是**本次有意改变的行为**（FR-001“改变的现有行为”：现状移除，本次保留），预期改为“保留为失败句”，其余步骤与断言不动：`drops a segment when the retry also fails and drops rejected content without retry`、`removes a displayed interim caption when its final translation fails`、`handles a failed retranslation request like any failed request: retry once, then remove and count`（标题随之改为 “keeps … as a failed caption”）。`removes segments for NoMatch / empty recognized results` 不改（FR-021） |
| `tests/unit/captionTranscript.test.ts` | 内层假视图补 `setFailed`；新增：失败句记为 `kind: 'failed'`、文字为原文、时刻为 `setStatus('failed')` 时的 `now()`；与中文定稿按 id 排序；`count()` 计入失败句并通知监听者；提示条目、被移除与被中断的条目仍不记录 |
| `tests/unit/exportText.test.ts` | 新增：失败行写法 `HH:MM:SS 【这句没能翻译】原文：…`；原文中的各种换行替换为空格；两类行混排时时间不倒序；只有失败行时的文件；既有用例的 `TranscriptEntry` 补 `kind: 'caption'`，断言不变 |
| `tests/unit/mirroredCaptionView.test.ts` | 新增：`setFailed` 先写主页面再写小窗；小窗 `setFailed` 抛错时断开小窗、主页面继续 |

运行 `npm test`，确认新增与改预期的用例失败（`setFailed` 不存在 / 仍被移除），记录失败输出。

### 步骤 2：端到端用例先行（AC-1～AC-5、AC-8、AC-9）

| 文件 | 改动 |
| --- | --- |
| `tests/e2e/translationOverride.ts` | `OverrideRule` 的 `final` 规则增加 `attempt: 'all'` 与 `action: 'error'`（必须带 `code: 'upstream_unavailable' \| 'upstream_rejected'`），对匹配的定稿请求返回 200 + `{"type":"error","code":…}\n`；`TranslationCall` 增加 `text`（只记定稿请求的原文，供断言逐字比对）与 `overridden: 'error'`。现有规则与 `TRANSLATION_FAILURE_SCRIPT` 不变 |
| `tests/e2e/failedCaption.spec.ts`（新） | FAIL-1～FAIL-5，内容见 §7.3 |

先在旧代码上构建并运行 `failedCaption.spec.ts`，确认 FAIL-1～FAIL-5 失败（失败句不在页面上 / 导出按钮不可用），记录失败输出。

### 步骤 3：实现

| 文件 | 改动 |
| --- | --- |
| `src/web/captionPipeline.ts` | §3.2：`SegmentStatus` 加 `'failed'`；`CaptionView.setFailed`；`markFailed`；`finalize` 的移除改为 `markFailed`；注释更新 |
| `src/web/captionView.ts` | `DomCaptionView.setFailed`（TD-1205） |
| `src/web/mirroredCaptionView.ts` | `setFailed` 转发 |
| `src/web/captionTranscript.ts` | §3.3：`kind`、`failedSource`、`setFailed`、`setStatus('failed')` 落记录；文件注释更新 |
| `src/web/exportText.ts` | §3.3：失败行前缀 |
| `src/web/messages.ts` | `FAILED_CAPTION_LABEL`、`EXPORT_FAILED_PREFIX`（TD-1209） |
| `src/web/styles.css` | TD-1206（新增两个变量与三条规则，放在 `.caption[data-kind='notice']` 之后） |
| `src/web/index.html` | `#export-hint` 文字改为 R3 文案（TD-1208） |

`src/web/main.ts`、`src/web/pip.ts` 不改。完成后 `npm test` 全部通过，`failedCaption.spec.ts` 全部通过。

### 步骤 4：随本次决定更新的既有端到端预期（AC-8 中“因本次决定而改变的导出预期”）

| 文件 | 改动 | 依据 |
| --- | --- | --- |
| `tests/e2e/exportCaptions.spec.ts` | `HINT` 改为新文案（EXP-1） | FR-017、R3 |
| 同上 | EXP-5：连续 3 句失败后，导出各行与“页面按顺序的中文定稿字幕与失败句”一致——中文定稿行为原文字，失败句行为 `【这句没能翻译】原文：<原文>`；仍断言至少 1 条中文定稿、状态保持“出错” | FR-011、FR-014；意图 AC-8 明确把导出预期的改变排除在“现有测试全部通过”之外 |
| `tests/e2e/stall.spec.ts` | 只把用例标题中的“只丢弃该句”改为“保留该句”，断言不改（它不检查移除，现有断言在新行为下仍成立） | 标题与 FR-001 一致；该标题不在冒烟集中 |

其他既有用例不改。

### 步骤 5：小窗窄窗口跟随用例（AC-6）

| 文件 | 改动 |
| --- | --- |
| `tests/e2e/pipNarrow.spec.ts`（新） | PIPN-1，内容见 §7.4 |

### 步骤 6：AC-6 的“撤掉修复时失败”证明（测试先行的复现）

1. 在当前代码上运行 PIPN-1，记录通过输出。
2. 临时删除 `src/web/styles.css` 中 `body.pip .pip-scroll` 的 `contain: size;` 一行（只删这一行，即撤掉 TD-1102），重新构建并运行 PIPN-1，确认失败在“小窗每次字幕变化后最新一条完整可见”这条断言上，记录失败输出。
3. 用 `git checkout -- src/web/styles.css` 恢复，再构建运行一次，确认通过。撤掉的版本不提交。三次结果写进实现报告与结果信封的总结。

### 步骤 7：命令、说明与收尾

| 文件 | 改动 |
| --- | --- |
| `docs/deployment.json` | 本计划已写入（§5.2）：`fullEndToEndCommands` 新增第 4 条；服务描述中导出一句补“与没能翻译的句子” |
| `.ai-delivery/features/012-v1/runtime/deployment.json` | 本计划已写出（§5.3） |
| `README.md` | 全量端到端命令表加 E2E-4；新增两段说明：失败句用例（FAIL-1～FAIL-5，单独运行命令与用时）与小窗窄窗口跟随用例（PIPN-1，说明小窗视口由用例设为 560×260 的原因） |
| `.ai-delivery/features/012-v1/reports/implementation.md` | 进度、实现中自定的事项、冒烟用例更新（§6.6） |

最后依次运行 `npm run lint`、`npm run typecheck`、`npm run build`、`npm test`、`npm run test:integration`，以及本次的端到端用例（§6.6），全部通过。

### 不改的文件

`src/server/**`、`src/shared/**`、`src/web/main.ts`、`src/web/pip.ts`、其余 `src/web/*.ts`、`docs/dependencies.json`、`infra/**`（含探测脚本）、`Dockerfile`、`.dockerignore`、`package.json`、`package-lock.json`、`playwright*.config.ts`、`vitest*.config.ts`、`scripts/**`、`tests/e2e/fixtures.ts`、`tests/e2e/globalSetup.ts`、`tests/unit/e2eCommands.test.ts`，以及步骤 4 以外的任何既有用例。

> 注：`docs/deployment.json` 在本计划提交时已列出 `tests/e2e/failedCaption.spec.ts` 与 `tests/e2e/pipNarrow.spec.ts`，而这两个文件到步骤 2、5 才创建；在此之前 `tests/unit/e2eCommands.test.ts` 的“不列不存在的文件”会失败，这是预期的中间状态，实现完成时恢复通过。

## 5. 依赖与部署声明

### 5.1 依赖（`docs/dependencies.json`）：不变

本次不新增、不修改任何外部依赖，沿用现状 §5.1 的 `speech`、`chat-model`、`glossary-store` 三项及其推荐形态、IaC、探测脚本（`infra/probes/speech.sh`、`infra/probes/chat-model.sh`、`infra/probes/glossary-store.sh`，均已存在）与共享说明。新用例只用其中两项：`speech`（浏览器识别与合成素材的 TTS）、`chat-model`（翻译），dev 与 test 均为真实实例。应用机密 `secrets` 仍为空。

### 5.2 部署声明（`docs/deployment.json`，本计划已写入）

- 服务仍为一个 `web`：构建上下文 `.`、`Dockerfile`、端口 8080、`/healthz`、对外暴露。只把 `description` 中“可把本次中文定稿字幕导出为本地文本文件”改为“可把本次中文定稿字幕与没能翻译的句子（原文）导出为本地文本文件”，与本次行为一致。
- `operations.errorLogRules` 不变：本次不改服务端，没有新的日志写法；浏览器端不新增任何输出。
- `testIdentities`：不需要。应用没有登录与测试账号，新用例不造服务端数据，失败注入在测试自己的浏览器页面里进行（§6.3）。
- `fullEndToEndCommands`：原 3 条不变，新增第 4 条（TD-1214）：

| 编号 | 命令 | 覆盖的文件（用例数） | 大致用时 |
| --- | --- | --- | --- |
| E2E-1 | `bash scripts/e2e-run.sh 111 tests/e2e/stall.spec.ts` | 不变 | 不变（约 20 分钟） |
| E2E-2 | `bash scripts/e2e-run.sh 121 …`（不变） | 不变 | 不变（约 16 分钟） |
| E2E-3 | `bash scripts/e2e-run.sh 131 …`（不变；其中 `exportCaptions` 的 EXP-1、EXP-5 预期按步骤 4 更新） | 不变 | 不变（约 16 分钟） |
| E2E-4（新） | `bash scripts/e2e-run.sh 141 tests/e2e/failedCaption.spec.ts tests/e2e/pipNarrow.spec.ts` | `failedCaption`（5）、`pipNarrow`（1） | 约 10 分钟（估计：FAIL-1～FAIL-3 各约 1.5 分钟、FAIL-4、FAIL-5 各约 1 分钟、PIPN-1 约 1.5 分钟，安装与合成素材约 2 分钟） |

  E2E-4 与其余 3 条同时运行，不延长全量运行的总时长（最长仍是 E2E-1）。用时依据：FIN-1～FIN-4 用同一 `meeting` 素材，每条实测 1.2～1.6 分钟（`features/011-v1/reports/implementation.md` 步骤 2）。

### 5.3 开发者命令（`.ai-delivery/features/012-v1/runtime/deployment.json`，本计划已写出）

| 类别 | 命令 | 全量一次的大致用时 |
| --- | --- | --- |
| setup | `npm ci` | 约 1 分钟 |
| `staticAnalysis` | `npm run lint`、`npm run typecheck` | 约 40 秒 |
| `build` | `npm run build` | 约 10 秒 |
| `developerTests` | `npm test`（单元测试，本次新增与改预期的见 §7.1） | 约 40 秒 |
| `integrationTests` | `npm run test:integration`（不变；本次不改服务端） | 约 7 分钟 |
| `functionalTests` | `bash scripts/e2e-run.sh 151 tests/e2e/failedCaption.spec.ts tests/e2e/pipNarrow.spec.ts tests/e2e/exportCaptions.spec.ts -g "FAIL-|PIPN-|EXP-1 |EXP-5 "` | 约 12 分钟：FAIL-1～FAIL-5 约 6.5 分钟、PIPN-1 约 1.5 分钟、EXP-1 与 EXP-5 约 2 分钟，安装与合成素材约 2 分钟 |

`functionalTests` 只运行本次新增与改了预期的用例；经 `scripts/e2e-run.sh` 运行，理由与现有命令相同（它与全量命令、冒烟同时执行，需要各自的副本、临时目录与虚拟屏幕，现状 §4）。

## 6. 可测性约定

现状 §11 的约定全部沿用：Playwright + headed Chromium + Xvfb，`workers: 1`；假麦克风播放 TTS 合成的 WAV（麦克风用例用 `%noloop` 只播一遍）；系统声音用播放器标签页加共享自动选择（`startSystemAudio`）；`INSTRUMENTATION` 记录字幕时间线与小窗采样；远程模式取 `AIDH_SERVICE_WEB_URL`；生产代码中没有测试开关。以下只写本次用到或新增的部分。

### 6.1 接口契约的位置

对外接口不变，仍以 `src/shared/contracts.ts` 与现状 §6 为准。本次的浏览器内部接口、导出格式与页面结构契约见本计划 §3（实现后由第 12 步写入系统现状）。

### 6.2 关键控件的无障碍角色与可见名称

| 控件 | 角色 | 可见名称 / 定位 | 本次 |
| --- | --- | --- | --- |
| 开始 / 停止 | `button` | “开始” / “停止” | 不变 |
| 当前状态 | `status` | “未开始”“正在启动…”“正在听”“已停止”“出错” | 不变 |
| 输入方式 | `radio` | “麦克风” / “系统声音” | 不变 |
| 弹出字幕小窗 | `button` | “弹出字幕小窗” / “关闭字幕小窗” | 不变 |
| 字幕显示 | `button` | “字幕显示”，面板内 `radio` “小 / 中 / 大 / 特大” | 不变 |
| 导出字幕 | `button` | “导出字幕”（`aria-describedby="export-hint"`） | 不变 |
| 导出说明 | `note` | “还没有可导出的字幕。出现中文定稿字幕或没能翻译的句子后即可导出。” | **文字改变** |
| 提示条 | `#notice` | 翻译中断时“翻译已中断，请稍后重新开始。” | 不变 |
| 字幕列表 | `list`（`ol#captions`，`aria-live="polite"`），每条 `listitem` | 失败句的可访问文字为“这句没能翻译”+ 识别原文（“⚠”对读屏隐藏），可用 `getByText('这句没能翻译')` 定位 | **新增条目形态** |

### 6.3 造数与清理

- 不造服务端数据：新用例不读写术语表，不调用任何写接口；`meeting` 素材不含术语表用例的保留原文。
- 翻译失败的状态由测试自己的页面造出：`overrideTranslations(context, [{ kind: 'final', sentence: N, attempt: 'all', action: 'error', code }])`（TD-1210）。这只改变测试浏览器里这一句的定稿请求的返回，其余请求都发往真实服务；不需要也不新增只在测试环境开放的入口。`upstream_unavailable` 造“首次失败、自动重试也失败”，`upstream_rejected` 造“被直接拒绝”。
- 非中文结果（FAIL-1 中的对照句）用现有的 `action: 'hangul'` 规则（`attempt: 'first'` 与 `'retranslate'`）。
- 没有要清理的数据；字幕只在页面内存中，关闭上下文即消失。

### 6.4 测试身份

无。应用不需要登录，也没有造数令牌；部署声明不写 `testIdentities`（§5.2）。

### 6.5 公开观察点（产品有意改变行为的状态）

| 观察内容 | 从哪里读 | 取值 |
| --- | --- | --- |
| 字幕形态 | 主页面 `#captions > li.caption`、小窗 `#pip-captions > li.caption` 的 `data-status`、`data-kind` | `interim`、`finalizing`、`final`（无 `data-kind` 为中文定稿；`data-kind="notice"` 为“（此句未能翻译成中文）”）、`interrupted`、**`failed`（新增：没能翻译的句子）** |
| 失败句内容 | 失败句 `li` 的 `.caption-failed-label` 文字与 `.caption-failed-source` 文字、`lang` | 标签“⚠ 这句没能翻译”；原文为该句发去翻译的整句文字 |
| 运行状态 | `body[data-state]` 与角色 `status` 的文字 | `idle`/`starting`/`running`/`stopped`/`error`（不变） |
| 导出可用 | `#export-button` 的 `disabled`、`#export-hint` 的 `hidden` | 有中文定稿或失败句时可用、说明隐藏 |
| 导出文件 | 点“导出字幕”下载的文本 | §3.3 的格式，失败句行 `HH:MM:SS 【这句没能翻译】原文：…` |
| 测试侧记录 | `window.__rtmtTranslations`（`translationOverride.ts`） | 每个翻译请求的种类、句序号、是否重译、是否被替换、定稿原文 `text` |
| 小窗尺寸与布局 | 小窗 `window.innerWidth/innerHeight`、`matchMedia('(max-width: 1099.98px)')`、`.pip-scroll` 的矩形与 `scrollHeight/clientHeight` | 数值 |

### 6.6 端到端用例怎么运行

- 对着测试环境：平台同时运行 `functionalTests`（§5.3）与 4 条 `fullEndToEndCommands`（§5.2）。
- 在本机模拟测试环境（远程模式）：`npm run build && PORT=8099 npm start` 后，`AIDH_SERVICE_WEB_URL=http://localhost:8099 bash scripts/e2e-run.sh 151 tests/e2e/failedCaption.spec.ts tests/e2e/pipNarrow.spec.ts`。
- 本地（自起服务）：
  - 只跑本次新增：`npm run build && xvfb-run -a --server-args="-screen 0 1920x1080x24" npx playwright test tests/e2e/failedCaption.spec.ts tests/e2e/pipNarrow.spec.ts`，约 8 分钟。
  - 改了预期的导出用例：同上，换成 `tests/e2e/exportCaptions.spec.ts -g "EXP-1 |EXP-5 "`，约 2 分钟。
- 冒烟建议（由平台在第 12 步登记，本计划不改 `.ai-delivery/smoke/`）：
  - 新增 FAIL-1（失败句在主页面、小窗、停止后与导出中都在，主路径）：`bash scripts/e2e-run.sh 171 tests/e2e/failedCaption.spec.ts -g "FAIL-1 "`，约 3.5 分钟。
  - 新增 PIPN-1（小窗窄窗口跟随的回归保护）：`bash scripts/e2e-run.sh 181 tests/e2e/pipNarrow.spec.ts`，约 3.5 分钟。
  - 现有 SMK-005～SMK-007 不受影响（标题与命令都不变）。实现报告的“冒烟用例更新”写“无需更新”，并列出上面两条候选。

## 7. 怎么证明做对

### 7.1 单元测试（`npm test`，Node 环境）

`tests/unit/captionPipeline.test.ts`（新增；U 编号只用于本计划和实现报告）：

| 编号 | 场景 | 断言 | 对应 |
| --- | --- | --- | --- |
| U1 | 句 1 正常、句 2 定稿首次 `timeout` 且重试 `timeout`、句 3 正常 | 首次失败后、等待重试期间句 2 仍显示临时译文且状态 `finalizing`；重试失败后 `setFailed(2, 句 2 原文, 'en-US')` 恰好一次、状态 `failed`、`order` 仍为 `[1, 2, 3]`、句 2 无中文文字；句 3 照常 `final` | FR-001(a)、FR-002、FR-003、FR-006、FR-009 |
| U2 | 句 2 `upstream_rejected` | 只发 1 个定稿请求；立即 `failed`；连续 3 句被拒绝不触发 `onTranslationUnavailable` | FR-001(b)、FR-010 |
| U3 | 句 2 HTTP 403（`forbidden`）、句 3 HTTP 400（`invalid_request`） | 都不重试、都 `failed`；`forbidden` 仍计入连续失败 | FR-001(b)、TD-1203 |
| U4 | 句 2 首次结果非中文，重译请求 `upstream_unavailable` 两次 | `failed`，原文为句 2 原文，不出现提示条目；计入连续失败 | TD-1203 |
| U5 | 连续 3 句首次失败、重试也失败 | `onTranslationUnavailable` 恰好一次；3 句都是 `failed`，各自原文 | FR-010、FR-011、AC-5 |
| U6 | 连续网络失败：第 3 次网络失败发生在某句的**重试**上 / 发生在某句的**首次**请求上 | 前者该句 `failed` 且 `onTranslationUnavailable` 一次；后者该句保持 `finalizing`、不 `failed` | A-2、TD-1204 |
| U7 | 等待重试期间 `endRun()`（用户停止） | 不 `setFailed`，状态保持 `finalizing` | FR-020 |
| U8 | 失败句之后 `beginRun()` 开始下一次运行 | 失败句状态仍为 `failed`，不变为 `interrupted`，不被移除 | FR-012 |
| U9 | 失败句之后的非中文句 | 仍为“（此句未能翻译成中文）”提示、不 `setFailed` | FR-019 |

改预期的 3 个既有用例见 §4 步骤 1。

`tests/unit/captionTranscript.test.ts`：失败句记为 `{ kind: 'failed', text: 原文, finalizedAt: setStatus('failed') 时的 now() }`；与中文定稿按 id 排序；`count()` 计入并通知监听者；提示条目、`remove`、`interrupted` 仍不记录（FR-014、FR-015、FR-017、FR-016）。

`tests/unit/exportText.test.ts`：失败行写法；原文中 `\r\n`、`\r`、`\n`、U+2028、U+2029 替换为空格；混排时时间不倒序（失败句判定晚于后一句定稿时写后一句的时刻）；只有失败句时的完整文件；既有用例结果不变（FR-014～FR-016）。

`tests/unit/mirroredCaptionView.test.ts`：`setFailed` 写主页面后写小窗；小窗写入抛错时断开、主页面继续（FR-013）。

### 7.2 集成测试（`npm run test:integration`）

不变。本次不改服务端与依赖的使用方式；照常全量运行一次，证明没有回归。

### 7.3 端到端用例 `tests/e2e/failedCaption.spec.ts`（新增，真实 `speech` 与 `chat-model` 服务）

共同做法：`meeting` 素材 6 句；麦克风用例用 `%noloop` 只播一遍；按 TD-1210 只让指定句子的定稿请求失败；“该句原文”指 `window.__rtmtTranslations` 中这一句定稿请求的 `text`；邻句关系按 DOM 中有文字的 `li.caption` 判断（识别若把一句拆成两段，序号会后移，但判定只看相对位置，不依赖序号对应哪句素材）。

- **FAIL-1 麦克风·重试也失败（主路径）**：视口 900×600、特大字号（与 FIN-1 相同，使字幕区需要滚动）；规则：句 3 `upstream_unavailable`（`attempt: 'all'`），句 5 `hangul`（`first` 与 `retranslate`）。
  1. 开始后等到出现 `li[data-status="failed"]`；句 3 恰好 2 个定稿请求（首次 + 一次重试），都被替换为错误。
  2. 此时打开字幕小窗（小窗打开前已判定的失败句随复制出现）；等到素材结束后 30 秒。
  3. 主页面：恰好 1 条失败句；前一条与后一条有文字的条目都是中文定稿；标签文字“⚠ 这句没能翻译”，原文与该句原文逐字相同、不含汉字，`lang` 以 `en` 开头；失败句的 `li` 中除标签外没有汉字（无中文译文、无临时译文）。（AC-1）
  4. 状态全程为“正在听”（`body[data-state]` 记录中没有其他值），提示条隐藏；失败判定之后，它之前的各条在时间线中没有任何变化；它之后的句子出现中文定稿。（AC-2）
  5. 句 5 为“（此句未能翻译成中文）”提示（`data-kind="notice"`），不含任何拉丁字母串，不显示原文。（AC-8）
  6. 小窗：`#pip-captions` 各条的 `[data-segment-id, data-status, textContent, data-kind]` 与主页面完全相同，失败句 `lang` 相同；小窗打开后的全部 `__rtmt.pip.samples` 中两边一致。（AC-3、FR-013）
  7. 观感：失败句字号为中文定稿的 0.75 倍（±0.5 px），左边框为 `double`，原文颜色为 `rgb(208, 215, 222)`；标签只占一行（`getClientRects().length === 1`）；提示条目左边框仍为 `solid`；主页面字幕区与小窗字幕区都没有横向滚动（`scrollWidth ≤ clientWidth + 1`）；页面中没有“原型控制”“素材第”“待定”字样。（LF-001～LF-004、LF-006）
  8. 点“停止”：状态“已停止”，失败句仍在原处；用滚轮从底部往上翻（与 FIN 用例相同的读回做法），失败句曾完整出现在“字幕区 ∩ 视口”内。（AC-4、FR-012）
  9. 点“导出字幕”：除日期行与空行外，各行文字依次等于页面上有文字的条目（中文定稿写原文字，失败句写 `【这句没能翻译】原文：<该句原文>`，提示条目不出现）；失败句行匹配 `^\d{2}:\d{2}:\d{2} 【这句没能翻译】原文：`；各行时刻不倒序。（AC-9、AC-8）
- **FAIL-2 系统声音·重试也失败**：视口 1280×720，默认字号；**开始前**打开小窗（失败句经同步出现）；规则：句 3 `upstream_unavailable`。断言同 FAIL-1 的第 1、3、4、6 项；在**正在听**时导出，失败句行在前后两句之间，其余各行与页面中文定稿一致（AC-9“正在听或停止后”）；然后停止。（AC-1 系统声音、AC-2、AC-3、AC-9）
- **FAIL-3 麦克风·直接拒绝**：规则：句 2 `upstream_rejected`。句 2 只有 1 个定稿请求（不重试）；失败句位于前后两条中文定稿之间，标签与原文同 FAIL-1 第 3 项；状态保持“正在听”，之后的句子照常定稿。（AC-1 直接拒绝、FR-005）
- **FAIL-4 连续 3 句失败**：规则：句 2、3、4 都 `upstream_unavailable`。状态变为“出错”，提示条为“翻译已中断，请稍后重新开始。”；3 条失败句按顺序在句 1 的中文定稿之后，各自原文与各自请求的 `text` 相同，各有 2 个定稿请求；导出包含句 1 一行与 3 条失败句行。（AC-5、FR-010、FR-011）
- **FAIL-5 只有失败句时也能导出**：规则：句 1～10 都 `upstream_rejected`（不计数，运行不结束；多写几句是为识别拆句留余量）。出现第 1 条失败句时页面没有中文定稿；此时“导出字幕”可用、说明隐藏；停止后导出，文件只有失败句行，每行原文与请求 `text` 相同。（FR-017、LF-005；刚打开页面时的新说明文字由 EXP-1 断言）

### 7.4 端到端用例 `tests/e2e/pipNarrow.spec.ts`（新增，真实服务）

**PIPN-1 小窗默认尺寸 560×260（窄窗口布局）下，每次字幕变化后最新一条字幕完整可见**（麦克风，`meeting`，`%noloop`）：

1. 打开页面，确认字号为默认“中”（字幕区与小窗 `data-caption-size="m"`）。
2. 点“弹出字幕小窗”，同时 `context.waitForEvent('page')` 取得小窗页面，`setViewportSize({ width: 560, height: 260 })`；断言小窗 `innerWidth === 560`、`innerHeight === 260`，`matchMedia('(max-width: 1099.98px)').matches === true`（TD-1211）。
3. 在小窗文档中装 `MutationObserver`（观察 `#pip-captions` 的子树、文字与属性）：每次变化记录 `{ at, latestVisible, overflow, lastHeight, scrollerHeight }`；`latestVisible` = 有文字的最后一条 `li` 的矩形完全落在“`.pip-scroll` 矩形 ∩ 小窗视口”内（1 px 容差，与 `captionFlow.spec.ts` 的 `FOLLOW_LOG` 相同的判定）。
4. 点“开始”，等到素材结束后 30 秒。
5. 断言：小窗至少有 4 条中文定稿；结束时 `.pip-scroll` 的 `scrollHeight - clientHeight ≥ 100`（字幕超出小窗高度）；记录不少于小窗中字幕条数；每条记录的 `lastHeight ≤ scrollerHeight`（前置条件，TD-1212）；**每条记录的 `latestVisible` 都为 true**。保存小窗截图与记录作为附件。
6. 灵敏度自检（TD-1213）：在小窗中注入 `body.pip .pip-scroll { contain: none; }`，立即按同一判定测量，断言 `latestVisible === false`；然后停止。
   > 实现注（非实质偏离）：应用的 CSP 为 `style-src 'self'`，注入的 `<style>` 元素不生效；改为对 `.pip-scroll` 元素做 CSSOM 写入 `style.setProperty('contain', 'none')`（效果同撤掉 TD-1102），并断言其计算值为 `none`。第 5 步“超出小窗高度 ≥ 100 px”的前置条件取 `.pip-scroll` 滚动余量与小窗文档溢出中的较大者，使撤掉 TD-1102 时用例失败在“最新一条完整可见”这条断言上；另加断言当前代码下 `.pip-scroll` 自身滚动余量 ≥ 100 px。

AC-6 的“撤掉修复时失败、当前代码通过”由 §4 步骤 6 的三次运行证明；AC-7 由 E2E-4（§5.2）与 `tests/unit/e2eCommands.test.ts` 证明。

### 7.5 验收标准覆盖

| 验收标准 | 证明 |
| --- | --- |
| AC-1 | FAIL-1（麦克风）、FAIL-2（系统声音）、FAIL-3（直接拒绝）；U1～U4 |
| AC-2 | FAIL-1 第 4 项、FAIL-2、FAIL-3；U1 |
| AC-3 | FAIL-1 第 6 项（打开前判定，复制路径）、FAIL-2（打开后判定，同步路径）；单元 `mirroredCaptionView` |
| AC-4 | FAIL-1 第 8 项；U7、U8 |
| AC-5 | FAIL-4；U5、U6 |
| AC-6 | PIPN-1（含灵敏度自检）；§4 步骤 6 的撤掉修复运行 |
| AC-7 | `docs/deployment.json` E2E-4；`tests/unit/e2eCommands.test.ts`；测试环境的全量运行 |
| AC-8 | FAIL-1 第 5、9 项；既有全量端到端用例（只更新 EXP-1、EXP-5 的导出预期）；U9 |
| AC-9 | FAIL-1 第 9 项（停止后）、FAIL-2（正在听）、FAIL-4（出错）、FAIL-5（只有失败句）；单元 `captionTranscript`、`exportText` |
| LF-001～LF-004、LF-006 | FAIL-1 第 7 项 |
| LF-005 | EXP-1（新文案）、FAIL-5 |

## 8. 宪章对照

| 条款 | 本计划 |
| --- | --- |
| 保持已批准的业务意图和范围 | 只把“失败即移除”改为“保留并标明”，补一条测试；重试次数与间隔、“翻译不可用”规则、临时译文、非中文提示、停止时的处理、布局都不变；“不做的事”逐条遵守（§0、§3.1） |
| 最简单架构 | 管线中替换一个调用点，视图接口加一个方法，导出记录加一个字段；不改服务端、接口、依赖（TD-1201～TD-1209） |
| 记录重大决策和例外 | TD-1201～TD-1214；“重译请求失败也保留”的理由见 TD-1203 |
| 凭据只在服务端；不记录 secret 或客户内容 | 识别原文只写进本页 DOM 与用户主动导出的本地文件，不发往服务端、不写日志与本地存储（§3.5）；服务端与日志不改；测试附件只含合成素材的文字与状态 |
| 验证输入 | 原文只经 `textContent` 写入（TD-1205），`lang` 只取已按格式校验的语言代码 |
| 每项用户可见能力有可独立执行的验收场景 | FAIL-1～FAIL-5、PIPN-1 互不依赖、不造服务端数据，可单独运行（§6.6） |
| 外部集成用真实测试服务，Mock 不替代 | 所有新用例走真实 `speech` 与 `chat-model` 实例（本地为 dev，测试环境为 test）。失败注入只替换测试浏览器中**指定一句**的定稿请求返回（真实服务无法按需让某一句失败），同一次运行中其余句子的识别与翻译都来自真实服务；这与现有 IR-003 AC-7、EXP-5 的做法相同（现状 §11）。服务端翻译接口本次不变，其失败映射已有集成测试（翻译失败） |

## 9. 风险、待验证假设与规格问题

### 9.1 待验证假设（实现中验证；附验证失败时的后备做法）

| 编号 | 假设 | 依据 | 怎么验证 | 验证失败时 |
| --- | --- | --- | --- | --- |
| H1 | 真实应用中，小窗页面 `setViewportSize(560×260)` 后视口为 560×260 并命中窄窗口媒体查询 | §1 实验（同版本 Playwright 与 Chromium，静态页 + 现有 `styles.css`） | PIPN-1 第 2 步的断言 | 改为让 PIPN-1 所在的 `describe` 不做视口模拟（`test.use({ viewport: null, deviceScaleFactor: undefined })`，§1 中这样小窗原生就是 560×260），断言不变 |
| H2 | 默认字号“中”下，`meeting` 素材的每条中文字幕在 560×260 小窗中不高于字幕区（约 230 px） | 最长的第 1 句参考译文约 40 个汉字；字幕区内宽约 510 px，32 px 字号每行约 15 个字，约 3 行 × 48 px ≈ 150 px | PIPN-1 第 5 步的前置条件断言 | 改用“小”（24 px）字号，这只是测试参数；6 条字幕仍超出小窗高度（H3） |
| H3 | 6 句字幕在 560×260 小窗中超出字幕区 ≥ 100 px | 6 条 × 至少 1 行（48 px + 行距）≈ 330 px 以上，字幕区约 230 px | PIPN-1 第 5 步 | 不会更换素材；若不足，把阈值之外的判定写进实现报告并提出（不会出现：H2 的后备只在字幕过高时才用） |
| H4 | 撤掉 TD-1102 后，PIPN-1 在“每次变化后最新一条完整可见”上失败 | §1 实验：撤掉后 `.pip-scroll` 余量为 0、文档溢出 2388 px、最新一条在视口外 | §4 步骤 6 | 若撤掉后仍通过，说明真实应用中还有别的因素让最新一条可见：按 `stuck` 技能停下收集证据（记录每次变化时的矩形与 `scrollTop`），在实现报告中写明，不放宽断言 |
| H5 | 同时运行的端到端命令不会让 `chat-model` 测试实例限流 | 第 11 号 Feature 中 2 条命令同时运行 0 次限流；3 条全量并行未在会话中验证（`features/011-v1/reports/implementation.md` H6）。本次多一条 E2E-4（同时说话的页面约 5 个），把握不大 | 实现会话在本机模拟测试环境同时运行 E2E-4 与 `functionalTests`，统计服务日志中的 `upstream_throttled`；测试环境的全量结果 | 不放宽断言。先把 E2E-4 并入 E2E-2 后面（命令数回到 3 条，E2E-2 约 26 分钟），再试；仍限流时作为需要决定的事项交技术负责人：提高 `chat-model` test 实例容量（改依赖，本计划不擅自改），或接受平台的自动重跑 |
| H6 | §5.2、§5.3 的用时估计基本准确 | 同素材 FIN 用例实测 1.2～1.6 分钟 | 实现会话记录 Playwright `list` 输出的每条用时 | 偏差大时更新 README 与本计划的用时（非实质修订，在实现报告中说明） |

### 9.2 风险

- **R1 真实服务的波动**：识别可能把一句拆成两段、翻译偶尔把正常句子判为非中文或真的失败。新用例只按相对位置判定（§7.3 共同做法），FAIL-1 的“恰好 1 条失败句”在真实翻译偶发失败时会失败——这与 FIN 用例“恰好 6 条”同类，平台自动重跑一次。
- **R2 既有用例在真实失败时的表现变化**：以前真实翻译偶发失败的句子被静默移除，现在会以英文原文留在字幕区。`chinese-only.spec.ts`、`non-chinese.spec.ts` 等断言“字幕只有中文”的既有用例，遇到真实服务偶发失败时可能因此失败；这是本次有意改变的产品行为（FR-004 只对失败句破例），不是新缺陷。出现时在实现报告中附时间线证据，作为需要决定的事项提出（例如把这些断言中的“有文字的条目”明确为“中文定稿与提示条目”），不自行改这些用例。
- **R3 导出文件中出现识别原文**：这是 R1（人的答案）批准的行为；原文只在用户主动导出的本地文件中，不经服务端。请技术负责人知悉：导出文件此后可能含外语原文（客户发言内容），处理导出文件的方式与以前的中文字幕相同。
- **R4 中间状态**：`docs/deployment.json` 在计划提交时已列出尚未创建的两个用例文件，`tests/unit/e2eCommands.test.ts` 在实现步骤 2、5 之前会失败（§4 注）。

### 9.3 规格中需要技术负责人知悉的问题（不阻断，按下列做法实现）

- **特大字号下“最新一条完整可见”在小窗中做不到**（§1 实验结论 3）：小窗默认 560×260，字幕区约 230 px；特大字号（52 px）下一句较长的中文字幕可高约 320 px，超过字幕区，无论是否撤掉 TD-1102 都看不全。规格 FR-022 没有规定字号，本计划用默认字号“中”（TD-1212）。这不改变任何产品行为；如果技术负责人认为特大字号下的小窗显示也需要处理，那是范围外的新问题，应另行提出。
- **重译请求失败的归类**：规格把失败句定义为“定稿翻译首次失败且自动重试也失败，或被直接拒绝”，没有单独提到“首次结果不是中文、重译请求本身失败”。本计划按 TD-1203 把它归入失败句（现状中它与其他失败走同一移除分支，A-1 要求沿用现状的归类）。如果技术负责人希望这种情况改显示“（此句未能翻译成中文）”，可在批准时说明，只影响 U4 与 `finalize` 中一个分支。

## 10. 拆分建议

不拆分。改动为浏览器端 7 个文件的局部修改（管线一处调用点、视图与转发各一个方法、导出记录一个字段、两条文案、三条样式、一处说明文字）、两个新用例文件、一个测试辅助的扩展、两个既有用例的预期更新与部署声明中一条命令，一次交付即可完成。
