# 编码计划：导出字幕时附上原文语言（Feature 015-v1）

> 依据：意图第 2 版（已确认，Q1～Q4 已有人的答案）、`spec.md`（FR-001～FR-009、AC-1～AC-6、A-1～A-4）、系统现状 `.ai-delivery/system-current.md`（下称“现状”）与仓库代码。现状已有的约定（模块划分、文案集中在 `messages.ts`、`CaptionView` 包装链、测试与命令）沿用，本计划只写本次改什么。

## 0. 结论摘要

- **只改浏览器端的导出**。识别时判定的语言现在已经保存在每句的 `CaptionSegment.sourceLanguage` 里，定稿翻译请求也用它（`src/web/captionPipeline.ts` `attempt`）。本次把同一个值交给导出记录 `CaptionTranscript`，由 `formatExport` 在时刻之后写成 `【语言】`。
- 改动集中在 4 个生产文件：`captionPipeline.ts`、`captionTranscript.ts`、`exportText.ts`、`messages.ts`。负责页面与小窗显示的 `captionView.ts`、`mirroredCaptionView.ts`、`pip.ts`、`styles.css`、`index.html` 都**不改**（FR-008、FR-009、AC-6）。服务端、接口、依赖与基础设施都不改。
- **证明方法**：
  - 单元测试覆盖语言名称的映射，包括地区变体、四种以外的语言、语言缺失与不合格代码，也覆盖行格式与流水线传值（AC-4 的“语言未识别”分支只能这样证明，规格 AC-4 已写明）。
  - 新增端到端用例 `tests/e2e/exportLanguage.spec.ts`，用真实语音识别与翻译服务。素材是一段依次说英语、日语、韩语、中文的新混合语言音频，覆盖 AC-1、AC-2、AC-3、AC-5、AC-6。
  - 现有导出相关的端到端用例改为能解析新行格式，并顺带断言英语素材的每行都是 `【英语】`。
- 不需要拆分，不需要人回答的问题（`asks` 为空），计划不比规格窄。

## 1. 一次性实验

没有做实验。本环境没有注入依赖变量（`AIDH_DEP_*` 均不存在），无法调用真实语音服务。唯一一个会影响决定、而文档和代码都回答不了的技术事实，写成待验证假设 H-1（§9.1），放在实现第 1 步，用 dev 实例上的集成测试验证，并附验证失败时的后备做法。

## 2. 技术决定

| 编号 | 决定 | 理由 / 指回 |
| --- | --- | --- |
| TD-1501 | 每句的原文语言取 `CaptionSegment.sourceLanguage` 在定稿时的值，也就是 `handleRecognized` 中“定稿识别给出的语言，否则沿用识别过程中最近一次给出的语言”。这个值已经过 `normalizeLanguage`（`LANGUAGE_CODE_PATTERN`）校验。定稿翻译请求、失败后的重试和重译都用同一个值；`handleRecognized` 之后它不再改变（此时 `current` 已清空，不会再收到 `handleRecognizing`） | FR-003、A-3；规格不变量“同一句话在导出中标的语言，与这句话请求定稿翻译时使用的语言是同一个” |
| TD-1502 | 语言从流水线传到导出记录的方式：`CaptionView.setStatus` 增加**可选**第三个参数 `sourceLanguage?: string`。流水线只在状态变为 `final` 和 `failed` 时传入，其他状态不传。`CaptionTranscript` 用它记下该句语言，转发给内层视图时**只转发前两个参数**。`DomCaptionView`、`MirroredCaptionView` 的签名不变，TypeScript 允许实现方少声明参数，这两个文件因此不改 | 写入链沿用现状 §12“字幕写入”约定；页面和小窗拿不到语言，结构上保证 FR-009 / AC-6。这也是改动最少的做法：不新增视图方法，不改小窗与主页面的渲染 |
| TD-1503 | 语言名称：取语言代码第一个 `-` 之前的部分（`LANGUAGE_CODE_PATTERN` 保证它是 2～3 个小写字母）。`en` 写“英语”，`zh` 写“中文”，`ja` 写“日语”，`ko` 写“韩语”；其余语言写语言代码原样，例如 `fr-FR`。没有语言，或语言不符合 `LANGUAGE_CODE_PATTERN` 时，写“语言未识别”。导出时再按 `LANGUAGE_CODE_PATTERN` 校验一次，这样任何写进导出行的代码都不含 `】`、换行等字符 | FR-004、FR-005、FR-006、A-1、A-2；规格“错误与恢复行为”第 1 条 |
| TD-1504 | 名称表 `EXPORT_LANGUAGE_NAMES` 和“语言未识别”文案 `EXPORT_LANGUAGE_UNKNOWN` 放在 `src/web/messages.ts`，映射函数 `exportLanguageLabel` 放在 `src/web/exportText.ts` 并导出，供单元测试使用 | 现状 §12：文案集中在 `messages.ts` |
| TD-1505 | 行格式：`HH:MM:SS【空格】【语言】` 后接字幕文字，或接 `【这句没能翻译】原文：识别原文`。标注与后文之间不加空格。时刻、排序、不倒序、换行替换、首行、文件名、下载方式都不变 | FR-001、FR-002、FR-007 |
| TD-1506 | 不新增日志、存储或网络请求。语言只保存在 `CaptionTranscript` 的内存记录中，与现有导出记录一样，刷新页面即丢失 | 规格“业务状态…不变量”第 4 条；宪章“安全与隐私”；FR-007 |
| TD-1507 | 新增测试素材：一个混合语言句组 `mix-languages`，共 4 句，依次为英语、日语、韩语、中文，每句用该语言的 TTS 声音合成，再拼成一个 WAV。现有素材都是单一语言，无法覆盖 AC-1 的“依次出现英语、日语、韩语”，也无法覆盖 AC-3 的中文发言 | AC-1、AC-2、AC-3；宪章“测试与质量”：用真实测试服务 |
| TD-1508 | 端到端用例用翻译请求记录（`tests/e2e/translationOverride.ts`）记下每句定稿请求带的 `sourceLanguage`，核对“导出标注 = 定稿请求使用的语言” | FR-003 的可观察证据，不需要产品增加任何测试能力 |

