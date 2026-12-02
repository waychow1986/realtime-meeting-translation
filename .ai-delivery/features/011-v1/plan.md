# 编码计划：第二句字幕一直停在临时状态，不会定稿（缺陷修复，Feature 011-v1）

> 依据：意图第 2 版（已确认，AC1～AC8、假设 A1～A4）、`spec.md`（FR-001～FR-013、LF-001～LF-006）、原型第 1 轮、`.ai-delivery/system-current.md`（下称“现状”）、项目宪章与仓库现状。现状中已有的结构、约定与命令一律沿用，本计划只写本次改什么。
>
> 修订（2026-12-02，按 coding-plan.approve 退回意见，e2e-delegate）：其余内容（根因、两条 CSS 修复、FIN-1～FIN-4、IQA-119 去掉跳过、小窗一并修复）不变，只改端到端命令的组织：在 `docs/deployment.json` 声明 `fullEndToEndCommands`，把项目全部端到端用例按文件拆成 3 条互不依赖、可并行的命令；`functionalTests` 只运行 `tests/e2e/captionFlow.spec.ts` 与 IQA-119。改动见 §0 最后一条、TD-1107～TD-1109、§4 步骤 5、§5.2、§5.3、§6.6、§9.1 H6～H7、§9.2 R3/R5、§9.4。

## 0. 结论摘要

- **根因（已用一次性实验证实，见 §1）**：交付“导出本次字幕”（提交 `e81d73d`，TD-912）把字幕区 `#caption-panel` 改为两行网格（工具条 + `.caption-scroll`），同时去掉了 `.caption-scroll` 原来的 `position: absolute; inset: 0`。在宽度 ≤ 1099.98 px 的窄窗口布局中（现状 §8.3：`body` 高度改为 `auto`、字幕区 `min-height: 55vh`），网格的 `minmax(0, 1fr)` 行没有确定高度，于是**字幕列表的内容把字幕区越撑越高**：字幕区不再在 `.caption-scroll` 内滚动，而是整页变长。结果是：
  - `.caption-scroll` 永远没有可滚动的余量，`DomCaptionView` 的“停留在底部时自动跟随”（`scrollToEnd`）什么也不做，“回到最新字幕 ↓”也永远不会出现；
  - 新的临时 / 定稿字幕被追加到视口下方，用户只看到停在视口底边的那一条（IQA-119 在 900×600、特大字号下恰好是第 2 句的临时字幕“新的…”），之后整场会议的字幕都看不到，字幕区“不再往下走、没法滚动查看”。
  - IQA-119 的失败点正是这一点：在 900×600 下轮询 `scrollHeight - clientHeight`，一直为 0（`010-v1/reports/implementation.md` 第 147 行）。它在 `cb184c1`、本地模式和远程模式下都失败，与识别 / 翻译服务无关，这也与上述根因一致。
  - 同一原因还影响**字幕小窗**：小窗宽 560 px，窄窗口的媒体查询在小窗文档中同样生效（`body` 高度变为 `auto`），`.pip-scroll` 从不滚动，小窗显示满之后就不再显示最新字幕。这违反现状 §8.5 和 FR-009 中“小窗始终跟随最新字幕”。这个问题在 `e81d73d` 之前就存在。
- **修复（最简单做法）**：只改 `src/web/styles.css`，给 `.caption-scroll` 和 `body.pip .pip-scroll` 加上尺寸包含 `contain: size`，让字幕内容不再参与撑高容器；容器高度回到由布局决定（宽窗口不变；窄窗口恢复到 `e81d73d` 之前的高度：填满视口剩余高度，且至少 55vh），超出部分在容器内滚动。实验测得：修复后各尺寸下字幕区高度与 `e81d73d` 之前完全一致，宽窗口与现在完全一致（§1）。不改 TypeScript、HTML、服务端、接口、依赖与部署。
- **防复发（AC6）**：先写新的端到端用例文件 `tests/e2e/captionFlow.spec.ts`（FIN-1～FIN-4：麦克风 / 系统声音 × 窄 / 宽窗口，使用 `meeting` 素材），在未修复的代码上运行，确认窄窗口的 FIN-1、FIN-2 失败并记录失败输出；修复后 4 条全部通过。用例同时判定 AC1～AC5、AC7。
- **IQA-119（AC8）**：删除 `tests/e2e/ui.spec.ts` 中 IQA-119 在远程模式下的 `test.skip`，用例其余内容不变。
- **端到端命令（按退回意见）**：新增一个运行脚本 `scripts/e2e-run.sh`（在自己的临时副本中安装依赖、使用自己的临时目录与虚拟屏幕编号，再运行 Playwright），`docs/deployment.json` 声明 3 条 `fullEndToEndCommands`，按文件覆盖 `tests/e2e` 下全部用例，每条约 15～20 分钟；`functionalTests` 只运行 FIN-1～FIN-4 与 IQA-119，约 10 分钟。另加一个单元测试，保证每个端到端用例文件恰好出现在一条全量命令中。不改任何既有用例的断言，不新增跳过（§9.4）。
- **规模**：一次交付即可完成，不拆分（§10）。

## 1. 根因与证据

### 1.1 现象与已有记录

| 记录 | 内容 | 出处 |
| --- | --- | --- |
| IQA-119 失败点 | 视口改为 900×600 后，90 秒内 `#caption-scroll` 的 `scrollHeight - clientHeight` 一直为 0 | `010-v1/reports/implementation.md` §“既有用例”第 4 条；`tests/e2e/ui.spec.ts` 第 252～256 行 |
| 失败范围 | 远程模式重跑 2 次都失败，`cb184c1`（术语表之前）本地模式同样失败；服务日志无错误 | 同上 |
| 同素材的其他用例 | `streaming.spec.ts` IQA-002/004/005 使用同一 `meeting` 素材和麦克风，在默认 1280×720（宽布局）下得到 6 条定稿，按顺序、不重不漏；`ui.spec.ts` IQA-121 用 `meeting` 素材在 1280×720 下等到 2 条定稿后才改视口 | `tests/e2e/streaming.spec.ts`、`tests/e2e/ui.spec.ts`；`010-v1` 远程全量 66 通过 / 4 失败，IQA-002 不在失败之列 |
| IQA-119 前段 | 1920×1080 下“同时有定稿和临时字幕”、切换 4 档字号后时间线继续增长（`timelineLength > before`）都通过，说明页面字幕在持续变化 | `tests/e2e/ui.spec.ts` |

结论：识别与翻译管线在这段素材上能逐句定稿，问题出在窄窗口下字幕区的布局与滚动。

### 1.2 一次性实验（仓库外临时目录，已删除）

做法：把 `src/web/index.html` 和 `styles.css` 复制到临时目录，用 Pod 中的 Playwright Chromium 以 `file://` 打开。去掉脚本后，往 `#captions` 中放 6 条特大字号字幕，测量 `.caption-scroll` 的可滚动余量（`scrollHeight - clientHeight`）、字幕区高度和整页溢出。对比三份样式：当前样式、`09daf6b`（导出之前）的样式，以及当前样式加 `contain: size`。

