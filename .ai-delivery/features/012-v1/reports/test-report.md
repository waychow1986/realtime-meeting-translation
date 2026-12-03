# 测试报告：翻译失败的句子留在字幕区，并补字幕小窗窄窗口跟随测试（Feature 012-v1，第 9 步独立核验，第 1 轮）

- 测试环境：`AIDH_SERVICE_WEB_URL` = https://cand-6570ba2a98ab.eastus2.cloudapp.azure.com（候选提交 `398603c6`，服务 `web` 状态 healthy），2026-12-03 07:22～07:35 UTC。
- 方法：在 Agent Pod 中用 Playwright 1.65.1 驱动 headed Chromium（Xvfb）像用户一样操作测试环境；素材由语音依赖 test 实例的 TTS 合成（8 句英语会议发言）；翻译失败按编码计划 §6.3 的方式在测试自己的浏览器页面内注入（包装 `fetch`，只把指定句子的定稿请求答成 NDJSON 错误行，其余请求发往真实服务）。不读应用源代码，不改代码、规格与冒烟集。复现步骤与脚本见 `evidence/README.md`、`evidence/scripts/`。
- 范围：首轮（`recheck.round = 1`，未指定条目），判定全部 9 条验收标准（AC-1～AC-9）与 6 个观感检查点（LF-001～LF-006）。
- 风险定级：AC-1～AC-5、AC-9 为核心流程（字幕不缺失、导出是“事后知道漏了哪句的唯一记录”）取高；AC-8（不回归）取高；AC-3 中；AC-6、AC-7 为自动测试要求，中；LF 为观感，中。

## 进度

- 已验：AC-1、AC-2、AC-3、AC-4、AC-5、AC-9、AC-6、AC-7、AC-8、LF-001～LF-006（全部）。
- 剩余：无。
- 下一步：无（已提交结果信封）。

## 要判定的条目与预期

| 编号 | 考什么 | 预期结果（依据） |
| --- | --- | --- |
| AC-1 | 定稿首次失败且重试也失败、或被直接拒绝的句子留在原位，显示原文 + “这句没能翻译”；麦克风、系统声音各一次 | 该句 `li` 留在前后两句之间；含“这句没能翻译”与识别原文（与发去翻译的文字相同，A-3）；无中文、无临时译文；重试失败情况共 2 个定稿请求（首次 + 1 次重试，间隔约 1 s），直接拒绝 1 个（FR-001～FR-006） |
| AC-2 | 单句失败不影响前后与状态 | 判定前已定稿的字幕在判定后不变；之后的句子出现中文定稿；状态始终“正在听”，无提示条（FR-009） |
| AC-3 | 小窗一致 | 小窗中每条的 id、形态、文字（含失败句的标签、原文、`lang`）与主页面相同；打开前判定（复制）与打开后判定（同步）两条路径都成立；小窗无导出控件（FR-013） |
| AC-4 | 停止后仍可翻看 | 停止后失败句仍在原位；在需要滚动的字幕区往上翻能完整看到；再次“开始”后仍保留（FR-012） |
| AC-5 | 连续 3 句失败 | 进入“出错”，提示“翻译已中断，请稍后重新开始。”；3 句都以失败句保留，各自原文（FR-010、FR-011） |
| AC-9 | 导出 | 失败句位置一行 `HH:MM:SS 【这句没能翻译】原文：<原文>`，时刻取判定失败时刻；其余行与页面中文定稿一致；“（此句未能翻译成中文）”不出现；时间不倒序；正在听、停止后、出错时、只有失败句时都可导出（FR-014～FR-017） |
| AC-6 | 小窗窄窗口跟随的自动测试存在，撤掉 TD-1102 时失败、当前通过 | 需看项目测试代码与撤掉修复后的运行（FR-022） |
| AC-7 | 该测试在全量端到端命令中，测试环境全量运行通过 | 需看部署声明与平台全量运行记录（FR-023） |
| AC-8 | 正常句与非中文句不变；现有全量端到端通过 | 正常句：白色、32 px（中号）中文定稿，小窗一致，导出行 `HH:MM:SS 中文`；非中文句显示“（此句未能翻译成中文）”、不显示原文、不导出（FR-018、FR-019、现状 §8.4、§8.7） |
| LF-001～LF-006 | 观感检查点（spec §15） | 见各条 |

## 逐条结论

证据路径均相对 Feature 目录（`evidence/…`）。

### AC-1 失败句留在字幕区（麦克风、系统声音、直接拒绝）——达标