## 3. 接口契约与数据模型

### 3.1 对外接口与服务之间的接口：不变

`/healthz`、`/api/speech-token`、`/api/translations`、`/api/glossary*` 的路径、请求与响应字段、错误码都与现状 §6 相同。`/api/translations` 请求中的可选字段 `sourceLanguage` 照旧由同一个 `CaptionSegment.sourceLanguage` 填写（TD-1501）。服务端代码不改。

### 3.2 导出文件格式（对用户的契约，FR-001、FR-002、FR-007）

```
导出日期：YYYY-MM-DD\n
\n
HH:MM:SS 【<语言>】<中文定稿字幕>\n
HH:MM:SS 【<语言>】【这句没能翻译】原文：<识别原文>\n
```

- `<语言>` 的取值（TD-1503）：

| 语言代码（第一个 `-` 之前的部分） | 写法 |
| --- | --- |
| `en` | 英语 |
| `zh` | 中文 |
| `ja` | 日语 |
| `ko` | 韩语 |
| 其他且符合 `LANGUAGE_CODE_PATTERN` | 代码原样，例如 `fr-FR` |
| 无，或不符合 `LANGUAGE_CODE_PATTERN` | 语言未识别 |

- 每个字幕行恰好一个语言标注，位置固定在“时刻 + 1 个空格”之后。去掉 `【<语言>】` 后，每行与现状写法逐字相同。
- 文件名 `字幕-YYYYMMDD-HHMMSS.txt`，类型 `text/plain;charset=utf-8`，在浏览器内生成，都不变。

### 3.3 浏览器内部接口（`src/web/`）

- `src/web/captionPipeline.ts`
  - `CaptionView.setStatus(id: number, status: SegmentStatus, sourceLanguage?: string): void`：新增可选参数 `sourceLanguage`。只有 `status` 为 `'final'` 或 `'failed'` 时，流水线才传入该句定稿翻译使用的语言代码；值已经过 `LANGUAGE_CODE_PATTERN` 校验，没有时为 `undefined`。渲染型视图不使用这个参数（接口注释写明：页面与小窗不显示原文语言，FR-009）。
  - `finalize` 中 `this.deps.view.setStatus(seg.id, 'final')` 改为传入 `seg.sourceLanguage`；`markFailed` 中 `setStatus(seg.id, 'failed')` 同样传入。`setFailed(id, sourceText, sourceLanguage)` 不变。