| 视口 | 当前样式：滚动余量 / 字幕区高 / 整页溢出 | `09daf6b` 样式 | 当前 + `contain: size` |
| --- | --- | --- | --- |
| 1920×1080 | 0 / 995 / 0（内容不足一屏） | 0 / 995 / 0 | 0 / 995 / 0 |
| 1280×720 | 387 / 635 / 0 | 341 / 635 / 0 | 387 / 635 / 0 |
| **900×600** | **0 / 1324 / 883** | 839 / 441 / 0 | 883 / 441 / 0 |
| **480×800** | **0 / 2364 / 1679** | 1609 / 685 / 0 | 1679 / 685 / 0 |

字幕小窗：按 `pip.ts` 的结构（`body.pip` > `.pip-bar` + `.pip-scroll` > `#pip-captions`）在 560×260 中放 6 条字幕。当前样式与 `09daf6b` 样式下，`.pip-scroll` 的滚动余量都为 0，整页溢出 440；只给 `.caption-scroll` 加 `contain: size` 时仍是这样；再给 `body.pip .pip-scroll` 加 `contain: size` 后，滚动余量为 440，整页溢出为 0。

说明：加 `contain: size` 后，各视口的字幕区高度与 `09daf6b` 相同；滚动余量比 `09daf6b` 略多（如 1280×720 多 46 px），这是工具条（`e81d73d` 引入）占用了字幕区内的高度，属于已上线的现状。

## 2. 技术决定

| 编号 | 决定 | 理由 | 指回 |
| --- | --- | --- | --- |
| TD-1101 | `.caption-scroll` 增加 `contain: size`（写在现有规则中，附注释说明原因）；不改 `.caption-panel` 网格、窄窗口媒体查询与 HTML 结构 | 根因是滚动区的内容参与了自动高度网格的行高计算。尺寸包含让滚动区的固有尺寸为 0，高度只由网格行决定。这样宽窗口不变；窄窗口恢复到导出之前的高度（填满视口剩余高度且至少 55vh），超出部分在滚动区内滚动。只加一条声明，工具条（TD-912）和“回到最新字幕 ↓”的位置都不变。`contain` 在目标浏览器 Chrome / Edge 120（`scripts/build.mjs`）以及 Firefox、Safari 中都受支持 | FR-006～FR-008、AC3、AC4；现状 §8.3、§8.4 |
| TD-1102 | `body.pip .pip-scroll` 同样增加 `contain: size` | 小窗宽 560 px，窄窗口媒体查询在小窗文档中生效，`body` 高度变为 `auto`，`.pip-scroll` 从不滚动，小窗不再显示最新字幕。现状 §8.5 写明“小窗始终跟随最新字幕”，FR-009 要求修复后它继续成立，AC7 要求小窗“显示”的定稿字幕与主页面一致，所以一起修复。修复后的行为与现状 §8.5 一致，不属于新增行为 | FR-009、AC7；现状 §8.5 |
| TD-1103 | 不改 `captionPipeline.ts`、`captionView.ts`、`recognition.ts` 等脚本 | 证据（§1）表明定稿与跟随逻辑本身正确，只是在窄布局下滚动容器从不溢出，逻辑没有作用的对象。不为了“保险”改动管线：意图明确要求不改断句、翻译与失败规则。如果复现用例在旧代码上显示 DOM 中的第 2 句确实停在临时状态，按 §9.1 H1 的后备做法处理 | 意图“不做的事”；宪章“最简单架构” |
| TD-1104 | 复现用例新建为 `tests/e2e/captionFlow.spec.ts`（FIN-1～FIN-4），不改造 IQA-119 | AC6 要求的判定内容（每句定稿、30 秒时限、跟随到最新字幕、往回翻看、小窗与导出一致）比 IQA-119（样式与字号）多得多。放进同一个用例会让两种判定互相牵连，失败时也难以定位。IQA-119 按 AC8 和规格假设 S4 只去掉跳过标记 | AC6、AC8；FR-011、FR-012 |
| TD-1105 | 复现用例判断“最新一条完整可见”时，以**滚动区可见矩形与视口的交集**为准，不只看滚动区矩形 | 旧代码在窄窗口中，滚动区本身比视口高，最新一条始终位于滚动区矩形内，却在视口之外。IQA-119 的 `probeCaptionStyle().latestVisible` 只比较滚动区，因此测不出这个缺陷。新用例必须按用户实际能看到的范围判断 | AC3、LF-003 |
| TD-1106 | 麦克风用例让假麦克风只播放一遍素材（Chromium `--use-file-for-fake-audio-capture=<文件>%noloop`，经现有的 `extraBrowserArgs` 选项传入），以便判定“录音播放结束 30 秒后没有临时字幕” | 现有假麦克风会循环播放 WAV，播放结束后马上又从第 1 句开始，无法检查“结束后 30 秒”的状态。这一做法是否有效属于待验证假设 H3（§9.1），已写明后备做法 | AC2、FR-003 |
| TD-1107 | `fullEndToEndCommands` 按**文件**分成 3 条：E2E-1 `stall.spec.ts`；E2E-2 麦克风 / 系统声音主流程与小窗（`captionFlow`、`system`、`chinese-only`、`pip`、`stop`、`microphone`、`isolation`）；E2E-3 术语表与界面（三个 `glossary.*`、`captionSpacing`、`exportCaptions`、`non-chinese`、`ui`、`captions`、`streaming`、`topbar`）。全量命令包含本次新增的 `captionFlow.spec.ts` 与 IQA-119 | 退回意见要求每条明显短于 45 分钟。现有数据：`010-v1` 远程全量 36.7 分钟，其中 `stall.spec.ts` 约 18 分钟（README 第 88 行），其余约 19 分钟；本次新增 FIN 约 7 分钟、IQA-119 约 2 分钟。单个文件不拆开（用 `-g` 拆分会随标题变化漏跑用例），`stall.spec.ts` 单独一条；其余按估计时长平均分到两条。只分 3 条、不分更多，是因为各命令共用 `chat-model` 的配额（H6）：并行的页面越多，越容易被限流。按文件分组还使三个术语表文件留在同一条命令中依次运行：它们改的是同一份共享术语表（`glossaryHelpers.ts` 的保留原文先清后建），不能彼此并行。全量命令包含新用例，因为 `docs/deployment.json` 是项目级声明，本交付之后它仍应是“项目全量”；本次测试环境中 FIN 与 IQA-119 因此会在 `functionalTests` 和 E2E-2/E2E-3 中各跑一遍，多用约 9 分钟并行时间，不影响结论 | 退回意见；宪章“测试与质量” |
| TD-1108 | 新增 `scripts/e2e-run.sh <虚拟屏幕起始编号> <Playwright 参数…>`，全部端到端命令（3 条全量与 `functionalTests`）都经它运行：① 把当前检出（不含 `node_modules`、`dist`、`test-results`、`playwright-report`）复制到自己的临时目录，在副本中 `npm ci`；② `TMPDIR` 设为副本内的 `.tmp`；③ `xvfb-run -a -n <编号>` 从各自的编号开始找空闲屏幕；④ 只在设置了 `AIDH_SERVICE_WEB_URL` 时运行（远程模式），否则以非零退出并提示；⑤ 结束时把副本的 `test-results` 复制回 `test-results/e2e-run-<编号>/`，删除副本，以 Playwright 的退出码退出 | 平台让多条命令同时在同一个执行环境中运行，且没有说明各命令是否各有检出。共用时有三处会互相干扰：(a) 冒烟命令和本项目命令都执行 `npm ci`，`npm ci` 会先删掉 `node_modules`，另一条命令正在用它时会直接失败；(b) `globalSetup.ts` 把素材复制到 `os.tmpdir()/rtmt-e2e-audio/*.wav`（`copyFile` 先截断再写），另一条命令的 Chromium 此时正以该文件作假麦克风；(c) `npm run test:functional` 的 `xvfb-run -a` 同时启动时可能抢到同一个屏幕编号。各自复制、各自 `TMPDIR` 消除 (a)(b)，起始编号错开（111、121、131、151；冒烟仍用默认的 99）消除 (c)；已在本机验证 4 个 `xvfb-run -a -n` 同时启动分别得到 :111、:121、:131、:151。只在远程模式运行，是因为本地模式每条命令都会在 18180 端口起服务，并行时端口冲突。代价：每条命令各装一次依赖（约 1 分钟）、各合成一次素材（TTS，S0 配额充足，`tts.ts` 对 429 已有重试）。不改 `package.json`、Playwright 配置与 `globalSetup.ts` | 退回意见“互不依赖、可并行” |
| TD-1109 | 新增单元测试 `tests/unit/e2eCommands.test.ts`：读取 `docs/deployment.json`，断言 ① `tests/e2e/*.spec.ts` 中的每个文件恰好出现在一条 `fullEndToEndCommands` 中，没有写错的文件名；② 每条都以 `bash scripts/e2e-run.sh <编号>` 开头，编号互不相同；③ 全量命令中没有 `-g` / `--grep` / `--grep-invert` / `--last-failed` 等筛选参数 | 拆成多条后，以后新增的用例文件如果忘了写进某条命令，全量就会悄悄漏掉它；这个检查在 `developerTests` 中运行，代价几毫秒。③ 保证“全量”不被筛选 | 退回意见“全量端到端命令已包含其余用例” |

