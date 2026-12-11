# 独立测试报告：导出字幕时附上原文语言（Feature 015-v1）

- 步骤：verify（第 1 轮，`recheck.items` 为空 → 全部条目）
- 测试环境：`web` https://cand-529e37c3473c.eastus2.cloudapp.azure.com（健康），被测提交 `af09134e2fb85e95b37ea4221ae4426534a1d566`
- 依据：意图第 2 版（AC-1～AC-6，Q1～Q4 人的答案）、`spec.md`（FR-001～FR-009、A-1～A-4）、`plan.md`（§3.2 导出格式、§6 可测性约定）、系统现状 §8.7
- 方式：Pod 内 Playwright 驱动 Chromium（有头），像用户一样打开页面、开始、停止、导出；声音素材为自行用测试依赖 `speech` 的 TTS 合成的英/日/韩/中四句混合音频，识别与翻译走测试环境的真实服务。操作步骤见 `evidence/steps.md`。
- 测试身份：应用没有登录，部署声明没有 `testIdentities`（plan §6.4），不需要机密。

## 进度

- 已验：AC-1、AC-2、AC-3、AC-4、AC-5、AC-6（全部）
- 剩余：无
- 下一步：无（已提交结果信封）

## 要判定的条目与预期

规格没有观感检查点（spec“观感检查点”：本次没有新界面，页面不变由 AC-6 判定），没有原型材料。

| 编号 | 考什么 | 风险 | 预期结果（来源） |
| --- | --- | --- | --- |
| AC-1 | 英、日、韩依次发言后导出，每条中文定稿字幕行标原文语言且与实际一致 | 高（核心流程、显示数据与实际一致） | 每行 `HH:MM:SS 【英语】…`/`【日语】…`/`【韩语】…`，与发言语言一致，且等于该句定稿翻译请求的 `sourceLanguage`（FR-001、FR-003、FR-004） |
| AC-2 | 定稿翻译失败的句子导出时标原文语言 | 高 | 该行 `HH:MM:SS 【日语】【这句没能翻译】原文：<页面上的识别原文>`（FR-002） |
| AC-3 | 中文发言标“中文” | 高 | 中文句一行为 `HH:MM:SS 【中文】…`（FR-004） |
| AC-4 | 有语言的句子全都有标注；没有语言的句子照常导出并标“语言未识别” | 高 | 每个字幕行恰好一个标注；无语言时 `【语言未识别】`（正常句与失败句都适用，FR-006）；四种以外语言写代码原样，如 `【fr-FR】`（FR-005） |
| AC-5 | 除标注外其余内容与现状一致 | 中 | 首行 `导出日期：YYYY-MM-DD`+空行；按页面顺序每句一行；时刻为本地 24 小时制、秒以下舍去、不倒序（某条晚于其后各条时写其后最早的时刻）；文件名 `字幕-YYYYMMDD-HHMMSS.txt`（导出时刻）；临时字幕、被中断字幕、“（此句未能翻译成中文）”不出现；导出时不发网络请求；可再次导出且内容相同；按钮可用条件不变（FR-007、FR-008，系统现状 §8.7） |
| AC-6 | 导出前后主页面与小窗字幕不变，不出现语言标注 | 中 | 导出前后 `#captions`、`#pip-captions` 逐字相同；页面与小窗任何地方没有 `【英语】` 等标注；字幕样子符合系统现状 §8.4、§8.5（FR-009） |

## 逐条结论

### AC-1 英、日、韩发言后导出，每条中文定稿字幕标明原文语言 —— 达标（met）

- 操作：run-normal（不拦截任何请求，真实识别与翻译）。页面依次出现 4 条中文定稿字幕后停止、导出两次。
- 看到的导出文件（`evidence/run-normal/export-1-字幕-20261211-174824.txt`）：

  ```
  导出日期：2026-12-11

  17:47:45 【英语】在我们讨论明年的新营销计划之前，先审阅一下季度预算报告。
  17:47:56 【日语】下周的会议上，预计将详细说明新产品的销售战略。
  17:48:05 【韩语】今天下午打算和客服支持团队一起详细讨论服务改进方案。
  17:48:14 【中文】下个月我们会在上海举办一次新产品发布会，并邀请主要客户参加。
  ```

