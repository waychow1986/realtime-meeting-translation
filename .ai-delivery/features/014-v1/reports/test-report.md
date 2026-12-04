# 独立测试报告：并发使用时对外部服务的连接复用、连不上时给出明确错误（Feature 014-v1）

- 步骤：verify（第 9 步，第 1 轮，全部条目）
- 测试环境：`AIDH_SERVICE_WEB_URL`（https://cand-ea398c270cf1.eastus2.cloudapp.azure.com），候选提交 `53658ec3`，镜像 `web@sha256:9d1d528b…`，`/healthz` 200
- 依据：意图第 3 版（AC-1～AC-7、Q5 人的答案）、`spec.md`（FR-001～FR-022、LF-001～LF-007、假设 A-1～A-5）、已批准原型第 2 轮（R1～R5）、`plan.md` §3.1 接口契约与 §6 可测性约定、`.ai-delivery/system-current.md` §6、§8
- 方式：只通过浏览器（Playwright 驱动 Chromium，假麦克风播放用测试 `speech` 资源 TTS 合成的英语会议录音 `meeting.wav`，6 句）与公开接口（`/healthz`、`/api/speech-token`、`/api/translations`）操作；未读应用源代码、未看开发者测试。临时脚本在仓库外 `/tmp/vt/`。证据在 `evidence/`；证据中的语音令牌片段已打码（`Bearer [REDACTED]`）。
- 故障注入方式（只在浏览器侧，测试环境服务端不能改环境）：
  - 开始请求的服务端回复：`page.route('**/api/speech-token')` 按 `plan.md` §3.1 契约回放 502 `upstream_unavailable` / 500 / 403 / 429 / 不合格响应体，或网络拒绝、或一直不回复（挂起）。
  - 识别会话建立不起来：Chromium `--host-resolver-rules` 把识别主机（`AIDH_DEP_SPEECH_STT_HOST`）映射到不可路由地址 10.255.255.1（连接一直挂起）或 127.0.0.1（连接立即被拒）；或 `page.routeWebSocket` 让识别 WebSocket 被立即关闭（明确失败）。
  - 限流：另做一次真实的 429（先用同一客户端连发 130 次 `POST /api/speech-token` 耗尽额度，点“开始”期间继续每 50 ms 发一次）。

## 要判定的条目

| 编号 | 考什么 | 风险 |
| --- | --- | --- |
| AC-1 | 20 场 × 10 分钟负载下，服务端到四个外部服务的同时打开连接数 ≤ 128（FR-002），后半段不高于前半段 | 高 |
| AC-2 | 同一负载下 20 场都进入“正在听”、持续出定稿字幕，翻译超时/失败比例不高于单场基准，不拒绝、不排队 | 高 |
| AC-3 | 负载期间及结束后新开一场能进入“正在听”并出中文字幕，机器不因连接用光而连不上 | 高 |
| AC-4 | 服务端取不到语音令牌：30 秒内（实为立即，FR-009）“出错”＋连不上服务提示、“开始”可用、采集释放 | 高 |
| AC-5 | 开始请求无响应 / 识别会话建立不起来：授权后 30 秒内同样结果 | 高 |
| AC-6 | 连接恢复后再次“开始”能进入“正在听”，不刷新、不重启 | 高 |
| AC-7 | 仓库中有复现本问题的自动化测试，修复前失败、修复后通过 | 中 |
| LF-001 | “出错”＋⚠ 图标与现有样式；提示区显示连不上服务提示；不出现“翻译已中断…” | 中 |
| LF-002 | 出错画面：“开始”可点、“停止”不可点、输入方式可切换、采集指示消失 | 中 |
| LF-003 | “正在启动…”期间无倒计时/进度/过程提示 | 低 |
| LF-004 | 限流拒绝时显示“请求过于频繁，请稍候再点击“开始”。” | 中 |
| LF-005 | 恢复后再开始：出错提示消失，状态“正在启动…”→“正在听”，出中文字幕 | 中 |
| LF-006 | 另有 20 场同时翻译时新开会议，画面与平时相同，无排队/会议过多提示 | 中 |
| LF-007 | 超出连接上限没能翻译的定稿句与现有没能翻译句画面一致 | 低 |

