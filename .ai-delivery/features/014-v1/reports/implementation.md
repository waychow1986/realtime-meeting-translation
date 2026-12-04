# 实现报告：并发使用时对外部服务的连接复用、连不上时给出明确错误（Feature 014-v1）

## 进度

- 已完成：步骤 1～8 全部完成。
- 正在做：无。
- 剩余：无。
- 关键决定：IT-1 以 Node 22 等价的 HTTP/1.1 全局分发器运行（见“复现记录”）；`[DONE]` 后不立即取消响应体，最多再读 500 ms（见“服务端实现记录”）；测试环境准备退回的 FIN-3 判定为用例错，已修正用例（见“测试环境退回：FIN-3”）。
- 下一步：无（交测试环境准备）。

## 复现记录（修改前，tdd）

| 测试 | 命令 | 修改前结果 |
| --- | --- | --- |
| IT-1 | `npx vitest run --config vitest.integration.config.ts tests/integration/connectionReuse.int.test.ts` | 失败：`expected 200 to be less than or equal to 128`（200 个并发定稿请求，到翻译服务的已建立连接峰值 200；200 个全部 `done`） |
| IT-2 | 同上 | 通过（服务端取不到语音令牌时本来就立即回 502，属于预期） |
| SF-2 | `npm run test:e2e -- tests/e2e/startFailure.spec.ts -g "SF-2"` | 失败：采集成功后 31 秒，`body[data-state]` 仍为 `starting`（“正在启动…”） |

运行时说明：生产镜像是 `node:22`（`Dockerfile`），其全局 `fetch` 用 HTTP/1.1、每个目标地址不限连接数；本 Pod 与平台部署前验证所用镜像是 Node 26（内置 undici 8.12），其全局 `fetch` 与 Azure 端协商 HTTP/2，同样 200 个并发只用了个位数连接（第一次运行：峰值 9，且 130 个被配额限流），缺陷在这里被掩盖。为了让 IT-1 复现生产行为，测试在进程范围内把全局 `fetch` 的分发器设为与 Node 22 相同的 HTTP/1.1、不限连接数（`setGlobalDispatcher(new Agent({ allowH2: false }))`），测试结束后还原。修复后服务端用自己的连接池，不受这个设置影响，所以同一测试在修复前后的差别只来自产品代码。

## 最终验证（本会话实际运行）

| 命令 | 结果 | 用时 |
| --- | --- | --- |
| `npm run lint`、`npm run typecheck` | 通过 | 约 30 秒 |
| `npm run build` | 通过 | 数秒 |
| `npm test` | 33 个文件、480 个用例全部通过 | 13 秒 |
| `npm run test:integration` | 10 个文件、35 个用例全部通过；IT-1 峰值 128（修改前 200），200 个全部 `done` | 102 秒 |
| `npm run test:e2e -- tests/e2e/startFailure.spec.ts`（本机模式） | 9/9 通过 | 3.4 分钟 |
| `AIDH_SERVICE_WEB_URL=http://localhost:8099 bash scripts/e2e-run.sh 201 tests/e2e/startFailure.spec.ts`（远程模式，对本机启动的服务端，即 `functionalTests` 第 1 条） | 9/9 通过（SF-1、SF-5 走契约回放分支） | 3.5 分钟（含 `npm ci`） |
| `npm run test:load`（ML-1，本机模式） | 1/1 通过 | 14.1 分钟 |

没有运行：既有的其他端到端用例（按规定由平台在准备测试环境时执行全量端到端命令与冒烟集）；`functionalTests` 第 2 条（ML-1）的远程模式（只以本机模式运行过；远程模式下 A4～A7 按计划标注 `server-log-unavailable` 不判定）。没有在测试环境验证过任何用例。

## 服务端实现记录

- IT-1 修改后：`npm run test:integration` 全部 10 个文件、35 个用例通过（约 1 分 45 秒）；IT-1 输出 `peak connections to chat-model: 128; outcomes {"done":200}`（修改前为 200）。
- 第三处连接销毁（与根因 2 同类，计划已补记为非实质偏离）：`sseData` 在 `[DONE]` 后立即取消响应体，HTTP/1.1 上会销毁连接。实测（真实 `chat-model`，经新的连接池）：修改前 10 句顺序定稿新建 12 条连接；改为最多再读 500 ms 后，10 句定稿加 5 个中途中止的临时请求共只建 1 条连接。新增单元测试“stream that ends just after [DONE] keeps the connection”，把等待改为 0 时它失败（`expected 4 to be 1`），恢复后通过。
- UT-2 的写法：undici 在响应体读完后的下一个宏任务才把连接标记为空闲，紧接着（同一宏任务内）发出的下一轮请求会多开连接（仍受上限约束）。测试在各轮之间等一个 `setTimeout(0)`，真实会议的句子间隔远大于此。