## 3. 接口契约与数据模型

- **对外接口与服务之间的接口：不变**。`/healthz`、`/api/speech-token`、`/api/translations`（NDJSON）、`/api/glossary*` 的路径、请求与响应字段、错误码全部沿用现状 §6，本次不读写、不新增任何接口。
- **数据模型：不变**。服务端（术语表文档）、浏览器内存（`CaptionSegment`、`TranscriptEntry`）、`localStorage` 三个键与导出文件格式全部沿用现状 §7、§8.7。
- **页面结构契约（测试依赖，本次不变，写明以便核验）**：
  - 字幕列表 `ol#captions` > `li.caption[data-segment-id][data-status]`，`data-status` 取值为 `interim` / `finalizing` / `final` / `interrupted`；提示条目另有 `data-kind="notice"`（现状 §7.1）。
  - 主页面滚动区为 `#caption-scroll`（`.caption-scroll`），修复后它是字幕区内唯一的纵向滚动容器，宽窗口和窄窗口都一样。
  - 小窗：`documentPictureInPicture.window.document` 中，`.pip-scroll` > `ol#pip-captions`，修复后 `.pip-scroll` 是小窗内唯一的纵向滚动容器。
- **样式改动（字段级）**：

| 选择器 | 新增声明 | 其余声明 |
| --- | --- | --- |
| `.caption-scroll` | `contain: size;` | 不变（`position: relative; min-height: 0; overflow-x: hidden; overflow-y: auto; padding …; overscroll-behavior: contain`） |
| `body.pip .pip-scroll` | `contain: size;` | 不变 |

## 4. 改动的文件与顺序

按测试先行（`tdd` 技能）进行。每一步完成后在本地 `git commit`，提交说明中写明对应的验收标准。

### 步骤 1：复现用例（AC6，先于修复；同时承载 AC1～AC5、AC7）

| 文件 | 改动 |
| --- | --- |
| `tests/e2e/captionFlow.spec.ts`（新增） | FIN-1～FIN-4，内容见 §7.3；文件内自带三个小辅助：跟随记录初始化脚本 `FOLLOW_LOG`、小窗打开与读取、导出下载与读取。不从其他 `*.spec.ts` 导入，因为 spec 文件互相导入会重复注册用例。共用的部分只从 `fixtures.ts`、`ui.ts`、`../support/*` 导入 |

完成后：
1. 先在**未修复**的代码上运行：`npm run build && xvfb-run -a --server-args="-screen 0 1920x1080x24" npx playwright test tests/e2e/captionFlow.spec.ts`。
2. 预期 FIN-1、FIN-2（窄窗口）失败，失败点在“最新一条完整可见”或“滚动区可滚动”的判定。FIN-3、FIN-4（宽窗口）预期通过，它们只用于防止宽窗口回退，不是复现用例。
3. 把失败输出摘要和附件 `caption-timeline.json` 中 6 句的 DOM 状态写进实现报告“进度”。
4. 如果 FIN-1 / FIN-2 在旧代码上通过，或者时间线显示 DOM 中第 2 句及以后确实停在 `interim` / `finalizing`，按 §9.1 H1 处理，不进入步骤 2。
5. 提交（只含用例）。

### 步骤 2：修复（AC1～AC5、AC7）

| 文件 | 改动 |
| --- | --- |
| `src/web/styles.css` | `.caption-scroll` 规则中加 `contain: size;`，并把规则上方注释改为说明原因（TD-1101：尺寸包含使字幕内容不撑高字幕区，窄窗口下同样只在此元素内滚动）；`body.pip .pip-scroll` 规则中加 `contain: size;`，附注释（TD-1102：小窗宽度落入窄窗口媒体查询，同样需要只在此元素内滚动）。其他规则不动 |

完成后运行 `npm run lint`、`npm run typecheck`、`npm test`，再运行 FIN-1～FIN-4，4 条全部通过。然后提交。

### 步骤 3：IQA-119 照常运行（AC8）

| 文件 | 改动 |
| --- | --- |
| `tests/e2e/ui.spec.ts` | 删除 IQA-119 开头的 `test.skip(server.remote, 'known failure, …')` 整段。删除后 `server` 不再使用，从该用例的参数解构中去掉，以免触发 lint 的未用变量规则。用例的其他步骤、断言和超时一律不改（规格假设 S4） |

完成后在本地模式运行 IQA-119；再用本机服务模拟远程模式运行一次：`PORT=8099 npm start` 后执行 `AIDH_SERVICE_WEB_URL=http://localhost:8099 npm run test:functional -- tests/e2e/ui.spec.ts -g "IQA-119"`，确认没有被跳过并且通过。然后提交。

### 步骤 4：受影响的既有端到端用例回归

修复改变了窄窗口下字幕区的高度（恢复到导出之前的样子），需要重跑在窄窗口中测量字幕区的既有用例。这些用例的断言一律不改；如果失败，改代码，不改测试（规则 2）：