每条的预期结果写在各条判定之前。

## 逐条判定


### AC-4 服务端取不到语音令牌时 30 秒内出错并显示明确提示 —— 达标（依赖假设）

- 预期（FR-008、FR-009、A-1）：服务端对开始请求明确回复失败（502 `upstream_unavailable`，以及其他非限流失败）时，页面**立即**（不等满 30 秒）从“正在启动…”变为“出错”；`#notice` 显示“连不上服务，暂时无法开始翻译。请稍后再点击“开始”重试。”，不是“翻译已中断，请稍后重新开始。”；“开始”可用、“停止”不可用、输入方式可切换；本次麦克风音轨 `ended`。
- 操作：打开页面 → 麦克风 → 点“开始”；`/api/speech-token` 按契约回放（`scripts/sf.js`）。
- 结果：

| 注入 | 状态 | 提示 | 采集→出错 | 控件（开始/停止/麦克风/系统声音） | 音轨 |
| --- | --- | --- | --- | --- | --- |
| 502 `upstream_unavailable`（1440） | 出错 | 连不上服务… | 9 ms | 可/不可/可/可 | ended |
| 502（390） | 出错 | 连不上服务… | 5 ms | 同上 | ended |
| 500 `internal_error` | 出错 | 连不上服务… | 8 ms | 同上 | ended |
| 403 `forbidden_origin` | 出错 | 连不上服务… | 7 ms | 同上 | ended |
| 200 但响应体不合格 | 出错 | 连不上服务… | 11 ms | 同上 | ended |
| 网络拒绝连接 | 出错 | 连不上服务… | 33 ms | 同上 | ended |

- 证据：`evidence/token502-1440.json`、`evidence/token502-1440-result.png`、`evidence/token502-390.json`、`evidence/token502-390-result.png`、`evidence/token500-1440.json`、`evidence/token403-1440.json`、`evidence/tokenbad-1440.json`、`evidence/tokenabort-1440.json`（各有对应 `-result.png`、`-starting.png`）、`evidence/scripts/sf.js`。
- 依赖的假设：测试环境的服务端无法被改成连不上 STS（不能改服务端环境，`plan.md` §6.6），故“服务端取不到语音令牌”按 `plan.md` §3.1 / 现状 §6 的契约（STS 失败返回 502 `upstream_unavailable`）在浏览器侧回放该响应；服务端在 STS 不可达时确实回 502 这一半无法从公开入口触发。

### AC-5 服务端无响应或识别会话建立不起来时同样结果 —— 达标

- 预期（FR-010、FR-011、FR-014、FR-013、FR-016）：开始请求一直没有回复，或令牌已取到但识别会话一直建立不起来时，自授权通过（取到麦克风/共享）起最迟 30 秒进入“出错”，结果同 AC-4；识别会话明确失败时立即出错；超时后迟到的结果不改写“出错”；“正在启动…”期间点“停止”进入“已停止”且之后不再出错；麦克风与系统声音一致。
- 结果：

| 情形 | 注入 | 采集→出错 | 点击→出错 | 提示 | 音轨 |
| --- | --- | --- | --- | --- | --- |
| 开始请求无响应（麦克风，1440） | 令牌请求挂起 | 30 001 ms | 30 135 ms | 连不上服务… | ended |
| 同上（390） | 同上 | 30 001 ms | 30 103 ms | 同上 | ended |
| 同上（系统声音，播放标签页共享） | 同上 | 30 003 ms | 30 042 ms | 同上 | audio、video 均 ended |
| 识别会话迟迟建立不起来 | 识别主机映射到不可路由地址（真实令牌 200） | 30 001 ms | 30 088 ms | 同上 | ended |
| 识别会话明确失败（连接被拒） | 识别主机映射到 127.0.0.1 | 63 ms | 184 ms | 同上 | ended |
| 识别会话明确失败（WebSocket 被关闭） | `routeWebSocket` 立即关闭 | 42 ms | 161 ms | 同上 | ended |
| 迟到的结果（FR-014） | 令牌请求挂起，出错后放行原请求，再等 10 秒 | 30 001 ms | — | 10 秒后仍“出错”、同一提示；`getUserMedia` 次数 1→1；音轨仍 ended | ended |
| “正在启动…”期间点“停止”（FR-013） | 令牌请求挂起，3 秒后点“停止” | — | — | 立即“已停止”，`#notice` 隐藏；再等 32 秒仍“已停止”、无出错提示，“开始”可用 | ended |

  四种挂起情形的出错时刻都在授权通过后 30.00 秒（毫秒计时粒度内）；“点击→出错”比 30 秒多出的 40～135 ms 是点“开始”到取得采集的时间，按 FR-011 不计入。