- `src/web/captionTranscript.ts`
  - `TranscriptEntry` 增加字段 `sourceLanguage?: string`：该句定稿翻译使用的语言代码（来自 `setStatus` 的第三个参数），没有时省略该字段。
  - `setStatus(id, status, sourceLanguage?)`：先 `this.inner.setStatus(id, status)`，**不**转发语言；记录 `final` 或 `failed` 条目时写入 `sourceLanguage`。其余规则不变：不记录提示条目、被移除与被中断的条目，按 id 插入，通知监听者。
  - `entries()` 照旧返回副本，副本含 `sourceLanguage`。
- `src/web/exportText.ts`
  - 新增 `export function exportLanguageLabel(sourceLanguage: string | undefined): string`，规则见 §3.2 的表。
  - `formatExport(entries, exportedAt)` 的签名不变，每行改为 `${时刻} 【${exportLanguageLabel(entry.sourceLanguage)}】${失败前缀}${文字}`。文件注释同步更新（015 FR-001～FR-006）。
  - `exportFileName` 不变。
- `src/web/messages.ts`
  - 新增 `EXPORT_LANGUAGE_NAMES: Readonly<Record<string, string>> = { en: '英语', zh: '中文', ja: '日语', ko: '韩语' }`。
  - 新增 `EXPORT_LANGUAGE_UNKNOWN = '语言未识别'`。
  - `EXPORT_FAILED_PREFIX` 不变。

### 3.4 页面结构与文案

不变。“导出字幕”按钮 `#export-button`（角色 button，可见名称“导出字幕”）、说明 `#export-hint`、字幕区与小窗的 DOM 结构、类名和文案都不变（FR-008、FR-009）。

### 3.5 持久数据

不变。不新增 `localStorage` 键，服务端不保存任何新数据（TD-1506）。

## 4. 改动的文件与顺序

按 `tdd` 技能：先写会失败的测试，再实现。

### 步骤 1：验证假设 H-1（真实识别服务，dev 实例）

1. `tests/fixtures/sentences.mix.json`（新增）：结构与现有 fixture 相同（`voice`、`locale`、`sets`），只多出一个可选的逐句字段 `speakers`。顶层 `voice` / `locale` 填英语默认值 `en-US-JennyNeural` / `en-US`。
   - 句组 `languages`：4 句，依次为英语、日语、韩语、中文，句间停顿沿用 2 秒；`speakers` 依次为 `en-US-JennyNeural/en-US`、`ja-JP-NanamiNeural/ja-JP`、`ko-KR-SunHiNeural/ko-KR`、`zh-CN-XiaoxiaoNeural/zh-CN`。
   - 每句约 4～6 秒，取会议场景的清晰陈述句。英、日、韩三句可取现有 fixture 的句子；中文句新写，例如“接下来我们讨论一下明年的招聘计划和培训安排。”。
   - `annotations` 中每句给出锚点（中文译文中的唯一关键词，供按页面定位句子）。
2. `tests/support/tts.ts`：
   - `SentenceLanguage` 增加 `'mix'`，`SentenceSetName` 增加 `'mix-languages'`，`resolveSet` 的前缀增加 `mix`。
   - `SentenceSet` 增加可选字段 `speakers?: { voice: string; locale: string }[]`；有这个字段时，长度必须等于句数，否则抛错。
   - `ensureSpeechAudio` 逐句使用 `speakers[i]`（没有时用 fixture 的 `voice` / `locale`）构造 SSML。缓存摘要本来就包含每句的 SSML，不需要改缓存逻辑。
   - **实现时的调整（按 §9.1 后备做法 1 与 R3，只改测试素材）**：首版素材在浏览器中出现两次拆句：日语句在“、”处被拆成两段；韩语句开头“비가”在语言切换处被识别成日语并单独成段。最终素材：句组 `gapMs` 3000、新增按句组的开头静音 `leadingSilenceMs` 3000（识别连接较慢时不丢第一句；`tts.ts` 增加这个可选字段）；4 句换成更长且不含逗号停顿的句子（英语约 6 秒，日语、韩语、中文各约 5～6 秒），韩语句改为“오늘 저녁에…”。产品代码与证明方式不变。
3. `tests/integration/speechRecognition.int.test.ts`：新增 1 个用例，用与浏览器相同的识别配置（现有的 `recognize`）识别 `mix-languages`。断言恰好 4 个定稿结果，每句的 `language` 依次为 `en-US`、`ja-JP`、`ko-KR`、`zh-CN`。这一步就是 H-1 的验证；不通过时按 §9.1 的后备做法处理。