## 端到端记录（SF）

- 命令：`npm run test:e2e -- tests/e2e/startFailure.spec.ts`（本机模式：用例自己启动构建好的服务端，连真实 dev 依赖）。结果 9/9 通过，用时 3.4 分钟。SF-2 修改后 30.6 秒内转为“出错”（修改前 31 秒后仍为“正在启动…”）。
- 与计划的非实质差异：计划写的是在 `fixtures.ts` 加 worker 级选项 `serverEnv`，让 SF-1 起一个语音地址不可达的服务端。Playwright 不允许在 `describe` 内 `test.use` worker 级选项（“forces a new worker”），而另开一个 spec 文件又要改已批准的 `fullEndToEndCommands`。改为在 `fixtures.ts` 新增 `launchLocalServer(name, port, env)`，SF-1 在本机模式下只为自己起一个这样的服务端、用完即停；远程模式按契约回放 502（与计划相同）。`fixtures.ts` 只增不改；SPEECH_SOCKET_FAULTS 以函数 `speechSocketFaults(sttHost)` 提供（需要 STT 主机名）。
- SF-5 本机模式：用同一客户端连发 `POST /api/speech-token` 直到 429，并在点“开始”期间每 50 ms 继续发，使额度（每分钟 120 次、每秒回补 2 次）保持为空，从而得到真实的 429。

## 负载验收 ML-1（本机，真实 dev 依赖）

命令 `npm run test:load`，1/1 通过，用时 14.1 分钟。附件 `meeting-load.json` 的数字：

| 项 | 结果 |
| --- | --- |
| A1 首次令牌 | 20 场全部 200 |
| A2 每场每个 2 分钟窗口的成功定稿 | 20 场 × 5 个窗口全部为 2 |
| A3 失败比例 | 基准 0/48，负载 0/200；超时同为 0；单侧 Fisher p = 1 |
| 429（`upstream_throttled`） | 0 次；实测负载每分钟 20 个定稿，第 4、8 分钟另有 20 个中止的临时请求，约 20～40 RPM，与 §7.4 预算（约 25 RPM）相符 |
| A4/A5 `/proc` 连接数峰值（上限 128） | speech-sts 4、chat-model 4、glossary-store 1、identity 0（speech-sts 与 chat-model 的域名解析到相同的 Azure 入口地址，`/proc` 按 IP 计数时两者合在一起） |
| A5 日志自报峰值 | speech-sts 1、chat-model 3、glossary-store 1、identity 0 |
| A6 后半段 ≤ 前半段 | `/proc`：4→3（两项）、1→1、0→0；日志：1→1、3→2、1→1、0→0 |
| A7 每分钟日志 | 每个外部服务 10 条（含 identity：术语表存储用托管身份） |
| A8 | 负载第 5 分钟与负载结束后两场真实浏览器会议都进入“正在听”并出中文定稿字幕，提示区一直隐藏（LF-006）；无网络错误；`/healthz` 61 次全部 200 |

H1（身份认证经传入的 agent）：基准阶段的日志中 `identity` 连接数为 1，之后令牌有缓存、连接被对端关闭后为 0，说明身份请求走的是传入的 agent。H3：约 40 个中止的临时请求在后台读完，A3 没有变差。第一次运行时模拟器把空请求体的令牌请求带上了 `Content-Type: application/json`，服务端按现有规则回 400，用例中止；这是新写的用例错，已改为与页面相同（不带请求体与该头），并加了“基准未能开始即失败”的断言。

## 界面观感检查（截图）

截图在 `reports/screenshots/`（本机 localhost，构建产物，`/api/speech-token` 按契约回放对应响应；视口桌面 1366×900、手机宽 390）：

| 检查点 | 文件 | 对照结果 |
| --- | --- | --- |
| LF-001、LF-002 | `LF-001-LF-002-desktop-1366.png`、`LF-001-LF-002-mobile-390.png` | 状态“⚠ 出错”沿用现有样式；提示区红底显示“连不上服务，暂时无法开始翻译。请稍后再点击“开始”重试。”；“开始”可点、“停止”不可点、输入方式可切换。与原型第 2 轮主画面一致 |
| LF-003 | `LF-003-starting-desktop-1366.png` | “正在启动…”期间只有状态，无倒计时、进度或过程提示，提示区隐藏 |
| LF-004 | `LF-004-throttled-desktop-1366.png` | 状态“出错”，提示“请求过于频繁，请稍候再点击“开始”。” |