- 证据：`evidence/hang-1440.json`、`evidence/hang-1440-starting.png`、`evidence/hang-1440-result.png`、`evidence/hang-390.json`、`evidence/hang-390-result.png`、`evidence/sys-hang.json`、`evidence/sys-hang-result.png`、`evidence/wshang-1440.json`、`evidence/wshang-1440-result.png`、`evidence/wsrefused-1440.json`、`evidence/wsclose-1440.json`、`evidence/late-1440.json`、`evidence/late-1440-after-late.png`、`evidence/stop-1440.json`、`evidence/stop-1440-after32s.png`、`evidence/scripts/sf.js`、`evidence/scripts/sys.js`。

### AC-6 恢复后再次“开始”正常，无需刷新或重启 —— 达标

- 预期（FR-007、FR-015）：出错后连接恢复，同一页面不刷新再点“开始”，出错提示消失，状态“正在启动…”→“正在听”，出现中文定稿字幕。
- 结果：
  - 开始请求无响应 → 30 秒“出错” → 取消注入 → 同一页面再点“开始”：25 ms 进入“正在启动…”（提示隐藏），149 ms 进入“正在听”，5.5 秒出现中文定稿“大家早上好。让我们来回顾一下季度销售报告。”。
  - 识别 WebSocket 被关闭 →“出错”→ 取消注入 → 再点“开始”：1.8 秒“正在听”，5.6 秒出现中文定稿。
  - 两次都没有刷新页面，测试环境服务端未重启（全程 `/healthz` 200，令牌请求 200）。
- 证据：`evidence/recover-1440.json`、`evidence/recover-1440-result.png`、`evidence/recover-1440-restart.png`、`evidence/wsrecover-1440.json`、`evidence/wsrecover-1440-restart.png`。

### LF-001 出错状态与连不上服务提示的样式 —— 达标

- 预期：顶栏“当前状态 ⚠ 出错”（现有出错图标与红色样式），提示区以现有出错样式（`role="alert"`、`data-kind="error"`）显示“连不上服务，暂时无法开始翻译。请稍后再点击“开始”重试。”；与原型第 2 轮主画面一致；不出现“翻译已中断…”。
- 结果：1440 与 390 下状态框红框“⚠ 当前状态 出错”；提示区在顶栏下方整宽、红字浅红底（`rgb(164,14,38)` / `rgb(255,235,233)`，`role="alert"`、`data-kind="error"`），文字恰为规定文案；所有失败情形都没有出现“翻译已中断…”。与原型 `proto-token-1440.png` 对照：提示位置、颜色、⚠ 图标、“开始/停止”可用性一致（原型右侧黄色“原型控制”不是产品界面）。为对照“现有出错提示样式”，另在“正在听”后让翻译连续失败得到现有“翻译已中断…”提示，见 LF 补充（`evidence/interrupted-1440.png`，负载结束后补做）。
- 证据：`evidence/token502-1440-result.png`、`evidence/token502-390-result.png`、`evidence/layout-error-state.json`、`evidence/proto-token-1440.png`。

### LF-002 出错画面的控件与采集释放 —— 达标