### 步骤 2：单元测试先行（在旧代码上运行，确认失败）

- `tests/unit/exportText.test.ts`：
  - 现有断言的期望行改为带语言标注：测试辅助 `entry` / `failed` 增加语言参数，默认 `en-US`，期望行相应写 `【英语】`。
  - 新增：
    - 映射表全部取值：`en-US`、`en-GB` 写“英语”；`zh-CN`、`zh-TW`、`zh-HK` 写“中文”；`ja-JP` 写“日语”；`ko-KR` 写“韩语”；`fr-FR`、`de` 写代码原样。
    - 没有语言时写“语言未识别”；不合格代码（如 `EN-US`、`x】y`、空串）写“语言未识别”。
    - 失败句一行为 `HH:MM:SS 【日语】【这句没能翻译】原文：…`。
    - 失败句与正常句都没有语言时，照常导出并写“【语言未识别】”。
    - 去掉标注后，与不带语言时的现状写法逐字相同（不变量）。
- `tests/unit/captionTranscript.test.ts`：
  - 新增：`setStatus(id, 'final', 'ja-JP')` 记录 `sourceLanguage: 'ja-JP'`；`failed` 同样记录；不传时没有该字段。
  - 新增：内层视图收到的 `setStatus` 调用只有 `(id, status)`（伪视图改为记录实际收到的参数个数）。
  - 现有断言不变。
- `tests/unit/captionPipeline.test.ts`：伪视图 `FakeView.setStatus` 改为同时记录第三个参数。新增：
  - 定稿成功时 `setStatus(id, 'final', <定稿时的语言>)`。
  - 识别中先报 `ja-JP`、定稿时没有语言时，传 `ja-JP`（A-3）。
  - 识别给出不合格代码时传 `undefined`。
  - 定稿失败时 `setStatus(id, 'failed', <语言>)`，并且这个语言与最后一次定稿请求的 `request.sourceLanguage` 相同。
  - 提示条目（非中文）的 `final` 也传语言，不影响导出，因为提示条目不被记录。

### 步骤 3：浏览器实现

按顺序修改 `src/web/messages.ts`、`src/web/exportText.ts`、`src/web/captionTranscript.ts`、`src/web/captionPipeline.ts`，具体见 §3.3。运行 `npm run lint`、`npm run typecheck`、`npm test`，全部通过。

### 步骤 4：端到端用例

1. `tests/e2e/exportLines.ts`（新增）：导出文件解析辅助 `readExportFile(download)`。
   - 返回 `{ fileName, date, lines: { time, language, body }[] }`。
   - 断言首行 `导出日期：YYYY-MM-DD`、第二行为空、每行以 `\n` 结尾。
   - 每个字幕行必须匹配 `^(\d{2}):(\d{2}):(\d{2}) 【(英语|中文|日语|韩语|语言未识别|[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,2})】(.+)$`，否则以行号失败。失败信息不含字幕文字，沿用 013 TD-1313。
   - 同时导出 `languageLabelOf(code)`，即测试侧对照表，与 §3.2 一致。测试侧自己写一份，不引用产品实现，以免同错同对。
2. `tests/e2e/translationOverride.ts`：`TranslationCall` 增加 `sourceLanguage: string | null`（定稿请求体中的 `sourceLanguage`，没有时为 `null`；临时请求为 `null`）。只增加记录，规则和注入方式不变。
3. 让现有用例能解析新行格式，比较内容的逻辑不变：
   - `tests/e2e/exportCaptions.spec.ts`：`readExport` 改用 `readExportFile`，`text` 取 `body`。素材都是英语（`multi` 等），新增断言每行 `language === '英语'`。
   - `tests/e2e/failedCaption.spec.ts`：`exportCaptions` 改用 `readExportFile`，`texts` 取 `body`。素材为英语 `meeting`，新增断言每行 `【英语】`。
   - `tests/e2e/captionFlow.spec.ts`：`exportedTexts` 中的 `LINE` 正则改为跳过语言标注，返回 `body`；新增断言每行 `language === '英语'`；`judgeExport` 的调用不变。
   - `tests/e2e/glossary.translate.spec.ts`：导出行去掉时刻的正则改为同时去掉语言标注，即 `^\d{2}:\d{2}:\d{2} 【英语】`；比较逻辑不变。