- 比对：素材第 1～3 句依次为英、日、韩语，标注一致；定稿请求的 `sourceLanguage` 依次为 `en-US`、`ja-JP`、`ko-KR`、`zh-CN`（`result.json` `translationFinalCalls`），与标注对应（FR-003）。标注紧跟“时刻 + 1 个空格”，与字幕文字之间无空格（FR-001）。每行字幕文字与页面上该条逐字相同（`result.json` `before.rows`）。
- 同样的结果在另一次运行（run-fail 第 1 行 `【英语】`、run-faildelay 第 1、3 行 `【英语】`/`【韩语】`）中复现。
- 证据：`evidence/run-normal/export-1-字幕-20261211-174824.txt`、`evidence/run-normal/result.json`、`evidence/run-normal/03-before-export-1440.png`、`evidence/run-faildelay/export-1-字幕-20261211-175350.txt`

### AC-2 定稿翻译失败的句子导出时标明原文语言 —— 达标（met）

- 操作：run-fail。测试侧让日语句（第 2 句）的定稿翻译请求返回 `upstream_unavailable`（首次与重试都失败，`translationFinalCalls` 中两次 `ja-JP` 请求）。页面该句显示“⚠ 这句没能翻译”与识别原文（截图 `04-after-export-1440.png`，徽标为琥珀色）。
- 导出该行：`17:45:59 【日语】【这句没能翻译】原文：来週の会議では、新しい製品の販売戦略について詳しく説明する予定です。`——语言与实际所说（日语）一致，原文与页面 `.caption-failed-source` 显示的一致，时刻等于页面判定失败的时刻（`finals` id 2 为 17:45:59），格式与 FR-002 一致。
- 证据：`evidence/run-fail/export-1-字幕-20261211-174627.txt`、`evidence/run-fail/04-after-export-1440.png`、`evidence/run-fail/result.json`、`evidence/run-faildelay/export-1-字幕-20261211-175350.txt`

### AC-3 中文发言标“中文” —— 达标（met）

- run-normal、run-fail、run-faildelay 三轮中，第 4 句（中文发言）均导出为 `HH:MM:SS 【中文】下个月我们会在上海举办一次新产品发布会，并邀请主要客户参加。`，定稿请求 `sourceLanguage` 为 `zh-CN`。
- 证据：`evidence/run-normal/export-1-字幕-20261211-174824.txt`、`evidence/run-fail/export-1-字幕-20261211-174627.txt`、`evidence/run-normal/result.json`

### AC-4 有语言的句子全部带标注；没有语言的句子照常导出并标“语言未识别” —— 达标（met）

- 没有遗漏：本次全部导出文件（run-normal、run-fail、run-faildelay、run-interrupt 各 2 份，run-ws-* 各 1 份）中每个字幕行都恰好一个语言标注，位置在时刻之后；识别给出语言的句子没有一行缺标注。
- 语言未给出（FR-006）：规格写明“识别服务何时不给出语言无法在真实会议中指定”。本轮在测试侧改写识别服务经 WebSocket 下发的识别结果，删去其中的语言字段，模拟识别服务不给出语言（见 `evidence/steps.md`）：
  - run-ws-none（4 句都不给语言）：4 行全部为 `HH:MM:SS 【语言未识别】<中文字幕>`，照常导出；对应定稿请求都不带 `sourceLanguage`。
  - run-ws-none-fail（不给语言 + 日语句翻译失败）：失败句为 `17:52:14 【语言未识别】【这句没能翻译】原文：来週の会議では…`，其余 3 行 `【语言未识别】`。
- 四种以外的语言写代码（FR-005）：run-ws-mix 把识别给出的 `ja-JP` 改写为 `fr-FR`：日语句导出为 `【fr-FR】`，与定稿请求 `sourceLanguage: fr-FR` 一致。
- 同一轮中韩语句的识别结果语言被删去，但导出为 `【fr-FR】`。核对 `wsSamples`：该句识别过程中最早几条临时结果被识别服务判为 `ja-JP`（已改写为 `fr-FR`），之后的 `ko-KR` 被删去；按规格 A-3（“定稿识别没有给出时，沿用这句话识别过程中最近一次给出的语言”）应为 `fr-FR`，且与该句定稿请求的 `sourceLanguage` 一致，符合规格。
- 说明：这是在测试侧改写依赖返回的数据，模拟“没有给出语言”和“其他语言”，不是真实服务自然产生的情形；产品本身未做任何改动或使用测试入口。
- 证据：`evidence/run-ws-none/export-字幕-20261211-175145.txt`、`evidence/run-ws-none/result.json`、`evidence/run-ws-none-fail/export-字幕-20261211-175242.txt`、`evidence/run-ws-mix/export-字幕-20261211-175050.txt`、`evidence/run-ws-mix/result.json`、`evidence/run-normal/export-1-字幕-20261211-174824.txt`、`evidence/steps.md`

