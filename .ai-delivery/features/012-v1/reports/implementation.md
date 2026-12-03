# 实现报告：翻译失败的句子留在字幕区，并补字幕小窗窄窗口跟随测试（Feature 012-v1）

依据：编码计划 `plan.md`（已批准）、意图第 2 版、`spec.md`、批准的原型第 1 轮。

## 进度

- 已完成：
  - 步骤 1（单元测试先行）：`captionPipeline`（U1～U9，及按 FR-001 改预期的 3 个既有用例）、`captionTranscript`、`exportText`、`mirroredCaptionView` 新增用例。在**旧代码**上运行：25 条失败（`setFailed` 不存在 / 失败句仍被移除 / 导出记录没有 `kind`）；U7（停止时不标为失败，属现有行为）在旧代码上即通过。
  - 步骤 3（实现）：`captionPipeline.ts`（`failed` 状态；`finalize` 中的 `dropSegment` 改为 `markFailed`，计数逻辑不动）、`captionView.ts`（`setFailed`，只用 `createElement` + `textContent`）、`mirroredCaptionView.ts`（转发）、`captionTranscript.ts`（`kind: 'caption' | 'failed'`）、`exportText.ts`（失败行前缀）、`messages.ts`（两条文案）、`styles.css`（两个变量、三条规则）、`index.html`（导出说明新文案）。`main.ts`、`pip.ts` 与服务端未改。
  - 步骤 2（端到端用例）：`translationOverride.ts` 增加 `attempt: 'all'`、`action: 'error'`（带 `code`）与定稿请求的 `text`；新增 `failedCaption.spec.ts`（FAIL-1～FAIL-5）。在**旧代码**（`ba215d5` 构建，本机远程模式）上 5 条全部失败，失败点都是“失败句在页面上”：FAIL-1/2/3 `#captions > li.caption[data-status="failed"]` 期望 1 条、实际 0 条；FAIL-4 期望 3 条失败句、实际 0 条；FAIL-5 第一条失败句始终不出现。新代码上 5 条全部通过。
  - 步骤 4：`exportCaptions.spec.ts` EXP-1 说明文字改为 R3 新文案；EXP-5 改为“导出各行 = 页面按顺序的中文定稿与失败句（`【这句没能翻译】原文：…`）”，并断言其中 3 条失败句行；`stall.spec.ts` 只改标题（“只丢弃该句”→“保留该句”）。EXP-1、EXP-5 在新代码上通过。
  - 步骤 5、6（PIPN-1，AC-6）：新增 `pipNarrow.spec.ts`。三次运行（本机远程模式）：当前代码**通过**（71 秒）→ 只删去 `body.pip .pip-scroll` 的 `contain: size;`（撤掉 TD-1102，临时工作树，未提交）**失败**在“after every caption change the newest caption is completely visible in the caption window”（58 次记录中 39 次最新一条不可见，小窗文档溢出 440 px，`.pip-scroll` 不再滚动）→ 恢复后再次**通过**（71 秒）。H1～H4 均成立（小窗 560×260、命中窄窗口媒体查询；默认字号下每条字幕不高于字幕区）。
  - 步骤 7：README（FAIL、PIPN 用例说明，E2E-4）；`docs/deployment.json` 与 `runtime/deployment.json` 由编码计划写出，本次未改。截图见 `reports/screenshots/`。
  - 收尾检查（全部通过）：`npm run lint`、`npm run typecheck`、`npm run build`；`npm test` 28 个文件 427 条（约 6 秒）；`npm run test:integration` 9 个文件 33 条（89 秒，dev 实例）；本机服务（`PORT=8099 npm start`）上**同时**运行 E2E-4（`bash scripts/e2e-run.sh 141 …`，6 条通过，396 秒含安装）与 `functionalTests`（`bash scripts/e2e-run.sh 151 … -g "FAIL-|PIPN-|EXP-1 |EXP-5 "`，8 条通过，424 秒含安装）；服务日志 `upstream_throttled` 0 条、error 级 0 条。
- 正在做：无。
- 剩余：无。既有端到端用例（E2E-1～E2E-3 中未改动的部分）按平台规定不在会话中运行，由测试环境全量执行。
- 关键决定：见“与计划的偏离”与“实现中自定的事项”。
- 下一步：平台准备测试环境，执行 `functionalTests`、E2E-1～E2E-4 与冒烟。
- 测试环境检查退回后的复核（会话 0017，见文末“测试环境检查退回的判断”）：判断为测试环境问题，不是产品错或用例错。产品代码与端到端用例都没有改动，只更新了本报告。下一步：平台重新准备测试环境。

## 观感检查（截图在 `reports/screenshots/`）