- 预期：“开始”可点、“停止”不可点、麦克风/系统声音可切换；麦克风或共享已释放。
- 结果：所有出错情形 `controls` 均为 开始=可用、停止=不可用、麦克风=可用、系统声音=可用（见 AC-4、AC-5 表）；音轨全部 `ended`（系统声音时 audio 与 video 轨都 `ended`）。390 宽度下无横向滚动（`scrollWidth` 390 = `clientWidth` 390），提示完整位于视口内。
- 说明：无头/虚拟显示的 Chromium 没有地址栏的“正在使用麦克风”图标可截，按 `plan.md` §6.5 的观察点以 `MediaStreamTrack.readyState` 判定释放。
- 证据：`evidence/token502-1440.json`、`evidence/sys-hang.json`、`evidence/layout-error-state.json`、`evidence/token502-390-result.png`。

### LF-003 “正在启动…”期间只有状态，无过程提示 —— 达标

- 预期：“正在启动…”期间只显示“◔ 正在启动…”，没有倒计时、进度条或“仍在连接”之类文字，提示区隐藏。
- 结果：挂起 1.5 秒时截图：状态框“正在启动…”，提示区隐藏，字幕区仍是原有引导语；整段 30 秒内状态时间线只有 `starting`，`#notice` 无任何文字变化，直到出错。与原型 `proto-noresp-starting-1440.png` 一致。
- 证据：`evidence/hang-1440-starting.png`、`evidence/hang-390-starting.png`、`evidence/hang-1440.json`（`stateTimeline`）、`evidence/proto-noresp-starting-1440.png`。

### LF-004 限流拒绝时显示单独提示 —— 达标

- 预期（FR-012、R4）：开始请求被按客户端限流拒绝时“出错”，提示“请求过于频繁，请稍候再点击“开始”。”，不是连不上服务提示；“开始”可用，采集释放。
- 结果：
  - 真实 429：同一客户端连发 130 次 `POST /api/speech-token`（120 次 200、10 次 429），点“开始”期间继续每 50 ms 发送；页面令牌请求得到 429（`Retry-After: 1`），页面“出错”，提示恰为“请求过于频繁，请稍候再点击“开始”。”，控件与音轨同 LF-002。
  - 契约回放 429（1440、390）：同样结果。与原型 `proto-limited-1440.png` 一致。
- 证据：`evidence/real429-1440.json`、`evidence/real429-1440-result.png`、`evidence/token429-1440-result.png`、`evidence/token429-390-result.png`、`evidence/proto-limited-1440.png`、`evidence/scripts/real429.js`。

### LF-005 恢复后再开始的画面 —— 达标

- 预期：再点“开始”后出错提示消失，状态依次为“正在启动…”“正在听”，字幕区出现中文字幕。
- 结果：状态时间线 `error`（带提示）→ `starting`（`notice` 为空）→ `running`；截图中提示区消失、状态“● 正在听”、字幕区显示中文定稿。
- 证据：`evidence/recover-1440.json`（`restart.state.timeline`）、`evidence/recover-1440-restart.png`、`evidence/wsrecover-1440-restart.png`。

### AC-7 仓库中有能复现本问题的自动化测试，修复前失败、修复后通过 —— 无法验证（测试缺口）

- 预期：仓库中有自动化测试（`plan.md` 写的是 IT-1 `tests/integration/connectionReuse.int.test.ts` 与 `tests/e2e/startFailure.spec.ts` SF-2），在修复前代码上失败、修复后通过。
- 结果：本条只能通过阅读仓库测试代码并在修复前后两个版本上运行开发者测试来判定；独立测试不读代码、不看开发者测试，本工作区也只有 `.ai-delivery/` 副本，没有测试代码。测试环境上能观察到的只有修复后的行为（AC-4、AC-5 已验），观察不到“修复前失败”。
- 归类：`unverifiable` / `test-gap`。依据：公开入口无法证明“仓库中有测试且修复前失败”；实现报告“复现记录”自述 IT-1 修改前峰值 200 失败、SF-2 修改前 31 秒仍“正在启动…”，修改后通过——本测试未核实，交人确认。
- 证据：`evidence/ac7-note.md`。

### AC-1 连接复用、有固定上限 128、不随时长增长 —— 无法验证（测试缺口）