- `tests/e2e/ui.spec.ts`：IQA-118～121 全部（IQA-121 在 900 以下的尺寸检查无横向滚动、控件不与字幕区重叠、字幕区面积大于顶栏）。
- `tests/e2e/captionSpacing.spec.ts`：480×800 的行距实测（按 `getClientRects` 测量字幕，字幕在滚动区内被滚出可见范围时仍能测到）。
- `tests/e2e/topbar.spec.ts`：480 宽的顶栏与“字幕显示”面板。
- `tests/e2e/pip.spec.ts`：IQA-122 两条（小窗内容逐次一致；本次小窗只改了滚动容器）。
- `tests/e2e/exportCaptions.spec.ts`：EXP-1～EXP-5（导出不受影响，作为 AC7 的既有保障）。

> 实现说明（非实质偏离）：本步骤的既有用例回归没有在实现会话中运行（平台规定编码会话只运行新写或改动的端到端用例），由测试环境中的全量命令 E2E-2、E2E-3 执行，见实现报告。

### 步骤 5：拆分全量端到端命令（按退回意见；TD-1107～TD-1109）

先写检查，再写脚本与声明（测试先行）：

| 文件 | 改动 |
| --- | --- |
| `tests/unit/e2eCommands.test.ts`（新增） | TD-1109 的三项断言。先在没有 `fullEndToEndCommands` 的 `docs/deployment.json` 上运行，确认失败（报告缺少的文件），再继续 |
| `scripts/e2e-run.sh`（新增，可执行） | TD-1108。`#!/usr/bin/env bash`、`set -euo pipefail`；参数不足或第一个参数不是数字时打印用法并以 2 退出；未设置 `AIDH_SERVICE_WEB_URL` 时打印“e2e-run.sh 只对已部署的环境运行：请设置 AIDH_SERVICE_WEB_URL”并以 2 退出；Playwright 的退出码先记下（`set +e` 包住那一行），复制 `test-results` 与删除副本之后再以它退出。不输出任何环境变量取值 |
| `docs/deployment.json` | 增加顶层 `fullEndToEndCommands`，取值见 §5.2；其余字段不变 |
| `.ai-delivery/features/011-v1/runtime/deployment.json` | `functionalTests` 改为 §5.3 的命令（本计划已写出） |
| `README.md` | 端到端说明中增加一段：测试环境中的全量端到端分 3 条并行命令（列出 E2E-1～E2E-3 覆盖的文件与大致用时），都经 `scripts/e2e-run.sh` 运行；新增端到端用例文件时要写进其中一条，`tests/unit/e2eCommands.test.ts` 会检查 |

验证（实现会话中用 dev 实例，方法与 `010-v1` 远程全量试跑相同）：本机 `npm run build`，`PORT=8099 LOG_LEVEL=info npm start > <仓库外>/server.log`，然后**同时**启动 E2E-1、E2E-2、E2E-3 与 `functionalTests` 四条命令（都带 `AIDH_SERVICE_WEB_URL=http://localhost:8099`），分别记录：每条的用时与通过 / 失败 / 跳过数；服务日志中 `"event":"upstream_error"` 且 `errorCode` 为 `upstream_throttled` 的条数（验证 H6）；所有用例都被运行到（四条命令的用例总数 = 全部用例数 + FIN 4 条 + IQA-119 1 条）。结果写进实现报告。若某条用时超过 25 分钟，按 §9.1 H7 调整分组；若出现限流或因并行引起的失败，按 H6 处理。

> 实现说明（非实质偏离）：3 条全量命令的并行试跑含既有用例，没有在实现会话中运行；会话中以 `functionalTests` 与 FIN-1 冒烟命令两条并行验证了 `e2e-run.sh` 的隔离，H6、H7 由测试环境的实际结果验证，见实现报告。

### 步骤 6：收尾

| 文件 | 改动 |
| --- | --- |
| `README.md` | 端到端说明段落中增加一行：`tests/e2e/captionFlow.spec.ts`（FIN-1～FIN-4）的内容与单独运行命令（约 7 分钟）；在 IQA-119 的说明中删去“远程模式跳过”的说法（如有）。第 63 行 `test:functional` 的说明与配置不一致（现状 §4 已记录），不在本次范围内，不改 |
| `.ai-delivery/features/011-v1/reports/implementation.md` | 按仓库布局写进度、实现中自定的事项、冒烟用例更新（建议见 §6.6） |

最后的全量回归以步骤 5 的并行试跑为准（它覆盖全部用例）；不再另跑串行的 `npm run test:e2e`（约 45 分钟）。

不改的文件：`src/web/*.ts`、`src/web/index.html`、`src/server/**`、`src/shared/**`、`docs/dependencies.json`、`docs/deployment.json` 中 `fullEndToEndCommands` 以外的字段、`infra/**`、`Dockerfile`、`playwright*.config.ts`、`package.json`、`tests/e2e/fixtures.ts`、`tests/e2e/globalSetup.ts`，以及除 IQA-119 跳过之外的任何既有端到端用例。

## 5. 依赖与部署声明

### 5.1 依赖（`docs/dependencies.json`）：不变

本次不新增、不修改任何外部依赖，沿用现状 §5.1 的 `speech`、`chat-model`、`glossary-store` 三项，以及它们的推荐形态、IaC、探测脚本（`infra/probes/speech.sh`、`infra/probes/chat-model.sh`、`infra/probes/glossary-store.sh`）与共享说明。新用例只使用其中两项：`speech`（浏览器识别，以及测试中合成 `meeting` 素材的 TTS）和 `chat-model`（翻译），都是真实实例，dev 与 test 均为 `realInstance: true`。应用机密 `secrets` 仍为空。

### 5.2 部署声明（`docs/deployment.json`）：只增加 `fullEndToEndCommands`

- 仍是一个服务 `web`：构建上下文 `.`、`Dockerfile`、端口 8080、`/healthz`、对外暴露。`description` 中没有需要更正的内容，因为修复后的行为就是描述中已有的行为。
- `operations.errorLogRules` 不变。本次不改服务端，没有新的日志写法；浏览器端只有 `console.debug`，不进入服务日志。
- `testIdentities`：不需要。应用没有登录与测试账号；新用例不造任何服务端数据（只播放素材，不读写术语表）。
- `fullEndToEndCommands`（新增，本计划已写入 `docs/deployment.json`；TD-1107、TD-1108）：3 条，平台同时执行，各自计时：