| 检查点 | 截图 | 结果 |
| --- | --- | --- |
| LF-001 | `LF-001.png`（桌面 1366×900，停止后） | 失败句位于两条中文定稿之间：琥珀色“⚠ 这句没能翻译”小标签 + 浅灰白原文，字号约 0.75 倍，左侧琥珀色双线 |
| LF-002 | `LF-002.png`（手机宽 390×844） | 失败句（标签、双线）与正常中文定稿（白色大字）和“（此句未能翻译成中文）”（琥珀色文字、实线）可一眼区分 |
| LF-003 | `LF-003.png`（小窗 560×260） | 小窗中失败句的标签、原文、双线与主页面相同 |
| LF-004 | `LF-004.png`（390 宽、特大字号） | 原文折行显示，标签不拆行，无横向滚动（FAIL-1 另有断言） |
| LF-005 | `LF-005.png`（桌面 1366×900，刚打开） | 导出按钮不可用，说明为“还没有可导出的字幕。出现中文定稿字幕或没能翻译的句子后即可导出。” |
| LF-006 | 无单独截图 | FAIL-1 断言页面没有“原型控制”“素材第”“待定” |

与原型对照：用 1366×900 打开 `prototype/index.html`，“三种字幕的样子”中失败句的颜色（`#e3b341`、`#d0d7de`）、字号比例、双线、标签样式与产品一致，未发现需要修改的差异，因此本轮对照后没有改动样式。截图中看到的两处现有布局（手机宽下“导出字幕”工具条压在字幕上方、小窗状态条压在第一行字幕上）是现有行为，意图“不改动布局”，未改。

## 待验证假设的结果

| 编号 | 结果 |
| --- | --- |
| H1 | 成立：小窗页面 `setViewportSize(560×260)` 后为 560×260，命中窄窗口媒体查询 |
| H2 | 成立：默认字号“中”下每条字幕高度 ≤ 小窗字幕区（前置条件断言通过） |
| H3 | 成立：6 句后 `.pip-scroll` 滚动余量 ≥ 100 px |
| H4 | 成立：撤掉 TD-1102 后 PIPN-1 失败在“最新一条完整可见”上 |
| H5 | 2 条命令（E2E-4 与 `functionalTests`）同时运行 0 次限流；4 条全量并行待测试环境 |
| H6 | 基本准确：FAIL-1/2/3/5 与 PIPN-1 各 1.2～1.3 分钟，FAIL-4 约 27 秒，E2E-4 含安装约 6.6 分钟（比估计的 10 分钟短） |

## 与计划的偏离

- 非实质（已在 `plan.md` §7.4 第 6 步下注明）：
  1. PIPN-1 灵敏度自检：应用的 CSP 为 `style-src 'self'`，注入的 `<style>` 不生效（第一次运行时自检因此误判为“可见”）；改为对 `.pip-scroll` 做 CSSOM 写入 `style.setProperty('contain', 'none')` 并断言计算值为 `none`。
  2. PIPN-1 “超出小窗高度 ≥ 100 px”的前置条件取 `.pip-scroll` 滚动余量与小窗文档溢出的较大者，否则撤掉 TD-1102 时用例会先失败在前置条件上；另加断言当前代码下 `.pip-scroll` 本身滚动余量 ≥ 100 px。
  3. FAIL-2（系统声音）不检查小窗内的样式（只检查主页面样式与小窗内容一致）：README 记载的已知限制——启用 Playwright 路由（播放器标签页）后小窗样式表在测试中可能不生效；小窗样式由 FAIL-1 覆盖。
  4. AC-2 “失败判定之后，它之前的各条没有变化”只针对判定时**已是定稿**的条目（意图原文“已显示的中文字幕不变”），避免把恰好还在定稿中的前一句误判。
- 实质：无。

## 实现中自定的事项

- 业务规则与数值：无新增。失败句的归类沿用计划 TD-1203（含“非中文结果的重译请求重试后仍失败”也保留为失败句，计入连续失败）；重试次数、间隔、“连续 3 句 / 3 次网络失败”规则均未改。
- 按这类产品惯例做的辅助显示：失败句原文写 `lang`（取识别语言，便于读屏按原文语言朗读），“⚠”对读屏隐藏（计划 TD-1205）。
- 测试用数值（不影响产品）：FAIL-1 视口 900×600、特大字号；FAIL-2～5 视口 1280×720；FAIL-5 让第 1～10 句都被拒绝；“完整可见”允许 1 px 误差；字号比例允许 ±0.5 px。
- 不得不偏离原型之处：无。

## 冒烟用例更新

本次没有使既有冒烟用例不再成立（SMK-005～SMK-007 的标题与命令不变）。建议平台在第 12 步登记（计划 §6.6）：