- 预期：20 场 × 10 分钟负载下，测试环境服务端到 `speech-sts`、`chat-model`、`glossary-store`、`identity`（本环境术语表存储为 `platform-identity`，按 A-5 计入）的同时打开连接数始终 ≤ 128，后半段最大值不高于前半段（FR-002、FR-003；判据为服务端日志 `upstream_connections` 行，FR-020）。
- 结果：我在测试环境上按规格跑了 20 场 × 10 分钟的负载（见 AC-2），但连接数只出现在服务端进程的 `/proc` 与服务端日志中（`plan.md` §6.5、§7.4“远程模式下 A4～A7 … 不判定”）；独立测试只能用浏览器与公开接口，没有拿到测试环境服务端日志的入口，公开接口也不暴露连接数。负载期间公开接口一侧看到的间接现象（无连接错误、`upstream_unavailable` 次数、`/healthz` 全部 200）记在 AC-2、AC-3，只能作旁证，不能证明“≤ 128”与“后半段不高于前半段”。
- 归类：`unverifiable` / `test-gap`。依据：判定所需的数字只存在于服务端日志与进程内（FR-020），公开入口不可见；平台侧 `upstream-connections-over-cap` 日志规则（`plan.md` §5.2）若在本次负载窗口内有告警，可由平台补看。负载窗口的起止时刻见 `evidence/load/summary.json`，便于对照测试环境日志核对。
- 证据：`evidence/ac1-note.md`、`evidence/load/summary.json`、`evidence/load/raw.json`。

### AC-2 20 场会议同时进行时不拒绝、不排队、失败比例不增加 —— 达标（依赖假设）

- 预期（FR-004、意图假设 2、`plan.md` §7.4 A1～A3）：20 场会议同时进行 10 分钟（真实翻译服务），20 场的开始（语音令牌请求）都成功；每场在整个期间持续出定稿（每 2 分钟窗口至少 1 个成功定稿）；定稿失败比例与超时比例不高于单场基准（单侧 Fisher p ≥ 0.05）；没有翻译因等待连接而排队——从公开接口看，即负载下翻译首字时间与总耗时不比基准变长。
- 操作（`evidence/scripts/load.js`）：
  1. 基准：1 场模拟会议，每 5 秒发 1 个定稿请求（英文 15～20 词），4 分钟。
  2. 负载：20 场模拟会议（各自先 `POST /api/speech-token`，每 240 秒刷新），第 i 场在 i×3 秒开始，每 60 秒 1 句定稿；每 4 句先发 1 个临时请求并在第一个 `delta` 后中止；可重试错误 1 秒后重试一次；持续 10 分钟。
  3. 全程每 10 秒 `GET /healthz`。负载第 4 分钟与第 6.5 分钟各开一场真实浏览器会议（AC-3）。
- 结果（`evidence/load/summary.json`）：

| 项 | 基准（1 场） | 负载（20 场） | 负载前半 | 负载后半 |
| --- | --- | --- | --- | --- |
| 定稿数 / 成功 | 48 / 48 | 200 / 200 | 100 / 100 | 100 / 100 |
| 首次尝试超时 / 失败 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| 首字时间 中位 / p95 / 最大（ms） | 466 / 716 / 785 | 430 / 663 / 5 510 | 408 / 663 / 5 510 | 437 / 656 / 906 |
| 总耗时 中位 / p95 / 最大（ms） | 665 / 1 045 / 1 175 | 655 / 882 / 5 828 | 658 / 893 / 5 828 | 650 / 882 / 984 |

  - 20 场首次令牌请求全部 200（没有会议被拒绝），37 次令牌刷新全部 200。
  - 每场 5 个 2 分钟窗口的成功定稿数都是 2（20/20 场每个窗口都有定稿）。
  - 失败比例 0/48 对 0/200，超时 0/48 对 0/200，单侧 Fisher p = 1。
  - 52 个临时请求都收到 `delta` 后被中止；之后的定稿照常。
  - `/healthz` 96 次全部 200（最长 74 ms）；网络错误 0；HTTP 非 200 为 0。
  - 负载下首字时间中位与 p95 都不高于基准，没有出现排队式的延迟增长；唯一一次 5.5 秒的首字时间出现在负载前半段（会议 6，负载第 3.3 分钟），仍远低于定稿 20 秒时限，后半段最大 906 ms。