| 编号 | 命令 | 覆盖的文件（用例数） | 大致用时 |
| --- | --- | --- | --- |
| E2E-1 | `bash scripts/e2e-run.sh 111 tests/e2e/stall.spec.ts` | `stall`（8） | 约 20 分钟（README 记录整个文件约 18 分钟，加安装与合成素材约 2 分钟） |
| E2E-2 | `bash scripts/e2e-run.sh 121 tests/e2e/captionFlow.spec.ts tests/e2e/system.spec.ts tests/e2e/chinese-only.spec.ts tests/e2e/pip.spec.ts tests/e2e/stop.spec.ts tests/e2e/microphone.spec.ts tests/e2e/isolation.spec.ts` | `captionFlow`（4，新增）、`system`（9，其中 IQA-104/105/114/116 远程跳过）、`chinese-only`（6）、`pip`（2）、`stop`、`microphone`、`isolation`（各 1） | 约 16 分钟（估计：FIN 7、`system` 4、`chinese-only` 2、`pip` 1、其余 1，安装与素材 2） |
| E2E-3 | `bash scripts/e2e-run.sh 131 tests/e2e/glossary.panel.spec.ts tests/e2e/glossary.sync.spec.ts tests/e2e/glossary.translate.spec.ts tests/e2e/captionSpacing.spec.ts tests/e2e/exportCaptions.spec.ts tests/e2e/non-chinese.spec.ts tests/e2e/ui.spec.ts tests/e2e/captions.spec.ts tests/e2e/streaming.spec.ts tests/e2e/topbar.spec.ts` | 三个 `glossary.*`（16，其中 GL-12 远程跳过）、`captionSpacing`（8）、`exportCaptions`（5）、`non-chinese`（6）、`ui`（4，含 IQA-119）、`captions`（2，其中 IQA-009 远程跳过）、`streaming`（1）、`topbar`（3） | 约 16 分钟（估计：术语表 3、`non-chinese` 3、`ui` 3、`captionSpacing` 2、`exportCaptions` 2、其余 1，安装与素材 2） |

  依据：`010-v1` 远程全量串行 36.7 分钟（71 个用例），`stall.spec.ts` 约 18 分钟，其余约 19 分钟按用例内容估计分摊；FIN-1～FIN-4 约 7 分钟、IQA-119 约 2 分钟。除 `stall` 外的分摊是估计，即使偏差一倍，每条仍在 32 分钟以内；实现会话按步骤 5 实测并写进实现报告（H7）。三条覆盖 `tests/e2e` 下全部 18 个 `*.spec.ts` 文件，每个文件恰好一次（由 `tests/unit/e2eCommands.test.ts` 检查）。命令不带 `-g` 等筛选，平台注入的 `AIDH_SERVICE_WEB_URL` 使用例对着测试环境运行。

### 5.3 开发者命令（`.ai-delivery/features/011-v1/runtime/deployment.json`，已由本计划写出）

| 类别 | 命令 | 全量一次的大致用时 |
| --- | --- | --- |
| setup | `npm ci` | 约 1 分钟 |
| `staticAnalysis` | `npm run lint`、`npm run typecheck` | 约 40 秒 |
| `build` | `npm run build` | 约 10 秒 |
| `developerTests` | `npm test`（单元测试，本次没有新增：缺陷在样式布局，Node 环境的单元测试无法测量布局，证明放在端到端层） | 约 40 秒 |
| `integrationTests` | `npm run test:integration`（不变） | 约 7 分钟 |
| `functionalTests` | `bash scripts/e2e-run.sh 151 tests/e2e/captionFlow.spec.ts tests/e2e/ui.spec.ts -g "FIN-|IQA-119"` | 约 10 分钟：FIN-1～FIN-4 约 7 分钟、IQA-119 约 2 分钟、安装与合成素材约 1 分钟 |

`functionalTests` 按退回意见只运行本次新增的 `captionFlow.spec.ts`（FIN-1～FIN-4，标题都以“FIN-”开头）与 IQA-119（`ui.spec.ts` 中按标题选出）；其余既有用例由 §5.2 的全量命令运行。经 `scripts/e2e-run.sh` 运行的理由见 TD-1108（它与全量命令、冒烟同时执行）。

## 6. 可测性约定

现状 §11 的约定全部沿用：Playwright + headed Chromium + Xvfb，`workers: 1`；假麦克风播放 TTS 合成的 WAV；系统声音用播放器标签页加共享自动选择；`INSTRUMENTATION` 记录字幕时间线和小窗采样；远程模式取 `AIDH_SERVICE_WEB_URL`。以下只写本次用到或新增的部分。

### 6.1 接口契约的位置

对外接口没有变化，契约仍以 `src/shared/contracts.ts` 和现状 §6 为准。测试依赖的页面结构契约见本计划 §3。

### 6.2 关键控件的无障碍角色与可见名称（均为现有控件，本次不改）

| 控件 | 角色 | 可见名称 / 定位 |
| --- | --- | --- |
| 开始 / 停止 | `button` | “开始” / “停止” |
| 当前状态 | `status` | “未开始”“正在启动…”“正在听”“已停止”“出错” |
| 输入方式 | `radio` | “麦克风” / “系统声音” |
| 字幕显示 | `button` | “字幕显示”（`aria-expanded`），面板内 `radio` “特大” 等 |
| 弹出字幕小窗 | `button` | “弹出字幕小窗” |
| 导出字幕 | `button` | “导出字幕” |
| 回到最新字幕 | `button` | “回到最新字幕 ↓”（不在底部时显示，`hidden` 时不在无障碍树中） |
| 字幕区 | `region` | “中文字幕”（`section#caption-panel`），列表 `ol#captions`（`aria-live="polite"`） |

`contain: size` 只影响布局尺寸，不影响无障碍树与 `aria-live` 播报。

### 6.3 造数与清理

- 不造服务端数据：新用例不读写术语表，不调用任何写接口。`meeting` 素材的 6 句都不含术语表用例保留的原文（`Apollo`、`Helix`、`Kubernetes`、`Zephyr`、`GLTEST-`）。
- 素材：`meeting` 组（`tests/fixtures/sentences.en.json`）由 `tests/support/tts.ts` 用注入的 `speech` 实例合成，并缓存在系统临时目录。远程模式下由 `globalSetup` 一并准备（现有行为，`ALL_SETS` 已含 `meeting`），不另录素材（FR-013）。
- 所需状态都不罕见，也不需要长时间等待，因此不需要只在测试环境开放的造数入口。
- 没有要清理的数据。

### 6.4 测试身份

无。应用不需要登录，也没有造数令牌；部署声明不写 `testIdentities`（§5.2）。

### 6.5 公开观察点

本次没有产品有意改变的状态，不新增观察点。测试从以下现有位置读取：

| 观察内容 | 从哪里读 | 取值 |
| --- | --- | --- |
| 字幕状态 | `li.caption` 的 `data-status`、`data-kind` | `interim`、`finalizing`（都显示为临时样式）、`final`、`interrupted`；`notice` |
| 运行状态 | `body[data-state]`，以及角色为 `status` 的文字 | `idle`、`starting`、`running`、`stopped`、`error` |
| 是否跟随 | `#caption-scroll` 的 `scrollTop`、`scrollHeight`、`clientHeight`，以及最新一条 `li` 的矩形与“滚动区矩形 ∩ 视口”的关系（TD-1105） | 数值 |
| “回到最新字幕 ↓” | `#jump-latest` 的 `hidden` | 显示 / 隐藏 |
| 小窗 | `documentPictureInPicture.window.document` 中的 `.pip-scroll` 与 `#pip-captions` | 同主页面 |

### 6.6 端到端用例怎么运行

- 对着测试环境：平台同时运行 `functionalTests`（§5.3，FIN-1～FIN-4 与不再跳过的 IQA-119）和 3 条 `fullEndToEndCommands`（§5.2，`tests/e2e` 下全部用例）。
- 在本机模拟测试环境（远程模式，可并行）：`npm run build && PORT=8099 npm start` 后，`AIDH_SERVICE_WEB_URL=http://localhost:8099 bash scripts/e2e-run.sh <编号> <文件…> [-g …]`，命令同 §5.2、§5.3。
- 本地：
  - 全量：`npm run test:e2e`。
  - 只跑本次用例：`npm run build && xvfb-run -a --server-args="-screen 0 1920x1080x24" npx playwright test tests/e2e/captionFlow.spec.ts`，约 7 分钟。
  - 只跑 IQA-119：同上，换成 `tests/e2e/ui.spec.ts -g "IQA-119"`，约 2 分钟。