本次界面只改提示文字与开始阶段的状态，没有新增元素；逐屏对照原型第 2 轮后没有发现需要修改的差异（提示位置、颜色、图标、按钮可用性均一致），因此没有第二轮修改。LF-005（恢复后再开始）、LF-006（负载下新开会议）由端到端 SF-7 与 ML-1 的真实浏览器会议断言；LF-007 沿用现有失败句显示，未改动。

## 实现中自定的事项

- **`[DONE]` 之后最多再读 500 ms**（数值）：一句译文以 `[DONE]`（或 `content_filter`）提前结束读取时，服务端再最多等 500 ms 让上游响应自然结束、连接回池；超过则取消（销毁该连接）。不影响用户看到的结果，正常情况下响应在几毫秒内结束；病态情况下“done”行最多晚 500 ms 写回浏览器。
- **开始阶段识别会话被释放时**：浏览器在“正在启动…”期间释放识别会话（超时或点“停止”）时，`start()` 以 `RecognitionStartError('disposed')` 结束，开始流程按“已不是当前运行”直接返回，不改状态。
- **识别连接在“已建立、尚未进入正在听”的一瞬间失败**：按开始阶段处理，显示“连不上服务”提示（计划 §4 步骤 5 第 3 点）。
- **负载用例中“第 5 分钟”**：按“第五分钟起”（负载开始后 4:00）开浏览器会议，使它落在前半段，不干扰 A6“后半段不高于前半段”的比较。
- **负载模拟会议的客户端**：每场模拟会议用 Node 端 undici `fetch` 与各自独立的连接（计划写的是 Playwright `APIRequestContext`；后者不能流式读取并在第一个 `delta` 后中止临时请求），同源头与浏览器相同；语音令牌请求不带请求体（与页面一致）。
- 读屏播报：两条新提示沿用提示区现有的 `role="alert"`，与其他出错提示相同。
- 冒烟用例更新：无（现有冒烟用例不受影响；未改动老功能的可见行为）。

## 测试环境退回：FIN-3（第 2 次实现会话）

- 退回内容：`fullEndToEndCommands[1]` 中 `tests/e2e/captionFlow.spec.ts` 的 FIN-3（麦克风·宽窗口）断言“follows again after “回到最新字幕 ↓””失败，收到 1 条 `latestVisible: false` 的记录，其中 `scrollTop: 0`、`jumpVisible: true`，重跑一次后仍失败。
- 判断：**用例错，不是产品错**。页面点“回到最新字幕 ↓”时在同一个点击处理里同步把 `scrollTop` 设到底并隐藏该按钮（`src/web/captionView.ts` `scrollToEnd`），所以点击之后的记录不可能是 `scrollTop: 0` 且按钮仍可见；这条记录是在点击之前（仍停在顶部翻看时）记下的。原因是用例先在 Node 端取 `jumpedAt = Date.now()`，然后才 `jump.click()`；Playwright 点击前要做可操作性检查（滚动到可见、等待稳定、命中检测），要花几十毫秒到几百毫秒，宽窗口下临时字幕更新很频繁，这段时间里的字幕变化被算成了“点击之后”。本次交付没有改动字幕区跟随与“回到最新字幕 ↓”的代码。
- 修改（`tests/e2e/captionFlow.spec.ts`，断言没有放宽）：跟随记录脚本在 `document` 上加一个捕获阶段的点击监听（先于页面自己的处理执行），点中 `#jump-latest` 时记下当时的记录条数 `jumpIndex`；“点击后再次跟随”只检查从 `jumpIndex` 开始的记录，并断言点击确实被记录下来。删去 Node 端的 `jumpedAt`。点击之后的每一条记录仍须 `latestVisible`，这条断言本身没有改。
- 本会话运行：`npm run lint`、`npm run typecheck`、`npm run build` 通过；`npm test` 全部通过；`npm run test:e2e -- tests/e2e/captionFlow.spec.ts`（本机模式，真实 dev 依赖）5/5 通过（FIN-1、TOL-5、FIN-3、FIN-2、FIN-4），用时 6.8 分钟。其他既有端到端用例没有运行（没有改动）；没有在测试环境验证过。

## 实现中自定的事项（第 2 次实现会话）

无。

冒烟用例更新：无。