- **麦克风·重试也失败**（`evidence/ac1-mic/`）：第 3 句的定稿请求被注入 `upstream_unavailable`，页面共发出 2 个定稿请求，间隔 1.000 s（首次 + 一次自动重试，`summary.txt` 的 `R 3` 两行）。判定后第 3 条 `data-status="failed"`，内容为标签“⚠ 这句没能翻译”+ 原文“The design team finished the new login screen last Friday.”（与发去翻译的 `text` 逐字相同，`lang="en-US"`），位于第 2 条（“今天我们将回顾移动应用的发布计划。”）与第 4 条（“我们还需要再增加两名工程师才能完成支付模块。”）之间；该条中无中文译文。判定前（重试等待期间）该条为 `finalizing` 并显示最后一条临时译文“设计团队上周五完成了新的登录界面”，判定后只剩标签 + 原文，之后不再变化（`ac2-timeline-check.txt`，符合 FR-006）。截图 `01-first-failed.png`、`03-main-end.png`。
- **系统声音·重试也失败**（`evidence/ac1-sys/`）：输入方式“系统声音”（共享播放器标签页），请求记录 `inputSource: system`；第 3 句 2 个定稿请求（间隔 1.001 s），结果与麦克风相同：第 3 条为失败句，位于第 2、4 条中文定稿之间（`summary.txt`、`03-main-end.png`）。
- **直接拒绝**（`evidence/ac1-reject-390/`，手机竖屏 390×844、特大字号）：第 2 句被注入 `upstream_rejected`，只发 1 个定稿请求（不重试），第 2 条立即成为失败句（标签 + 原文“Today we will review the release schedule for the mobile application.”），位于第 1、3 条中文定稿之间（`summary.txt`、`05-scrolled-back.png`）。
- 结论依据：spec FR-001～FR-006、意图 AC-1。

### AC-2 前后字幕照常、状态保持“正在听”——达标

- 三个场景的字幕时间线（`evidence/ac1-mic/ac2-timeline-check.txt`、`evidence/ac1-sys/ac2-timeline-check.txt`、`evidence/ac1-reject-390/ac2-timeline-check.txt`）：失败判定时已定稿的各条在之后所有快照中文字与形态不变、没有缺失；判定后状态序列只有 `running` → `stopped`（停止是测试点的）；失败句之后的句子全部成为中文定稿（如 ac1-mic 第 4、6、7、8 条）。
- 等到素材结束后 30 秒仍为“正在听”，提示条隐藏（`summary.txt` 的 `state` 行：`正在听`，`notice hidden`）。截图 `evidence/ac1-mic/03-main-end.png`（状态“正在听”）。
- 依据：spec FR-009、AC-2。

### AC-3 小窗中失败句与主页面一致——达标

- **打开后判定（同步路径）**：`evidence/ac1-sys/` 与 `evidence/ac5-three/` 在开始前打开小窗（小窗 560×260、命中窄窗口媒体查询，`steps.log`“pip opened”）。结束时与停止后，小窗 `#pip-captions` 每条的 id、形态、全文、标签、原文、`lang` 与主页面逐项相同（`summary.txt`：`pip==main at end: True`、`pipAfterStop==afterStop main: True`）。截图 `evidence/ac1-sys/07-pip-failed-scrolled.png`：小窗中失败句位于“今天我们将回顾移动应用的发布计划。”与“我们还需要再增加两名工程师才能…”之间，琥珀色标签“⚠ 这句没能翻译”+ 浅灰原文、左侧双线。
- **打开前判定（复制路径）**：`evidence/ac1-mic/`、`evidence/ac1-reject-390/` 在失败句出现后才打开小窗，结果同样逐项相同（`summary.txt`）；截图 `evidence/ac1-reject-390/07-pip-failed-scrolled.png`。
- 小窗中没有任何按钮（`pipStyles.exportCtl: False`）。
- 依据：spec FR-013、AC-3。

### AC-4 停止后失败句仍在、可往回翻——达标

- `evidence/ac1-reject-390/`（字幕区需滚动：内容高 2829 px、可视 643 px）：点“停止”后状态“已停止”，条目与停止前完全相同；在字幕区用滚轮往上翻，失败句完整出现在字幕区可视范围内（`steps.log`“scrolled back, failed caption fully visible = true”，截图 `05-scrolled-back.png`：标签“⚠ 这句没能翻译”与完整原文）。
- `evidence/ac1-mic/04-after-stop.png`、`evidence/ac1-sys/04-after-stop.png`：停止后失败句仍在原位。
- 再次“开始”后仍保留（FR-012）：`evidence/ac4-restart/restart-check.json` 与 `08-after-restart.png`——第二次运行中，第一次运行的各条（含第 2 条失败句）原样保留，新字幕排在其后。
- 依据：spec FR-012、AC-4。