- 冒烟建议（由平台在第 12 步登记，本计划不改 `.ai-delivery/smoke/`）：登记 FIN-1。命令为 `bash scripts/e2e-run.sh 161 tests/e2e/captionFlow.spec.ts -g "FIN-1"`（经脚本运行，理由同 TD-1108），约 3.5 分钟，用于防止窄窗口下字幕区再次不跟随。实现报告的“冒烟用例更新”写这一条。

## 7. 怎么证明做对

### 7.1 单元测试（`npm test`）

不新增单元测试。缺陷在 CSS 布局，Vitest 运行在 Node 环境，没有布局引擎，写不出有意义的单元测试；管线与视图的逻辑本次不改，现有单元测试（`captionPipeline`、`captionTranscript`、`mirroredCaptionView`、`uiState` 等）照常运行，证明行为没有变化。

### 7.2 集成测试（`npm run test:integration`）

不变，照常运行。本次没有改动服务端或外部集成。

### 7.3 端到端用例 `tests/e2e/captionFlow.spec.ts`（新增，真实 `speech` 与 `chat-model` 服务）

四条用例共用同一流程，参数如下：

| 编号 | 输入方式 | 视口 | 小窗 | 作用 |
| --- | --- | --- | --- | --- |
| FIN-1 | 麦克风（`meeting`，只播放一遍，TD-1106） | 900×600（窄布局，与 IQA-119 相同） | 打开 | **复现用例**：修复前失败，修复后通过 |
| FIN-2 | 系统声音（`startSystemAudio(harness, 'meeting')`，播放器标签页不循环） | 900×600 | 打开 | **复现用例**：修复前失败，修复后通过 |
| FIN-3 | 麦克风 | 1280×600（宽布局） | 不开 | 宽布局防回退 |
| FIN-4 | 系统声音 | 1280×600 | 不开 | 宽布局防回退 |

用例标题写成中文，并带编号前缀，例如“FIN-1 麦克风·窄窗口：会议 6 句逐句定稿，字幕区跟随到最新、可往回翻看，小窗与导出一致”。每条用例超时 240 秒。

**准备**

1. 设置视口，打开页面。
2. 经“字幕显示”选“特大”。这与 IQA-119 相同，目的是让 6 句字幕在两种视口下都超出字幕区，从而能检查跟随和往回翻看。
3. 用初始化脚本 `FOLLOW_LOG` 记录跟随情况：
   - 每当 `#captions` 发生变化，记录一项 `{ at, lastId, lastStatus, latestVisible, overflow, scrollTop, jumpVisible }`。
   - `latestVisible` 判定“最后一条有文字的 `li` 完整位于滚动区矩形与视口的交集内”，允许 1 px 误差（TD-1105）。
   - 小窗打开后，同样记录小窗内 `#pip-captions` 的变化：`{ at, latestVisible }`。
4. 开始运行，并按输入方式取素材的零时刻 `t0`：
   - 麦克风：`captureStartedAt`；
   - 系统声音：`startSystemAudio` 的返回值。
5. 素材时间轴取自 `ensureSpeechAudio('meeting')` 的 `timings` 与 `durationMs`。
6. FIN-1、FIN-2 在进入“正在听”后点“弹出字幕小窗”。

**阶段 A：停在底部时跟随（AC3、FR-006）**

1. 等到满足以下全部条件：
   - 至少 2 条定稿；
   - 滚动区可滚动余量 ≥ 100 px；
   - 第 6 句尚未定稿。
2. 这是用例的前置条件。不满足时，以明确的消息失败。在修复前的窄窗口中，用例就会在这里失败：可滚动余量始终为 0，或 `latestVisible` 为 false。
3. 断言：到此刻为止，`FOLLOW_LOG` 中每一项的 `latestVisible` 都为 true。

**阶段 B：往上翻不被拉回（AC4、FR-008）**

1. 鼠标移到字幕区，用滚轮向上滚到顶部（`page.mouse.wheel`，模拟真实用户操作）。
2. 等待至少一次新的字幕变化。
3. 断言：
   - `scrollTop` 与滚动后相比变化不超过 1 px；
   - “回到最新字幕 ↓”可见。
4. 点击“回到最新字幕 ↓”，然后断言：
   - 按钮隐藏；
   - 最新一条完整可见；
   - 此后 `FOLLOW_LOG` 中的每一项又全部为 `latestVisible` true（恢复跟随）。

**阶段 C：播放结束后判定（AC1、AC2、FR-001～FR-004）**

1. 等到 `t0 + durationMs + 30 s`。
2. 断言：
   - 页面上有文字的字幕条目恰好 6 条（由时间线 `captionEntries` 得出）。
   - 每条最后的状态为 `final`、没有 `data-kind`，并且是中文。
   - 第 i 条与 `annotationsOf('meeting')[i].anchor` 一一对应：顺序一致，不缺不重。
   - 第 i 条首次变为 `final` 的时刻 ≤ `t0 + timings[i].endMs + 30 000`（AC2；第 2 句及以后同样受此约束）。
   - 此刻页面上没有 `data-status` 为 `interim` 或 `finalizing` 的条目（FR-003、LF-002）。
3. 截图 `end.png`。

**阶段 D：结束后往回翻看（AC4、FR-007）**

1. 从底部开始，用滚轮每次向上滚 200 px，直到 `scrollTop` 为 0。
2. 每一步记下在“滚动区 ∩ 视口”中可见的条目 id。断言：
   - 6 条定稿全部被看到过；
   - 到顶时第 1 条完整可见。
3. 点“停止”，状态变为“已停止”后再做一遍，覆盖 FR-007 中的“已停止”状态。

**阶段 E：小窗与导出一致（AC7、FR-009、FR-010）**

1. FIN-1、FIN-2 的小窗：
   - `#pip-captions` 中 `final` 且没有 `data-kind` 的条目，文字和顺序都与主页面相同，共 6 条；
   - 小窗的跟随记录全部为 `latestVisible` true，满足“始终跟随”（TD-1102）。
2. 四条用例都做导出检查：点“导出字幕”，读取下载的文件，去掉日期行和每行的时刻后，文字依次等于主页面的 6 条中文定稿。

**页面检查（LF-006）**

页面正文中不出现原型专用的文字：“原型控制”“素材第”。

**附件**

`caption-timeline.json`（时间线，只含状态和中文字幕）、`follow-log.json`、阶段截图。修复前后的对比和 H1 的判定都以这些附件为依据。

### 7.4 端到端用例 IQA-119（`tests/e2e/ui.spec.ts`，去掉远程跳过）

修复后应在本地模式和远程模式下都通过。在 900×600 下，`#caption-scroll` 的可滚动余量会超过 150 px；往上翻后不被拉回；“回到最新”可见，点击后最新一条可见。

### 7.5 验收标准覆盖