- FAIL-1：`bash scripts/e2e-run.sh 171 tests/e2e/failedCaption.spec.ts -g "FAIL-1 "`，约 2.5 分钟（含安装）。
- PIPN-1：`bash scripts/e2e-run.sh 181 tests/e2e/pipNarrow.spec.ts`，约 2.5 分钟（含安装）。

## 测试环境检查退回的判断（会话 0017）

退回内容：`fullEndToEndCommands[0]`（E2E-1 stall）、`[1]`（E2E-2）、`[3]`（E2E-4）、`functionalTests[0]`、SMK-006、SMK-007 重跑后仍失败；`[2]`（E2E-3）与 SMK-005 通过。

能看到的日志摘要（完整日志在平台存储中，会话里读不到）里，每条失败都发生在点“开始”之后。状态停在“正在启动…”，15 秒内到不了“正在听”，其中一部分随后转为“出错”。所有用例在开始阶段就失败了，没有一条走到本次改动的断言（失败句、小窗跟随、导出）。E2E-1（stall，8 条）、SMK-007（FIN-1）这些既有用例是同样的失败形态。

判断：**不是产品错，也不是用例错，是测试环境运行期间开始识别的那一段（语音令牌或语音识别连接）出了问题。** 依据如下：

1. 本交付改动的产品代码只有字幕显示与导出（`captionPipeline`、`captionView`、`mirroredCaptionView`、`captionTranscript`、`exportText`、文案、样式、导出说明）。开始流程（`main.ts` 的 `start`、`recognition.ts`、`audioSource`/`displayAudio`、服务端 `/api/speech-token` 与令牌服务）都没有改，见 `git diff 5416118 HEAD -- src/`。失败的点在开始流程上，本次改动碰不到。
2. 同一次检查中，E2E-3 通过，其中不少用例同样点“开始”、真实识别（GL-01、captions、streaming、non-chinese、exportCaptions、captionSpacing）。同一镜像、同一测试环境里，开始流程本身能用。
3. 本机复现：用同一提交构建服务（`PORT=8099 npm start`，dev 依赖实例），按测试环境的方式，**同时**运行 4 条 `fullEndToEndCommands`、`functionalTests` 与冒烟组（SMK-005→006→007 依次执行）。每组在各自的检出副本里运行，`TMPDIR` 各自独立。结果：
   - E2E-1 stall 8/8 通过（15.5 分钟）；E2E-4 6/6 通过（6.7 分钟）；`functionalTests` 8/8 通过（7.1 分钟）；SMK-005、SMK-006、SMK-007 均通过。
   - E2E-2 23 条中 22 条通过、1 条失败：IQA-301 第 3 次运行，定稿 5/6。E2E-3 43 条中 42 条通过、1 条失败：IQA-304，第 2、3 句为“没能翻译”。两条都是既有用例，在测试环境里都通过了。原因是本机 4 组以上同时运行时，dev 的 `chat-model` 被限流：服务日志 `upstream_throttled`（429）共 189 次，其中定稿 34 次，个别句子定稿与重试都被限流。旧代码会直接丢掉这类句子，同样凑不够定稿数，所以这不是本次改动造成的回归。这正是编码计划 H5 预先估计的风险。测试环境这次没有出现这类失败，按计划不放宽断言，也不改部署声明。
   - 开始阶段一次也没有失败。
   - 之前另外单独运行 FIN-1（SMK-007）、PIPN-1，以及 stall“长时间无声不误报”3 条命令，同时运行时也都通过了。
4. 排除过的假设：E2E-3 的 GL-04 会把共用术语表填满 500 条，开始时这 500 条全部作为识别提示词，我怀疑语音服务因此拒绝会话。本机把术语表填满 500 条后运行 PIPN-1，**通过**，假设不成立；测试数据已清理。

没有改的：产品代码、端到端用例、部署声明、`runtime/deployment.json`。按规则不为通过而改测试；这些失败也不是用例写错了。

无法在本会话确认的：测试环境里开始识别到底卡在令牌签发还是识别连接上。要看平台日志里 `request_completed` 中 `/api/speech-token` 的状态，以及语音 `test` 实例在检查时段的可用性。会话读不到这些。已在结果信封中提出，由技术负责人或平台核查。

### 本次运行的检查与用时

- `npm run lint`、`npm run typecheck`：通过。
- `npm test`：28 个文件，427 条通过（约 6 秒）。
- 上面第 3 条的本机全量并行复现：约 17 分钟。
- 没有运行：`npm run test:integration`（本次没有改代码，上次会话已通过）；测试环境上的任何命令（会话里无法访问）。

## 实现中自定的事项（会话 0017）

无。

## 冒烟用例更新（会话 0017）

无。