### AC-5 连续 3 句失败——达标

- `evidence/ac5-three/`：第 2、3、4 句每句 2 个定稿请求（首次 + 重试，均失败）；第 4 句重试失败后状态变为“出错”，提示条显示“翻译已中断，请稍后重新开始。”（`summary.txt` 的 `state` 行；截图 `03-main-end.png`）。
- 3 句都以失败句留在第 1 条中文定稿之后，各自原文与各自请求的 `text` 相同；小窗同样有这 3 条（`pip==main at end: True`）；导出文件含 3 行失败句（`export-after-stop.txt`，“出错”状态下导出）。
- 依据：spec FR-010、FR-011、AC-5。

### AC-9 导出包含失败句——达标

- 停止后导出 `evidence/ac1-mic/export-after-stop.txt`（文件名 `字幕-20261203-072335.txt`）：

  ```
  导出日期：2026-12-03

  07:22:11 大家早上好。感谢各位参加每周的项目会议。
  07:22:18 今天我们将回顾移动应用的发布计划。
  07:22:25 【这句没能翻译】原文：The design team finished the new login screen last Friday.
  07:22:32 我们还需要再增加两名工程师才能完成支付模块。
  07:22:44 客户要求我们把发布时间改到三月底。
  ...
  ```

  失败句行在前后两句之间；时刻 07:22:25 与该句重试失败（判定）的时刻 07:22:25.304 一致（FR-015）；其余各行与页面中文定稿逐字相同；第 5 句“（此句未能翻译成中文）”没有出现在文件中；时刻不倒序。
- 正在听时导出：`evidence/ac1-sys/export-running.txt`（状态“正在听”时下载），失败句行在第 2、4 行之间，与停止后导出 `export-after-stop.txt` 内容相同。
- 出错时导出：`evidence/ac5-three/export-after-stop.txt`。直接拒绝的句子：`evidence/ac1-reject-390/export-after-stop.txt`（与重试失败写法相同，FR-005）。
- 只有失败句时（FR-017）：`evidence/only-failed/` 中第 1 条失败句出现时页面没有中文定稿，“导出字幕”已可用、说明隐藏（`steps.log`“at first failed {"finals":0,"failed":1,"hintHidden":true,…,"disabled":false}”，截图 `01-first-failed.png`），当即导出得到只含该失败句一行的文件 `export-at-first-fail.txt`；停止后导出 8 行全是失败句（`export-after-stop.txt`）。
- 依据：spec FR-014～FR-017、人的答案 R1、AC-9。

### AC-6 小窗窄窗口跟随的自动测试——无法验证（测试缺口 `test-gap`）

- 考什么：项目中存在一条以 560×260 打开小窗、检查每次字幕变化后最新一条完整可见的自动测试；撤掉 TD-1102 时它失败，当前代码上通过。
- 为什么无法验证：这是对项目测试代码及其在“撤掉修复的代码”上运行结果的要求。核验的工作区不含源代码与测试代码（按规则也不读），测试环境只部署当前代码、核验不能改代码，公开入口无法观察测试是否存在、能否在回退时失败。开发者自述见实现报告“步骤 5、6”（撤掉 `contain: size` 时 PIPN-1 失败在“最新一条完整可见”，恢复后通过），需人确认（`evidence/platform-runs.md`）。
- 亲手做的替代观察（支持“当前代码上通过”所守护的行为）：`evidence/ac6-pip-follow/`——小窗 560×260、命中窄窗口媒体查询、默认字号“中”，8 条字幕使 `.pip-scroll` 超出 588 px；66 次字幕变化每次最新一条都完整可见（`follow-records.json`，全部 `vis: true`，每条高度 ≤ 104 px < 字幕区 230 px），截图 `02-pip-end.png`。

### AC-7 该测试列入全量端到端命令并在测试环境通过——无法验证（测试缺口 `test-gap`）

- 考什么：AC-6 的测试列在项目全量端到端命令中，测试环境的全量运行包含它并通过。
- 为什么无法验证：需要读部署声明 `docs/deployment.json` 的全量命令与平台执行全量端到端命令的记录；核验读不到这两者。依据：编码计划 §5.2 写明新增 E2E-4 `bash scripts/e2e-run.sh 141 tests/e2e/failedCaption.spec.ts tests/e2e/pipNarrow.spec.ts`；`runtime/independent-test.md` 规定第 9 步开始时平台已在测试环境执行全量端到端命令且通过（`evidence/platform-runs.md`）。需人对照平台记录确认。