### AC-5 除新增标注外其余内容与现状一致 —— 达标（met）

逐项比对（预期见上表）：

| 项 | 看到的 | 证据 |
| --- | --- | --- |
| 首行与空行 | 每份文件首行 `导出日期：2026-12-11`（浏览器本地日期），第 2 行为空，每行以 `\n` 结尾 | 各 `export-*.txt` |
| 按页面顺序每句一行 | 行顺序与页面 `data-segment-id` 升序一致；run-faildelay 中第 2 句失败判定晚于第 3 句定稿，导出仍按页面顺序（第 2 句在前） | `run-faildelay/result.json` `finals` |
| 时刻 | 每行时刻等于该条在页面上成为定稿/失败的本地时刻（秒以下舍去），如 run-normal 17:47:45 / 17:47:56 / 17:48:05 / 17:48:14 与 `finals` 一致 | `run-normal/result.json` |
| 不倒序 | run-faildelay：第 2 句失败于 17:53:39，晚于第 3 句（17:53:31），导出写为 `17:53:31 【日语】【这句没能翻译】…`，即其后各条中最早的时刻（17:53:31、17:53:41 中的较早者） | `run-faildelay/export-1-字幕-20261211-175350.txt` |
| 文件名 | `字幕-20261211-174824.txt` 等，与点击导出的本地时刻一致（`exports[].clickLocal`） | `run-*/result.json` |
| “（此句未能翻译成中文）”不出现 | run-fail 页面第 3 条为该提示，导出文件中没有该行（只有 3 行） | `run-fail/04-after-export-1440.png`、`run-fail/export-1-字幕-20261211-174627.txt` |
| 临时 / 被中断字幕不出现 | run-interrupt：第 2 句只说了开头就点“停止”，页面保留“下周的…”（浅灰、左侧虚线，`data-status="interim"`），导出只有第 1 句一行 | `run-interrupt/03-before-export-1440.png`、`run-interrupt/export-1-字幕-20261211-175210.txt`、`run-interrupt/result.json` |
| 识别原文只在失败句一行 | 正常句行只有中文字幕 | 各 `export-*.txt` |
| 导出时不发网络请求 | 四轮共 8 次导出，`requestsDuringExport` 均为空 | `run-*/result.json` |
| 可再次导出 | 每轮第二次导出内容与第一次逐字节相同（只有文件名秒数不同），字幕未清空 | `run-normal/export-2-字幕-20261211-174827.txt` |
| 不写浏览器存储 | 导出后 `localStorage` 只有 `rtmt.guideSeen`，`sessionStorage` 为空 | `run-normal/result.json` `storage` |
| 按钮可用条件与说明 | 开始前按钮不可用，说明“还没有可导出的字幕。出现中文定稿字幕或没能翻译的句子后即可导出。”；有字幕后可用、说明隐藏；小窗中没有导出控件 | `run-normal/01-initial-1440.png`、`run-normal/03-before-export-1440.png`、`run-normal/04-pip-after-export.png` |

- 范围说明：“被中断的字幕”按用户路径（说到一半点“停止”）验证；停止后该条在页面上的状态属性为 `interim`，显示为临时字幕样子，没有出现系统现状 §8.4 所述的 `interrupted`（浅灰斜体）样子。这一显示与本次改动无关（渲染文件不在本次范围），记为观察；导出中该条不出现，符合本条。
- 证据：`evidence/run-normal/export-1-字幕-20261211-174824.txt`、`evidence/run-normal/export-2-字幕-20261211-174827.txt`、`evidence/run-normal/result.json`、`evidence/run-faildelay/export-1-字幕-20261211-175350.txt`、`evidence/run-faildelay/result.json`、`evidence/run-fail/export-1-字幕-20261211-174627.txt`、`evidence/run-fail/04-after-export-1440.png`、`evidence/run-interrupt/export-1-字幕-20261211-175210.txt`、`evidence/run-interrupt/03-before-export-1440.png`、`evidence/run-normal/01-initial-1440.png`