- 依赖的假设：① “20 场会议”按 `plan.md` §7.4 的模拟会议节奏在公开接口上模拟（每场每分钟 1 句），不是 20 个浏览器页面；② “不因等待连接而排队”无法直接观察服务端连接池，按公开接口上的翻译首字时间 / 总耗时不比单场基准变长判定。
- 证据：`evidence/load/summary.json`、`evidence/load/raw.json`、`evidence/scripts/load.js`、`evidence/scripts/analyze.py`。

### AC-3 负载期间及结束后新开会议正常，机器连接不被用光 —— 达标

- 预期（FR-006）：AC-2 负载期间与结束后，在浏览器新开一场会议点“开始”，进入“正在听”并显示中文字幕；整个期间请求都能连上（无连接错误，`/healthz` 正常）。
- 结果：

| 时机 | 宽度 | 点击→“正在听” | 点击→2 句中文定稿 | 提示区 | 停止后 |
| --- | --- | --- | --- | --- | --- |
| 负载第 4 分钟 | 1440 | 249 ms | 10.8 s | 一直隐藏 | 已停止，音轨 ended |
| 负载第 6.5 分钟 | 390 | 171 ms | 10.8 s | 一直隐藏 | 同上 |
| 负载结束后 | 1440 | 165 ms | 10.8 s | 一直隐藏 | 同上 |

  三场的中文定稿均为“各位/大家早上好。让我们来回顾一下（本）季度（的）销售报告。”“我们的收入相比去年增长了12%。”。负载全程 0 次网络错误、`/healthz` 全部 200。
- 证据：`evidence/load/browser-during-1440.png`、`evidence/load/browser-during-390.png`、`evidence/load/browser-after-1440.png`、`evidence/load/summary.json`（`browserMeetings`、`healthz`、`networkErrors`）。

### LF-006 高负载下新开会议的画面与平时相同 —— 达标

- 预期：另有 20 场会议同时翻译时新开的会议，画面与平时（无负载时 `recover-1440-restart.png`）相同，不出现排队、等待或“会议过多”之类提示；与原型第 1 轮“高负载下新开会议”一致。
- 结果：三场浏览器会议的截图与无负载时相同：状态“● 正在听”，提示区隐藏，字幕区为中文定稿；页面全文不含“排队/等待/会议过多/稍后”（`queueWords: false`）；390 宽无横向滚动。
- 证据：`evidence/load/browser-during-1440.png`、`evidence/load/browser-during-390.png`、`evidence/load/browser-after-1440.png`、`evidence/recover-1440-restart.png`、`evidence/load/summary.json`。

### LF-007 超出连接上限没能翻译的定稿句画面 —— 无法验证（测试缺口）

- 预期：超过 20 场、连接全部占用导致定稿等待超时的句子，与现有没能翻译的句子画面一致（原位“⚠ 这句没能翻译”＋识别原文，前后句照常）。
- 结果：触发条件（服务端到翻译服务 128 个连接全部被占用）在测试环境上无法从公开入口安全地制造——需要远超 20 场、上百个同时进行的翻译，会超过测试 `chat-model` 的配额并影响共用环境，且即便出现超时也无法从外部区分是“等连接”还是上游慢。能看到的部分：定稿请求以 `timeout` 结束时（浏览器侧注入该契约响应），该句在原位显示“⚠ 这句没能翻译 Our revenue grew by 12% compared with last year.”，前后两句中文定稿照常，与原型 `proto-overflow-1440.png` 及现有失败句（`interrupted-1440.png`）一致。
- 归类：`unverifiable` / `test-gap`。依据：“等待空闲连接超时后按现有翻译失败处理”只能由开发者测试（`plan.md` UT-3）证明，公开入口无法造出连接用尽。
- 证据：`evidence/lf7-failed-sentence-1440.png`、`evidence/lf7-failed-sentence.json`、`evidence/proto-overflow-1440.png`、`evidence/interrupted-1440.png`。

### LF-001 补充：与现有出错提示的样式对照