### AC-8 正常句与非中文句不变——达标

- **正常翻译**（`evidence/ac8-normal/`，不注入任何失败，开始前打开小窗）：8 句全部为中文定稿（`data-status="final"`、无 `data-kind`），白色 `rgb(255,255,255)`、32 px（中号）、左侧透明实线——与现状 §8.4 一致；页面上没有任何原文或“这句没能翻译”；小窗与主页面逐项相同；导出 `export-after-stop.txt` 为“导出日期”行 + 空行 + 8 行 `HH:MM:SS 中文`，与页面逐字一致、时间不倒序，文件名 `字幕-20261203-073241.txt`（现状 §8.7 格式）。截图 `03-main-end.png`、`02-pip-end.png`。
- **非中文结果**（`evidence/ac1-mic/`，第 5 句首次与重译都返回韩文）：第 5 条为“（此句未能翻译成中文）”（`data-kind="notice"`，琥珀色 `rgb(201,180,143)`、24 px、左侧实线），不含原文；导出文件中没有这一条（`export-after-stop.txt`）；小窗中同样为该提示（`03-main-end.png`、`summary.txt`）。
- 刚打开页面时的导出按钮与说明见 LF-005。
- “项目现有全量端到端测试全部通过”一项核验无法亲手运行，按 `runtime/independent-test.md`，平台已在第 9 步开始前于测试环境执行全量端到端命令并通过（`evidence/platform-runs.md`）；本条结论的亲手部分为上述界面与导出行为。
- 依据：spec FR-016、FR-018、FR-019、AC-8。

### LF-001 失败句的外观——达标

- 对照原型 `evidence/prototype-ref/proto-index.png`（“三种字幕的样子”②）。产品 `evidence/ac1-mic/03-main-end.png`：琥珀色小标签“⚠ 这句没能翻译”（文字 `rgb(227,179,65)` 即 `#e3b341`，半透明琥珀底、细边框圆角），后接原文；原文颜色 `rgb(208,215,222)`（`#d0d7de`，浅灰白，比中文定稿的白色暗）；整句字号 24 px = 中号 32 px × 0.75；左侧 `double 4px #e3b341` 琥珀色双线（`summary.txt` 的 `styles`）。特大字号下为 39 px = 52 × 0.75（`evidence/ac1-reject-390/summary.txt`）。

### LF-002 与两种现有字幕可区分——达标

- `evidence/ac1-mic/03-main-end.png` 同屏有三种：中文定稿（白色 32 px、无标签）、失败句（标签、浅灰原文、双线）、“（此句未能翻译成中文）”（琥珀色文字 `rgb(201,180,143)`、无标签、左侧实线 `solid`），一眼可分；中文定稿与提示的外观与现状 §8.4 相同（白色定稿；提示 0.75 倍字号、左侧实线）。

### LF-003 小窗中的外观与位置——达标

- 对照原型 `evidence/prototype-ref/proto-pip.png`。产品小窗（560×260）`evidence/ac1-sys/07-pip-failed-scrolled.png`、`evidence/ac1-reject-390/07-pip-failed-scrolled.png`：标签、浅灰原文、左侧双线与主页面相同（小窗计算样式：24 px、`rgb(208,215,222)`、`double rgb(227,179,65)`，`evidence/ac1-sys/summary.txt` 的 `pipStyles`），位于与主页面相同的前后两句之间；小窗内无导出控件（无任何按钮）。

### LF-004 长原文折行、无横向滚动、标签不拆行——达标

- 手机竖屏 390×844、特大字号（`evidence/ac1-reject-390/05-scrolled-back.png`）：原文折成 9 行显示，标签“⚠ 这句没能翻译”为 1 行（`getClientRects` = 1）；字幕区 `scrollWidth 351 = clientWidth 351`，文档无横向溢出（`summary.txt`）。小窗 560×260 特大字号（`07-pip-failed-scrolled.png`）原文折行、`scrollWidth 545 = clientWidth 545`。桌面 1440 宽同样无横向滚动（`evidence/ac1-mic/summary.txt`）。

### LF-005 导出说明文字——达标