| 验收标准 | 证明 | 层 |
| --- | --- | --- |
| AC1 | FIN-1～FIN-4 阶段 C：6 条中文定稿，顺序与锚点一致；另有既有 `streaming.spec.ts` IQA-002/004/005 | 端到端（真实服务） |
| AC2 | FIN-1～FIN-4 阶段 C：每句在说完后 30 秒内定稿；结束 30 秒后没有临时条目。未能翻译提示的路径沿用既有 `non-chinese.spec.ts`（本次不改管线） | 端到端 |
| AC3 | FIN-1～FIN-4 阶段 A、B：每次字幕变化后，最新一条在“滚动区 ∩ 视口”中完整可见 | 端到端 |
| AC4 | FIN-1～FIN-4 阶段 B、D；IQA-119 | 端到端 |
| AC5 | FIN-1、FIN-3（麦克风）与 FIN-2、FIN-4（系统声音） | 端到端 |
| AC6 | 步骤 1：FIN-1、FIN-2 在未修复的代码上失败，失败输出记入实现报告；修复后通过；纳入 `functionalTests` 与全量命令 E2E-2 | 端到端 |
| AC7 | FIN-1、FIN-2 阶段 E（小窗）；FIN-1～FIN-4 阶段 E（导出）；既有 IQA-122、EXP-1～EXP-5 回归 | 端到端 |
| AC8 | 步骤 3：IQA-119 删除跳过；本地模式及以本机服务模拟的远程模式下都通过；测试环境中由 `functionalTests` 与全量命令 E2E-3 运行 | 端到端 |

| 观感检查点 | 证明 |
| --- | --- |
| LF-001 | 既有 IQA-119（临时与定稿样式不同），本次照常运行 |
| LF-002 | FIN-1～FIN-4 阶段 C 的断言与 `end.png` |
| LF-003 | `FOLLOW_LOG` 的 `latestVisible`（按“滚动区 ∩ 视口”判定） |
| LF-004 | 阶段 B：往上翻时出现“回到最新字幕 ↓”，回到底部后隐藏 |
| LF-005 | 既有 `non-chinese.spec.ts`（样式与管线本次不变） |
| LF-006 | 阶段 E 后的页面文字检查 |

## 8. 宪章对照

| 条款 | 本计划 |
| --- | --- |
| 保持已批准的业务意图和范围 | 只修复字幕区（和小窗）的滚动容器，不改断句、翻译、失败与停止规则，不改外观取值；“不做的事”逐条遵守 |
| 最简单架构 | 两条 CSS 声明，不改脚本与服务端（TD-1101～TD-1103） |
| 记录重大决策和例外 | TD-1101～TD-1106；小窗一并修复的理由见 TD-1102 |
| 凭据只在服务端；不记录 secret 或客户内容 | 不改服务端与日志；测试附件只含中文字幕和状态，不含凭据。素材是项目自有的合成英语，不是客户内容 |
| 每项用户可见能力有可独立执行的验收场景 | FIN-1～FIN-4 互不依赖、不造数据，可以单独运行（§6.6） |
| 外部集成用真实测试服务，Mock 不替代 | FIN-1～FIN-4、IQA-119 都走真实 `speech` 与 `chat-model` 实例（本地为 dev，测试环境为 test），不注入任何故障 |

## 9. 风险、待验证假设与规格问题

### 9.1 待验证假设（实现中验证；附验证失败时的后备做法）

| 编号 | 假设 | 依据 | 怎么验证 | 验证失败时 |
| --- | --- | --- | --- | --- |
| H1 | 报告中的现象全部由窄布局下字幕区不滚动造成；页面 DOM 中第 2 句及以后的字幕都按时定稿 | §1：同一素材在宽布局下 6 句都能定稿（`streaming.spec.ts`）；IQA-119 前段时间线持续变化；失败点是可滚动余量为 0；实验证实窄布局下字幕区被撑高 | 步骤 1 在旧代码上运行 FIN-1、FIN-2，查看 `caption-timeline.json` 中 6 条的 `data-status` | 如果 DOM 中某句确实一直停在 `interim` / `finalizing`，说明还有第二个原因，CSS 修复照做（它独立成立）。之后按 `stuck` 技能停下来收集证据，判断是识别没有产生 `recognized`，还是定稿请求没有返回：从 `page.on('request')` 中按句统计 `kind: final` 请求和响应，并查看 WebSocket 帧中的 `speech.phrase`。若修复只涉及管线内部、不改变现有规则，就在本次一并修复并补一条单元测试，记入“实现中自定的事项”。若需要改变断句、翻译或失败规则，就提交已做的改动，以 `replan` 结束并说明证据 |
| H2 | `contain: size` 只改变滚动容器的高度来源，对空字幕时的提示文字、“回到最新字幕 ↓”定位、读屏播报以及宽布局没有副作用 | 实验数值（§1.2）；`contain` 只影响布局尺寸 | 步骤 4 的既有用例回归；FIN-3、FIN-4 | 某个既有用例失败时，改用等效写法：在窄窗口媒体查询中给 `.caption-scroll` 设 `height: 0; min-height: 100%`，或恢复绝对定位的滚动区并为工具条留出位置。都不行时停下来，在实现报告中说明 |
| H3 | Chromium 对重复出现的 `--use-file-for-fake-audio-capture` 以最后一次为准，并支持 `%noloop` 后缀（只播放一遍，之后为静音） | Chromium 假音频设备的文件参数支持 `%noloop`；`fixtures.ts` 的 `extraBrowserArgs` 追加在默认参数之后 | 步骤 1：FIN-1 中，`durationMs + 10 s` 之后不再出现新的字幕条目 | 不改共享夹具，只在 FIN-1、FIN-3 中只判定第一遍播放的前 6 条，并在 `t0 + durationMs + 30 s` 时检查这 6 条都不是临时状态，判定完立即停止。这一点在实现报告中说明 |
| H4 | 1280×600 宽布局、特大字号下，第 6 句定稿之前字幕区已经可以滚动（阶段 A 的前置条件） | 实验：1280×720 下 6 条短字幕的可滚动余量为 387 px，素材句子更长 | 步骤 1 中 FIN-3、FIN-4 的阶段 A | 降低视口高度，宽度保持 ≥ 1100（仍是宽布局），例如 1280×520。这只是测试参数，不改产品 |
| H5 | 字幕小窗的视口约为 560×260，窄窗口媒体查询在小窗中生效 | `pip.ts` 中的 `requestWindow({ width: 560, height: 260 })`；实验中 560×260 页面的结果 | FIN-1、FIN-2 阶段 E 记录小窗的 `innerWidth` | 小窗即使比预期宽，TD-1102 也无害（与宽布局相同），用例照常判定 |
| H6 | 同时运行的端到端命令不会让 `chat-model` 测试实例限流 | 测试环境中同时说话的页面最多约 4 个（E2E-1～E2E-3 与 `functionalTests` 各 1 个；`pip`、`glossary.sync` 偶有第 2 个页面；冒烟 GL-02 不出声、GL-08 只发几次翻译请求）。`infra/chat-model/main.tf` 的容量为 50K TPM，注释写明按“1～2 个同时使用的页面”估算（每页每秒 1～3 次短翻译）。以往 `functionalTests` 与冒烟同时运行时实际只有 1～2 个页面。因此这一假设**没有把握** | 步骤 5 的并行试跑（dev 实例；dev 与 test 的容量可能不同，试跑只能说明趋势）：统计服务日志中的 `upstream_throttled` 与并行引起的失败 | 不放宽任何断言。先试把 E2E-2、E2E-3 合并为 1 条（共 2 条全量命令，约 30 分钟，仍明显短于 45 分钟）以减少并行页面，再试跑一次；仍限流时停下来，在实现报告中附日志摘要，作为需要决定的事项交技术负责人：① 在依赖步骤为 `chat-model` 的 test 实例提高部署容量（例如 150K TPM；这会改依赖，本计划不擅自改）；② 接受偶发限流，靠平台的自动重跑一次 |
| H7 | §5.2 中 E2E-2、E2E-3 的用时估计（各约 16 分钟）基本准确 | 只有总时长与 `stall` 的单独时长有记录，其余文件的时长是按用例内容分摊的估计 | 步骤 5 的并行试跑记录每条用时（Playwright `list` 输出每个用例的用时） | 任何一条超过 25 分钟时，按实测时长整文件挪动重新分组（不拆文件、不改用例），同步更新 `docs/deployment.json`、README 与本计划 §5.2 的表（非实质修订，在实现报告中说明） |