4. `tests/e2e/exportLanguage.spec.ts`（新增，见 §7.3）。
5. `tests/e2e/globalSetup.ts`：`ALL_SETS` 增加 `'mix-languages'`。
6. 本地运行 `npm run test:e2e` 的相关文件全部通过。另外，在旧代码上运行 `exportLanguage.spec.ts`，确认它失败。

### 步骤 5：声明与说明

- `docs/deployment.json`（本计划已写入，见 §5.2）。
- `docs/dependencies.json`（本计划已写入，见 §5.1）：只改 `speech.purpose` 的文字。
- `README.md`：导出字幕一段补上行格式中的语言标注与名称规则；端到端一节补上 `exportLanguage.spec.ts` 的范围和单独运行命令。
- 实现报告 `reports/implementation.md`：写明 H-1 的验证结果，以及“冒烟用例更新”建议：把 `LANG-1` 登记为冒烟用例。

### 不改的文件

- 服务端 `src/server/**`、`src/shared/**`。
- 页面与小窗显示：`src/web/captionView.ts`、`mirroredCaptionView.ts`、`pip.ts`、`main.ts`、`download.ts`、`index.html`、`styles.css`。
- `infra/**`、`Dockerfile`、`scripts/**`、`.github/**`、Playwright 与 Vitest 配置。
- `tests/e2e/captionVerdict.ts` 及其单元测试：`judgeExport` 接收的已经是去掉时刻（现在也去掉语言标注）的行，判定规则不变。

## 5. 依赖与部署声明

### 5.1 依赖（`docs/dependencies.json`）：依赖项、约束、接入字段与探测脚本都不变

- 仍是 `speech`、`chat-model`、`glossary-store` 三项，`realInstance` dev 与 test 都为 true。推荐形态、IaC、`identityAccess`、`probe.path`（`infra/probes/*.sh`）都沿用现状，探测脚本不改；`secrets` 仍为空。
- 只改 `speech.purpose` 的说明文字：测试用的语音合成素材除英语、韩语、日语外，增加中文，以及一段依次说英、日、韩、中四种语言的混合素材（用于导出原文语言的验收）。新素材使用同一个 TTS 主机，不需要新的接入字段或网络放行。
- 本次没有新的外部服务。

### 5.2 部署声明（`docs/deployment.json`，本计划已写入）

- `services[0]`（`web`）：构建、端口 8080、`healthPath` `/healthz`、`exposed` 都不变。`description` 中导出一句改为“可把本次中文定稿字幕与没能翻译的句子（原文）导出为本地文本文件，每句标明识别判定的原文语言（在浏览器内生成，不经服务器）”。
- `fullEndToEndCommands`：在 `141` 那条命令末尾加上 `tests/e2e/exportLanguage.spec.ts`，其余命令不变。这满足 `tests/unit/e2eCommands.test.ts`：每个 `*.spec.ts` 恰好出现在一条命令中。注意：在步骤 4 创建该文件之前，`e2eCommands.test.ts` 会因为命令列出了不存在的文件而失败。这是预期的，实现完成后恢复通过。
- `operations.errorLogRules`：不变。本次不新增任何日志，浏览器端也不写服务端日志。
- `testIdentities`：不需要。应用没有登录或测试账号，测试数据通过公开页面与公开接口造出（§6.3）。
- `externalDomains`：不新增。

### 5.3 开发者命令（`.ai-delivery/features/015-v1/runtime/deployment.json`，本计划已写出）

| 类别 | 命令 | 全量一次的大致用时 |
| --- | --- | --- |
| `developerSetupCommands` | `npm ci` | 约 1 分钟 |
| `staticAnalysis` | `npm run lint`、`npm run typecheck` | 约 1 分钟 |
| `build` | `npm run build` | 小于 1 分钟 |
| `developerTests` | `npm test` | 约 1～2 分钟 |
| `integrationTests` | `npm run test:integration` | 约 9～11 分钟（现有约 8～10 分钟，新增的混合语言识别用例约 1 分钟，首次合成素材另加约 30 秒） |
| `functionalTests` | `bash scripts/e2e-run.sh 201 tests/e2e/exportLanguage.spec.ts tests/e2e/exportCaptions.spec.ts` | 约 8 分钟（含 `npm ci` 与素材合成） |
| `functionalTests` | `bash scripts/e2e-run.sh 211 tests/e2e/failedCaption.spec.ts` | 约 9 分钟（含 `npm ci`） |