- “正在听”后让定稿连续失败，得到现有“翻译已中断，请稍后重新开始。”（FR-017 不变：3 句失败后结束运行，3 句保留并标“这句没能翻译”）。其提示区颜色 `rgb(164,14,38)` / `rgb(255,235,233)`、`role="alert"`、`data-kind="error"`、状态框“⚠ 出错”与新提示完全相同。
- 证据：`evidence/interrupted-1440.png`、`evidence/interrupted-1440.json`。

## 不该让用户看到的信息

- 两条新提示只含规定文字，不含服务地址、错误码、令牌或凭据（各 `*-result.png`、`*.json` 的 `notice`）。
- `POST /api/speech-token` 成功响应只有契约字段 `candidateLanguages`、`refreshAfterSeconds`、`segmentationSilenceMs`、`sttEndpoint`、`token`（负载测试中 58 次全部 200、字段全部相同，`evidence/load/summary.json` `tokens.responseKeys`）；短时语音令牌按现状 §9.1 本就交给浏览器。翻译接口返回的只有 `delta`/`done` 行。
- 证据中凡出现语音令牌处均已替换为 `Bearer [REDACTED]`。

## 未申报的自定事项

无。测试中看到的行为都能在意图、规格（FR-008～FR-016、A-1、A-3）或实现报告“实现中自定的事项”中找到出处。

## 观察（不判定）

1. 负载期间有 1 个定稿请求首字时间 5.5 秒（会议 6，负载第 3.3 分钟），其余 199 个都 ≤ 906 ms；在 20 秒时限内，结果正确。
2. 识别会话建立失败时，浏览器控制台会打印 Speech SDK 的 WebSocket 地址（含短时令牌查询参数），这是浏览器自身的连接错误日志，不是页面内容；令牌本就交给浏览器，现状如此，本次未改。
3. 用 Playwright `routeWebSocket` 把识别连接“接住但不放行”时，页面会进入“正在听”（对浏览器而言 WebSocket 已经打开），这不是“识别会话建立不起来”的有效模拟，已弃用；“迟迟建立不起来”改用把识别主机映射到不可路由地址的方式验证（AC-5）。

## 冒烟的挑选与确认

- 候选（从本次 `functionalTests` 中挑主路径、单独运行时间短的两条）：
  - SF-1 服务端取不到语音令牌：立即“出错”并显示连不上服务提示、“开始”可用、采集释放 —— `bash scripts/e2e-run.sh 201 tests/e2e/startFailure.spec.ts -g "SF-1"`
  - SF-7 恢复后重新开始：无响应 30 秒“出错”后不刷新再点“开始”，进入“正在听”并出中文定稿 —— `bash scripts/e2e-run.sh 201 tests/e2e/startFailure.spec.ts -g "SF-7"`
  - 未选 `meetingLoad.load.ts`（ML-1）：单独运行约 19 分钟，不适合作冒烟。
- 冒烟用例更新：实现报告两次会话都写明“冒烟用例更新：无”，无需确认；无去掉的用例。

## 汇总

| 编号 | 结论 | 归类 |
| --- | --- | --- |
| AC-1 | 无法验证 | 测试缺口（连接数只在服务端日志/进程中） |
| AC-2 | 达标（依赖假设） | — |
| AC-3 | 达标 | — |
| AC-4 | 达标（依赖假设：服务端 STS 失败按契约回 502） | — |
| AC-5 | 达标 | — |
| AC-6 | 达标 | — |
| AC-7 | 无法验证 | 测试缺口（需读仓库测试并在修复前后运行） |
| LF-001 | 达标 | — |
| LF-002 | 达标 | — |
| LF-003 | 达标 | — |
| LF-004 | 达标 | — |
| LF-005 | 达标 | — |
| LF-006 | 达标 | — |
| LF-007 | 无法验证 | 测试缺口（连接用尽无法从公开入口造出；失败句画面一致） |

没有不达标的条目，没有产品缺陷与环境问题。三条测试缺口交产品负责人在验收时确认。

## 进度

- 已验：AC-1～AC-7、LF-001～LF-007（全部 14 条）。
- 剩余：无。
- 下一步：提交结果信封。