### 9.2 风险

- **R1 真实服务的波动**：识别可能把第 1 句（约 10 秒的长句）拆成两段，翻译也偶尔出现未能翻译提示，这会使阶段 C 的“恰好 6 条中文定稿”失败。既有 `streaming.spec.ts` 用同一素材做同样的断言并且稳定通过，风险相同，可以接受。平台会对失败的 `functionalTests` 自动重跑一次。
- **R2 窄窗口下外观恢复到导出之前**：修复后，在宽度 ≤ 1099.98 px 时，字幕区高度固定为“视口剩余高度且至少 55vh”，字幕在字幕区内滚动，页面不再因为字幕变长。这正是现状 §8.3、§8.4 的描述（`e81d73d` 之前的线上表现），不是新的外观。请技术负责人知悉：当前线上的窄窗口中，字幕区会随字幕变长，修复后不会了。
- **R3 时长**：按退回意见拆分后，测试环境中最长的一条是 E2E-1（约 20 分钟），`functionalTests` 约 10 分钟。拆分前一条命令约 45 分钟，正好顶到平台单条命令的时限。
- **R4 IQA-119 去掉跳过后的其他断言**：IQA-119 在 1920×1080 下的样式与字号断言此前在远程模式下从未执行到；本地模式下它们在失败点之前都已通过，风险低。若有其他失败，按规则 2 改代码；若确认是用例本身的问题（不是产品缺陷），作为需要决定的事项提出，不自行放宽。
- **R5 共享术语表与并行（既有，非本次引入）**：术语表在测试环境中只有一份。三个术语表文件放在同一条命令 E2E-3 中依次运行（TD-1107），彼此不会并行；但平台把冒烟（含 SMK-005 GL-02、SMK-006 GL-08，同样创建并清理保留原文）与每条端到端命令同时执行，所以 E2E-3 的术语表用例可能与冒烟中的 GL-02 / GL-08 同时改保留原文。`010-v1` 起 `functionalTests` 与冒烟同时运行，这一情况就已存在。另外，GL-01 会临时清空术语表、GL-04 会临时建 500 条 `gltest-` 术语，期间其他命令中点“开始”的页面会带上这些识别提示词；素材中没有这些词，不影响断言。本计划不改冒烟（由平台登记），也不为此改用例。如果全量运行出现由此引起的失败，在实现报告中如实记录并作为需要决定的事项提出。

### 9.3 规格中需要技术负责人知悉的问题（不阻断，按下列做法实现）

- 意图与规格把现象描述为“第 2 句不会定稿”。证据（§1）表明，页面 DOM 中的字幕其实都会定稿：在窄窗口中，字幕区被撑高、不再滚动，第 2 句之后的字幕都在视口之外，看起来像是停在临时状态。规格的 FR-001～FR-013 和 AC1～AC8 对此仍然正确、可测，修复也能全部满足，**不需要退回规格**。
- 规格没有提到窗口宽度，而缺陷只出现在窄窗口中（≤ 1099.98 px，例如把页面放在会议视频旁边）。本计划的复现用例覆盖窄、宽两种布局，不改变任何规格条目。
- 字幕小窗不跟随最新字幕（TD-1102）在 `e81d73d` 之前就存在。规格 FR-009 要求“小窗继续始终跟随最新字幕”，因此本次一并修复，视为在范围内；如果技术负责人认为应另行处理，可在批准时去掉 TD-1102（届时 FIN-1、FIN-2 中小窗跟随的那条断言也一并去掉）。

### 9.4 全量命令中已知会失败的既有用例

`010-v1` 远程全量试跑中有 4 条失败（`010-v1/reports/implementation.md` “既有端到端用例在测试环境运行”）。逐条现状与本次的处理：

| # | 用例 | 当时的失败原因 | 现状（已按 `010-v1` 中人的决定处理） | 在本次全量命令中 |
| --- | --- | --- | --- | --- |
| 1 | `captions.spec.ts` IQA-001/003/007/008/009 | 远程模式读不到测试环境服务日志，`translation_completed` 断言失败 | 已拆为两条：IQA-001/003/007/008 两种模式都运行；IQA-009（读日志）在远程模式跳过，跳过原因写明 | E2E-3。预计通过；IQA-009 按既有决定跳过（不是本次新增的跳过） |
| 2 | `system.spec.ts` IQA-102/117/104/105/114/112/115/116 | 同上（从服务日志统计） | 已拆为两条：IQA-102/117/112/115 两种模式都运行；IQA-104/105/114/116 在远程模式跳过 | E2E-2。预计通过；IQA-104/105/114/116 按既有决定跳过 |
| 3 | `isolation.spec.ts` IQA-011 | 用例没有随已上线的“导出字幕”更新 | 已按导出功能更新用例 | E2E-2。预计通过 |
| 4 | `ui.spec.ts` IQA-119 | 窄窗口下字幕区不滚动（本次的缺陷，§1） | 远程模式标为已知失败并跳过 | 本次修复并去掉跳过（步骤 3）；E2E-3 与 `functionalTests` 中都运行，预计通过 |

另有既有的条件跳过：GL-12（远程模式读不到日志，`010-v1` 已批准）；EXP-3 在“第 1 句没有晚于第 2 句定稿”时跳过（受控时序没有出现时的保护，`exportCaptions.spec.ts` 第 284 行）。这些都不是本次新增的。

因此，修复后全量命令中**没有预计会失败的既有用例**。若试跑（步骤 5）或测试环境中仍有失败：产品缺陷按规则 2 改代码；与并行或环境有关的，按 H6 / R5 处理；不放宽断言、不新增跳过，确属用例本身的问题时作为需要决定的事项提出。

## 10. 拆分建议

不拆分。改动为两条 CSS 声明、一个新用例文件、删除一处跳过、README 两处说明，以及端到端命令拆分（一个运行脚本、一个单元检查、`docs/deployment.json` 的 `fullEndToEndCommands`），一次交付即可完成。