`functionalTests` 由平台在测试环境部署后执行（`AIDH_SERVICE_WEB_URL` 指向测试环境），见 `runtime/candidate.md`。`captionFlow`、`glossary.translate` 的回归由全量端到端命令覆盖。

## 6. 可测性约定

### 6.1 接口契约的位置

- 前后端共用的接口类型：`src/shared/contracts.ts`，不变。
- 导出文件格式：`src/web/exportText.ts` 的文件注释，以及本计划 §3.2。
- 浏览器内部的写入接口：`src/web/captionPipeline.ts` 中的 `CaptionView`。

### 6.2 关键控件的无障碍角色与可见名称（沿用，不新增）

- 导出：`button`“导出字幕”（`#export-button`），说明为 `note`（`#export-hint`）。
- 开始与停止：`button`“开始”、`button`“停止”；字幕小窗：`button`“弹出字幕小窗”。均沿用现状。

### 6.3 造数与清理

- 字幕：用公开页面产生。假麦克风播放 TTS 合成的 WAV，经真实识别与翻译服务产生字幕，不需要清理；刷新页面即清空。
- 没能翻译的句子：沿用现有的测试侧注入。浏览器初始化脚本包装 `fetch`，`failSentence(n)` 只让第 n 句的定稿请求返回 `upstream_unavailable`。不需要产品增加测试端点。
- 识别服务“没有给出语言”无法在真实会议中指定。这一分支由单元测试证明（`captionPipeline`、`captionTranscript`、`exportText`），规格 AC-4 已写明需要读代码证明。本次不为它增加只在测试环境开放的入口，因为产品中没有一个合理的公开能力可以承载它。

### 6.4 测试身份

无。部署声明不写 `testIdentities`。

### 6.5 公开观察点（产品有意改变行为的状态）

- 导出文件本身：从浏览器下载的 `字幕-YYYYMMDD-HHMMSS.txt` 中读取，每行时刻之后的 `【…】` 取值为“英语”“中文”“日语”“韩语”、语言代码或“语言未识别”（§3.2）。
- 每句使用的语言另有一个已有的观察点：定稿翻译请求体中的 `sourceLanguage`（`POST /api/translations`，测试中由 `translationOverride.ts` 记录）。

### 6.6 端到端用例怎么运行

- 本地：`npm run build && xvfb-run -a --server-args="-screen 0 1920x1080x24" npx playwright test tests/e2e/exportLanguage.spec.ts`（约 3 分钟）。需要 dev 依赖变量，用于启动本地服务和合成素材。
- 对已部署环境：设置 `AIDH_SERVICE_WEB_URL` 后运行 `bash scripts/e2e-run.sh <编号> tests/e2e/exportLanguage.spec.ts`。用例自己合成素材（TTS，`AIDH_DEP_SPEECH_*`），每个用例在新浏览器中独立运行，互不依赖，可重复执行。

## 7. 怎么证明做对

### 7.1 单元测试（`npm test`）

见步骤 2。覆盖：
- FR-004、FR-005、FR-006 的全部映射分支，含不合格代码。
- FR-001、FR-002 的行格式。
- FR-007 的不变量：去掉标注后逐字同现状；时刻、排序、换行替换的现有用例全部保留。
- FR-003 / A-3：流水线把定稿请求使用的语言交给记录。
- TD-1502：内层视图拿不到语言。

### 7.2 集成测试（`npm run test:integration`，真实 dev `speech`）

新增 `speechRecognition.int.test.ts` 的混合语言用例（步骤 1）：用浏览器同样的识别配置，4 句依次识别为 `en-US`、`ja-JP`、`ko-KR`、`zh-CN`，各恰好一个定稿结果。这个用例证明 H-1，也是 AC-1、AC-3 端到端结果的前提。

### 7.3 端到端用例 `tests/e2e/exportLanguage.spec.ts`（真实 `speech`、`chat-model`）

两个用例都用 `audioSet: 'mix-languages'`、麦克风输入，假麦克风只播放一遍（`--use-file-for-fake-audio-capture=<WAV>%noloop`，沿用 `failedCaption.spec.ts` 的写法），窗口 1280×800。