### AC-6 导出前后主页面与小窗字幕不变，不出现语言标注 —— 达标（met）

- 导出前后 `#captions` 与 `#pip-captions` 的 innerHTML 逐字相同：run-normal、run-fail、run-faildelay、run-interrupt 四轮 `sameMain: true`、`samePip: true`。
- 7 轮的主页面与小窗文字中都没有 `【英语】`、`【日语】`、`【韩语】`、`【中文】`、`【语言未识别】`、`【fr-FR】`；页面数据（`result.json` 中各条文字）中也没有。
- 样子：定稿字幕白色大字；失败句为琥珀色“⚠ 这句没能翻译”徽标（计算色 `rgb(227,179,65)` = `#e3b341`）+ 较小的原文、左侧双线；提示条目左侧实线、颜色较暗；小窗深色背景（`rgb(13,17,23)` = `#0d1117`）、状态条与字幕列表，与系统现状 §8.4、§8.5 描述一致。
- 宽度：1440 与 390 两种宽度下字幕完整可读，390 下无横向滚动（`scrollWidth` 390 = `clientWidth` 390），按钮可点。
- 证据：`evidence/run-normal/03-before-export-1440.png`、`evidence/run-normal/04-after-export-1440.png`、`evidence/run-normal/03-pip-before-export.png`、`evidence/run-normal/04-pip-after-export.png`、`evidence/run-normal/05-after-export-390.png`、`evidence/run-normal/result.json`、`evidence/run-fail/04-after-export-1440.png`、`evidence/run-fail/05-after-export-390.png`、`evidence/run-fail/result.json`

## 桌面与手机宽度检查

- 1440：`run-*/01-initial-1440.png`、`03-before-export-1440.png`、`04-after-export-1440.png`——内容完整，无报错或调试信息。
- 390：`run-*/05-after-export-390.png`（含 `-full`）——顶栏两行排布，字幕区内纵向滚动，无横向滚动。
- 不该让用户看到的信息：页面、小窗、导出文件中没有调试信息或其他用户的数据；导出不发网络请求。服务日志中没有本次合成句子的任何片段（`evidence/service-logs-check.txt`：检索 0 条）。

## 未申报的自定事项

无。导出行格式、名称表、地区变体、代码原样、“语言未识别”均有意图 / 规格 / 计划出处；没有发现多出的功能、规则或数值。

## 观察（不判达标与否）

1. 说到一半点“停止”后，未完成的那条在页面上仍为临时字幕样子（`data-status="interim"`，末尾“…”、左侧虚线），而不是系统现状 §8.4 所述的被中断样子（浅灰斜体）。与本次改动无关，导出中不出现（`evidence/run-interrupt/03-before-export-1440.png`）。
2. 服务端 `translation_completed` 日志带 `sourceLanguage` 字段（系统现状 §9.2 白名单中已有，服务端本次未改）。规格“安全、隐私”中的“原文语言…不写入任何日志”指导出功能；导出本身不产生任何请求与日志（`evidence/service-logs-check.txt`）。
3. 测试工具注意：用 Playwright `page.route` 拦截请求时字幕小窗的样式表无法加载（白底无样式），不拦截时正常。这是测试工具的现象，不是产品问题（`evidence/harness-pip-probe/`）。

## 冒烟的挑选与确认

- 候选：LANG-1（依次说英、日、韩、中四种语言，导出每句都标原文语言），出自本次端到端用例 `functionalTests[0]` 的 `tests/e2e/exportLanguage.spec.ts`，覆盖本次主路径（AC-1、AC-3、AC-5、AC-6），单独运行约 1 分钟。命令：`bash scripts/e2e-run.sh 221 tests/e2e/exportLanguage.spec.ts -g "LANG-1 "`。
- 实现报告“冒烟用例更新”：无需更新（SMK-007、SMK-008 在被测提交的检出上使用已更新的导出解析）。确认：两条老用例的命令不变，本次需求没有改变它们所测的老功能本身，无需更新；不去掉任何用例。

## 汇总

| 编号 | 结论 |
| --- | --- |
| AC-1 | 达标 |
| AC-2 | 达标 |
| AC-3 | 达标 |
| AC-4 | 达标（“语言未识别”与代码原样两支以测试侧改写识别结果模拟） |
| AC-5 | 达标 |
| AC-6 | 达标 |

6 条全部达标，无产品缺陷，无未申报的自定事项。