- 刚打开页面：“导出字幕”不可用，旁边说明“还没有可导出的字幕。出现中文定稿字幕或没能翻译的句子后即可导出。”（桌面 `evidence/ac8-normal/00-initial.png`；手机 390 `evidence/ac1-reject-390/00-initial.png`；`summary.txt` 的 `initialHint`）。有字幕后按钮可用、说明隐藏（`hintAtEnd: hidden True, disabled False`；`evidence/only-failed/01-first-failed.png` 只有失败句时也如此）。与原型 `evidence/prototype-ref/proto-index.png` 工具条文字一致。

### LF-006 原型专属标注不出现——达标

- 所有场景页面文字中都没有“原型控制”“素材第”“待定”（各 `summary.txt` 的 `bodyText: null`）；截图中没有句号标注、黄色虚线控制区或“待定 Rn”（如 `evidence/ac1-mic/03-main-end.png`、`evidence/ac1-reject-390/05-scrolled-back.png`）。

### 两种视口的检查

- 桌面 1440×900：`evidence/ac8-normal/00-initial.png`、`evidence/ac1-mic/03-main-end.png`、`evidence/ac1-sys/03-main-end.png`、`evidence/ac5-three/03-main-end.png`——内容完整，无横向滚动，无报错或调试信息。
- 手机竖屏 390×844：`evidence/ac1-reject-390/00-initial.png`、`05-scrolled-back.png`——控制区按列表排布，字幕区纵向滚动，无横向滚动，按钮可点。
- 不该让用户看到的信息：页面与页面拿到的数据中没有凭据或调试信息；失败句只显示用户自己发言的识别原文（规格要求显示的内容）。

## 未申报的自定事项

无。核验中没有看到意图、规格与实现报告“实现中自定的事项”都没写的行为。（失败句原文带 `lang` 属性、“⚠”对读屏隐藏已在实现报告中申报。）

## 观察（不判达标与否）

1. 每次打开首页，浏览器控制台有一条“Failed to load resource: 404”，Playwright 的响应监听没有捕获到对应请求，推测是浏览器自己请求的站点图标；页面上没有任何报错（`evidence/ac1-mic/steps.log` 第 1 行）。
2. 手机竖屏下，“导出字幕”工具条固定在字幕区顶部，往回翻时字幕从它下面滚过、短暂被遮住一部分（`evidence/ac1-reject-390/05-scrolled-back.png` 顶部）；继续滚动即可完整阅读。这是现有布局（现状 §8.4 TD-1101，实现报告也有提及），本次没有改动。
3. 在失败句出现后才打开小窗的场景中，核验驱动先打开小窗、再把小窗视口改为 560×260，这一刻小窗没有立即滚到最新一条（`evidence/ac1-mic/01b-pip-after-open.png` 底部只露出失败句的一角）；下一次字幕变化后即跟随到底（`02-pip-end.png`）。这是测试驱动改视口造成的，不是用户会遇到的操作，不作判定。

## 冒烟的挑选与确认

- 候选（从本次端到端用例中挑主路径、单独运行用时短的）：
  - FAIL-1 麦克风·重试也失败：失败句在主页面、小窗、停止后与导出中都在（覆盖 AC-1～AC-4、AC-9 主路径）——`bash scripts/e2e-run.sh 171 tests/e2e/failedCaption.spec.ts -g "FAIL-1 "`（实现报告：约 2.5 分钟含安装）。
  - PIPN-1 小窗默认尺寸 560×260 下每次字幕变化后最新一条完整可见（AC-6 的回归保护）——`bash scripts/e2e-run.sh 181 tests/e2e/pipNarrow.spec.ts`（约 2.5 分钟含安装）。
- 冒烟用例更新：实现报告写明“本次没有使既有冒烟用例不再成立（SMK-005～SMK-007 的标题与命令不变）”，无需更新；核对：SMK-007（FIN-1）检查的是正常翻译的定稿、跟随、小窗与导出一致，本次正常句行为未变（AC-8 达标），确认无需更新，也无需去掉。

## 汇总

| 编号 | 结论 | 归类 |
| --- | --- | --- |
| AC-1 | 达标 | |
| AC-2 | 达标 | |
| AC-3 | 达标 | |
| AC-4 | 达标 | |
| AC-5 | 达标 | |
| AC-9 | 达标 | |
| AC-6 | 无法验证 | 测试缺口（需人确认实现报告步骤 6 的撤掉修复运行与 PIPN-1 用例） |
| AC-7 | 无法验证 | 测试缺口（需人对照部署声明与平台全量运行记录） |
| AC-8 | 达标 | |
| LF-001～LF-006 | 全部达标 | |

没有发现产品缺陷；没有未申报的自定事项。