- **LANG-1 依次说英、日、韩、中四种语言，导出每句都标原文语言（AC-1、AC-3、AC-4、AC-5、AC-6）**
  1. 打开页面，先打开字幕小窗，再点“开始”，等进入“正在听”。
  2. `waitForSettledCaptions` 等 4 条落定，然后点“停止”。
  3. 导出前记下主页面 `#captions` 与小窗 `#pip-captions` 的 `innerHTML` 和 `mainRows` / `pipRows`。
  4. 监听 `page.on('request')`，点“导出字幕”。
  5. 导出后检查：
     - 文件名匹配 `^字幕-\d{8}-\d{6}\.txt$`；首行、空行、行尾 `\n` 由 `readExportFile` 检查。
     - 恰好 4 行，语言依次为 `英语`、`日语`、`韩语`、`中文`（AC-1、AC-3）。
     - 每行的语言等于该句定稿请求记录的 `sourceLanguage` 经测试侧对照表 `languageLabelOf` 得到的名称（FR-003）。
     - 每行 `body` 与页面一致：`judgeExport(bodies, mainRows) == []`。时刻不倒序（AC-5）。
     - 导出期间没有网络请求（AC-5）。
     - 导出后主页面与小窗的 `innerHTML` 与导出前逐字相同；两处的 `textContent` 都不含 `【英语】`、`【日语】`、`【韩语】`、`【中文】`、`【语言未识别】`（AC-6）。
     - 再导出一次，内容除文件名秒数外与第一次相同（规格“多次导出”）。
  - 句子定位：4 条落定条目按页面顺序对应第 1～4 句，用 `annotations` 的锚点核对顺序（`judgeOrder`）。识别把一句拆成两段的情况，由 `waitForSettledCaptions` 的句数检查报出，不静默放过。
- **LANG-2 日语句翻译失败，导出该句仍标“日语”（AC-2、AC-4）**
  1. 注入 `failSentence(2)`：只让第 2 句（日语）的全部定稿请求失败，其余走真实服务。
  2. 开始、等 4 条落定、停止、导出。
  3. 检查：
     - 第 2 行为 `HH:MM:SS 【日语】【这句没能翻译】原文：<页面上该句的识别原文>`，识别原文取页面 `.caption-failed-source`，并与 `TranslationCall.text` 一致。
     - 其余 3 行依次为 `【英语】`、`【韩语】`、`【中文】` 的中文字幕。
     - 第 2 句的语言等于其定稿请求的 `sourceLanguage` 对应的名称。
     - 页面上该句仍显示“⚠ 这句没能翻译”与原文，页面与小窗都不出现语言标注（AC-6）。
- 断言信息只含行号、语言名称和规则名，不含字幕或识别原文，沿用 013 TD-1313 的约定。

### 7.4 回归

- 步骤 4 改动的 4 个现有端到端文件（`exportCaptions`、`failedCaption`、`captionFlow`、`glossary.translate`），在新格式下全部按原比较逻辑通过，并断言英语素材每行为 `【英语】`。这覆盖 AC-5 中的按钮可用条件、首行、顺序、时刻、不倒序、不导出提示与临时字幕、不发请求、不写存储、刷新后清空等现有检查（EXP-1～EXP-5、FAIL-1～FAIL-5）。
- 冒烟集中的 SMK-007（FIN-1）与 SMK-008（FAIL-1）在被测提交的检出上运行，使用的就是本次更新后的解析，因此照常通过。冒烟集本身不改。
- 页面与小窗：渲染相关文件不改（§4“不改的文件”）。`ui`、`pip`、`pipNarrow`、`failedCaption` 的观感与布局检查照旧在全量端到端中运行（AC-6）。

### 7.5 验收标准覆盖

| 验收标准 | 证据 |
| --- | --- |
| AC-1 | LANG-1（真实服务）；单元测试 `exportText`（英、日、韩名称） |
| AC-2 | LANG-2（真实服务，测试侧注入失败）；单元测试 `exportText`、`captionPipeline`（失败句的语言） |
| AC-3 | LANG-1 第 4 句（中文）；单元测试 `exportText`（`zh-*` 写“中文”） |
| AC-4 | LANG-1 / LANG-2：每行恰好一个标注、没有遗漏；“语言未识别”与四种以外语言写代码，由单元测试与代码阅读证明（规格 AC-4 已写明） |
| AC-5 | LANG-1（文件名、首行、顺序、时刻、不发请求、可再次导出）；回归 EXP-1～EXP-5、FAIL-1～FAIL-5、FIN-1～FIN-4 |
| AC-6 | LANG-1 / LANG-2：导出前后主页面与小窗 DOM 逐字相同，没有标注；单元测试：内层视图拿不到语言；渲染文件不改；`ui`、`pip`、`failedCaption` 观感用例回归 |

## 8. 宪章对照

- 最简单架构：只在已有的写入链上多传一个已有的值，不新增模块、端点或依赖。
- 安全与隐私：不新增日志、存储或网络请求。语言代码导出前重新校验，不会把异常字符写进导出行。不记录字幕内容：测试断言信息也不含字幕内容。
- 测试与质量：每项用户可见能力都有可独立执行的端到端用例（LANG-1、LANG-2）。涉及识别与翻译的部分用真实测试服务；“语言未识别”分支无法用真实服务造出，按规格以单元测试和代码阅读证明。

## 9. 风险、待验证假设与规格问题

### 9.1 待验证假设（实现中验证；附验证失败时的后备做法）

- **H-1**：在现有识别配置下（`universal/v2`、`LanguageIdMode=Continuous`、候选 `en-US,zh-CN,ja-JP,ko-KR`、句间 2 秒停顿、每句约 4～6 秒），语言切换后的第一句也能判定为正确语言。依据：现有集成测试只验证过单一语言素材（现状 §11），文档与代码都回答不了切换时的表现。验证：步骤 1 的集成测试。
  - 失败时的后备做法 1：只调整测试素材，产品不改。把每句加长到 6～8 秒，并把混合句组的句间停顿设为 3 秒（`gapMs`）后重测。
  - 失败时的后备做法 2：仍然误判时，说明这是识别服务在语言切换处的表现。按意图假设第 2 条，产品照识别结果写，导出与翻译使用同一语言，这仍是规格要求的行为。此时实现以 `replan` 结束，附上集成测试的观察结果，由技术负责人决定 AC-1 的验收素材（例如每种语言连说两句，只核对每种语言的第二句）。不自行放宽断言。

### 9.2 风险

- **R1 改动现有测试**：4 个端到端文件、3 个单元测试文件和 2 个测试辅助文件需要改动，用来适应新的行格式和新素材，并补充新的断言；原有断言的含义不变。逐个理由见 §11。
- **R2 端到端用时**：全量端到端增加约 3 分钟（`141` 命令），首次运行还要多合成 4 句 TTS 素材。
- **R3 识别把一句拆成两段**：会导致落定条目多于 4 条，用例会报失败而不是放过。后备做法同 H-1：调整素材的句子与停顿。

### 9.3 规格中需要技术负责人知悉的问题

无。规格与意图一致，FR-001～FR-009 都能按现有代码结构实现。规格中列为“建议，未纳入”的四种以外常见语言的中文名称，本计划按 FR-005 写语言代码，不扩大范围。

## 10. 拆分建议

不需要拆分。生产代码改动约 4 个文件、几十行，可以一次交付完成。

## 11. 计划修改的已有测试文件及理由

| 文件 | 理由 |
| --- | --- |
| `tests/unit/exportText.test.ts` | 导出行格式按 FR-001、FR-002 改变，现有期望行要加上语言标注；新增映射与“语言未识别”用例 |
| `tests/unit/captionTranscript.test.ts` | 新增记录语言、不向内层转发语言的用例；伪视图改为记录实际收到的参数 |
| `tests/unit/captionPipeline.test.ts` | 伪视图 `setStatus` 改为记录第三个参数；新增传值用例 |
| `tests/integration/speechRecognition.int.test.ts` | 新增混合语言识别用例（H-1） |
| `tests/support/tts.ts` | 支持逐句指定 TTS 声音（混合语言素材） |
| `tests/e2e/globalSetup.ts` | 预合成新素材 `mix-languages` |
| `tests/e2e/translationOverride.ts` | 调用记录增加定稿请求的 `sourceLanguage`（FR-003 的观察点） |
| `tests/e2e/exportCaptions.spec.ts` | 解析新行格式；新增每行 `【英语】` 断言 |
| `tests/e2e/failedCaption.spec.ts` | 解析新行格式；新增每行 `【英语】` 断言 |
| `tests/e2e/captionFlow.spec.ts` | 解析新行格式；新增每行 `【英语】` 断言 |
| `tests/e2e/glossary.translate.spec.ts` | 去掉时刻时一并去掉语言标注；比较逻辑不变 |
