# realtime-meeting-translation
AIDelivery Hub project: 会议中把外语发言实时翻译成中文字幕的 Web 应用

浏览器打开页面、点击“开始”并允许麦克风后，发言由 Azure 语音服务流式识别（连续语言自动识别，无需选择语言），说话过程中即按中间识别结果显示临时中文译文（同一句同时最多 1 个临时翻译请求、两次请求间隔 ≥ 500 ms、原文未变化不重发，失败静默），每句识别完成后由 Foundry 大模型（`gpt-5.1`，`reasoning_effort: "none"`）流式翻译成定稿中文字幕并替换临时译文；点击“停止”立即释放麦克风。字幕只保存在当前页面内存中，刷新即清空。设计依据见 `.ai-delivery/features/001-v1/design.md`。

只显示中文（第 3 版，设计依据见 `.ai-delivery/features/003-v1/design.md`）：

- 临时译文和定稿译文都不再逐片显示，而是整段收齐后先判定“是否为中文”，通过才显示。判定见 `src/shared/chineseText.ts`：至少含一个汉字，且字母只能是汉字、拉丁字母、注音或通用字符，所以出现谚文或假名就不算中文。
- 临时译文不是中文时不显示，继续保留上一条临时译文，也不重译。
- 定稿译文不是中文时，带 `retranslate: true` 恰好重译一次（服务端在提示词中加入更强的说明）。重译仍不是中文时，该句显示中文提示“（此句未能翻译成中文）”：`data-kind="notice"`，颜色为低饱和的 `--caption-notice`，字号是当前档的 0.75 倍，左侧有实线。翻译继续进行，不进入出错状态。
- 提示词已去掉“已是中文则原样输出”。`sourceLanguage` 标为中文、文本却不含汉字或含谚文、假名时，服务端以 `lang="auto"` 发送。
- 临时翻译请求带 `retranslate` 时返回 400 `invalid_request`。`retranslate: true` 只出现在 `translation_completed` 和 `upstream_error` 日志中。
- 根因证据见 `docs/verification/003-ac13-root-cause.txt`。

## 结构

| 路径 | 内容 |
| --- | --- |
| `src/server/` | Node.js 22 + Fastify 单服务：静态页面、`GET /healthz`、`POST /api/speech-token`（短时语音令牌）、`POST /api/translations`（NDJSON 流式翻译代理）、团队术语表接口（`/api/glossary`，`glossary/`）、同源校验与限流、白名单日志 |
| `src/web/` | 浏览器端：输入采集（麦克风 / 系统声音，`audioSource.ts`、`displayAudio.ts`、平台识别 `support.ts`）、Speech SDK 连续识别、字幕状态机（`captionPipeline.ts`）、中文界面（状态与按钮可用性 `uiState.ts`、界面偏好 `preferences.ts`、首次使用引导 `guide.ts`） |
| `src/shared/` | 前后端共用的接口约定、中文判定（`chineseText.ts`） |
| `tests/unit/` | 单元测试（Vitest） |
| `tests/integration/` | 针对真实 `dev` 依赖实例的集成测试（语音令牌、流式识别、流式翻译） |
| `tests/e2e/` | Playwright + Chromium 假麦克风（TTS 合成的英语 WAV）的端到端测试 |
| `Dockerfile` | 多阶段构建，运行用户 `10001`，端口 `8080` |

## 配置（环境变量）

| 变量 | 说明 |
| --- | --- |
| `AIDH_DEP_SPEECH_ENDPOINT`、`AIDH_DEP_SPEECH_STT_HOST`、`AIDH_DEP_SPEECH_REGION`、`AIDH_DEP_SPEECH_AUTH_MODE` | 语音依赖（平台注入）；组织策略已关闭该服务的密钥认证，`AUTH_MODE` 只接受 `platform-identity`（托管身份），配置为 `credential` 或其他值时启动报 `config_invalid` 并以退出码 1 结束；不读取 `AIDH_DEP_SPEECH_KEY` |
| `AIDH_DEP_CHAT_MODEL_ENDPOINT`、`AIDH_DEP_CHAT_MODEL_DEPLOYMENT`、`AIDH_DEP_CHAT_MODEL_AUTH_MODE` | 大模型依赖（平台注入），同上：只接受 `platform-identity`，不读取 `AIDH_DEP_CHAT_MODEL_KEY` |
| `AIDH_DEP_GLOSSARY_STORE_ENDPOINT`、`AIDH_DEP_GLOSSARY_STORE_ACCOUNT`、`AIDH_DEP_GLOSSARY_STORE_CONTAINER`、`AIDH_DEP_GLOSSARY_STORE_AUTH_MODE`、`AIDH_DEP_GLOSSARY_STORE_KEY` | 术语表存储依赖（Azure Blob，平台注入）；`AUTH_MODE` 为 `credential` 时需要 `KEY`，为 `platform-identity` 时使用托管身份；整份术语表是容器中的一个 JSON 文档 `glossary.json` |
| `PORT` | 监听端口，默认 `8080` |
| `LOG_LEVEL` | 默认 `info` |
| `CANDIDATE_LANGUAGES` | 连续语言识别候选语言，默认 `en-US,zh-CN,ja-JP,ko-KR`（1～10 项） |
| `SEGMENTATION_SILENCE_MS` | 断句静音阈值，默认 `800`（300～2000） |
| `TRUSTED_PROXY_HOPS` | 可信代理跳数（限流取网关追加的客户端地址），默认 `1`（0～3） |

配置缺失或不合法时进程以 `event=config_invalid` 退出，日志只列出变量名，不输出取值。语音与模型服务只用托管身份（Microsoft Entra 令牌，作用域 `https://cognitiveservices.azure.com/.default`；语音服务以它向 STS 换取短时语音令牌）；术语表存储的密钥或托管身份只在服务端使用；浏览器只拿到短时语音令牌。

## 界面（v1 产品化，设计依据见 `.ai-delivery/features/002-v1/design.md`）

- 顶部控制区：输入方式（麦克风 / 系统声音，默认麦克风）、“开始”/“停止”、当前状态、“字幕显示”（点击弹出面板，内含“字号”与“行距”两组选项，面板始终位于视口内）、“弹出字幕小窗”、“使用引导”。宽度 ≥ 1100 px 时控制区占顶部一行左右，字幕区占据其余全部高度；更窄时控件自动换行、页面整体纵向滚动，始终无横向滚动。
- 五种状态，文字、图标与颜色两两不同：未开始 ○、正在启动… ◔、正在听 ●（脉动）、已停止 ■、出错 ⚠。启动中与正在听时只有“停止”可用、输入方式不可切换；其余状态只有“开始”可用。
- 字幕区：深色背景，定稿字幕为白色；临时字幕为浅灰、左侧虚线并以“…”结尾，被中断的句子为斜体。字号 4 档：小 24 px / 中 32 px（默认）/ 大 40 px / 特大 52 px。行距 3 档：紧凑（行高 1.4、上下内边距 2 px、相邻字幕间距 0）/ 标准（默认，行高 1.5、4 px、6 px，与交付前相同）/ 宽松（行高 1.8、4 px、14 px），由 `data-caption-spacing` 与 CSS 变量 `--caption-line-height`、`--caption-pad-y`、`--caption-gap` 控制。字号与行距在运行中切换都不会中断。新字幕到达时如果正停留在底部则自动滚动；向上翻看时不会被拉回，并显示“回到最新字幕 ↓”。
- 首次打开自动显示中文“使用引导”（Esc 或“知道了”关闭），之后不再自动出现，可随时点“使用引导”重新打开。
- 系统声音：选“系统声音”后点“开始”，浏览器弹出共享窗口（`getDisplayMedia`，只使用其中的音频轨道；浏览器附带的低帧率视频轨道从不被读取、显示、上传或保存，与音频轨道一起保留到停止或共享结束时才结束，以便感知“共享已结束”），翻译电脑正在播放的声音，原声照常播放（`suppressLocalAudioPlayback: false`）。选中时显示平台相关的操作说明与支持列表（`supportMatrix.ts`）：Windows 上的 Chrome / Edge 可共享整个屏幕并勾选“同时分享系统音频”或共享标签页；macOS 与 Linux 上的 Chrome / Edge 可靠的方式是共享标签页并勾选“同时分享标签页中的音频”（macOS 共享整个屏幕能否带上系统声音取决于系统与浏览器版本，Linux 共享整个屏幕通常采集不到声音）；Firefox、Safari 与移动端浏览器不支持（说明原因，“开始”不可用，麦克风照常可用）。取消共享、所选内容没有声音、被拒绝、共享中途结束（如关闭被共享的标签页）都会停止翻译并显示对应的中文说明（`messages.ts`）；停止时立即结束共享。翻译请求携带 `inputSource`（`microphone`/`system`），只用于日志统计。
- 导出字幕（设计依据见 `.ai-delivery/features/009-v1/design.md`）：字幕区上方工具条中的“导出字幕”把本页出现过的中文定稿字幕按页面顺序保存为本地 UTF-8 文本文件 `字幕-YYYYMMDD-HHMMSS.txt`（首行 `导出日期：YYYY-MM-DD`、一行空行，之后每行 `HH:MM:SS 【原文语言】字幕文字`，没能翻译的句子为 `HH:MM:SS 【原文语言】【这句没能翻译】原文：识别原文`）。原文语言（Feature 015）取这句话请求定稿翻译时用的识别语言，按语言代码第一个 `-` 之前的部分写成“英语”“中文”“日语”“韩语”（地区变体不区分），其他语言写语言代码原样（如 `【fr-FR】`），识别没有给出语言时写“【语言未识别】”，该句照常导出；页面与字幕小窗不显示原文语言（`CaptionTranscript` 只记录、不转发给显示）。不含临时字幕、“此句未能翻译成中文”提示与识别原文；任何状态下只要已有中文定稿字幕即可导出，没有时按钮不可用并在旁边说明原因。文件在浏览器内生成（`captionTranscript.ts`、`exportText.ts`、`download.ts`），不经过服务端，也不写入浏览器存储；刷新或关闭页面后清空。
- 字幕小窗：控制区“弹出字幕小窗”用 Document Picture-in-Picture（`documentPictureInPicture.requestWindow`，Chrome / Edge 116+）打开一个悬浮小窗（`pip.ts`），显示当前状态与字幕；字幕管线只有一份，`MirroredCaptionView`（`mirroredCaptionView.ts`）把每次变更先写主页面、再写小窗，两处内容与顺序一致，切换字号与行距同时作用于小窗（小窗内不放调整控件）。打开后按钮变为“关闭字幕小窗”；关闭小窗（按钮或小窗自身的关闭）不影响采集，主页面继续更新，再次弹出会复制当前全部字幕。小窗中不放任何音视频元素，也不请求任何接口。按是否存在 `documentPictureInPicture` 判断支持；浏览器不支持（如 Safari，或不在安全上下文中）时按钮不可用并在旁边用中文说明原因。小窗能否在全屏视频或会议软件之上保持可见由浏览器保证，自动化测试无法证明（设计 DD-101），需在 Windows 上的 Chrome / Edge 中人工试用确认。
- 团队术语表（设计依据见 `.ai-delivery/features/010-v1/plan.md`）：顶栏“术语表”从右侧打开面板（不离开页面、不影响识别），可查看、查找、新增、修改、删除术语（原文 → 中文译法，各 1～100 个字符，最多 500 条，原文不区分大小写不可重复），无需登录。术语表全团队只有一份，保存在服务端（`GET /api/glossary`、`POST /api/glossary/terms`、`PUT`/`DELETE /api/glossary/terms/:id`），浏览器不缓存。每个翻译请求开始时服务端读取最新术语表（带 ETag 的条件读取），只把本句命中的术语（拉丁字母整词、不区分大小写，长者优先；汉字、假名、谚文按连续文字）写进提示词，因此保存后新出现的字幕立即按新译法翻译，已显示的字幕不变；中文发言不套用术语表；术语表读不到时照常翻译。点“开始”时全部原文作为语音识别短语列表（`PhraseListGrammar`），从下一次“开始”起按最新术语表设置。
- 浏览器 `localStorage` 只保存三项界面偏好：`rtmt.guideSeen`（`1`）、`rtmt.captionSize`（`s`/`m`/`l`/`xl`）与 `rtmt.captionSpacing`（`compact`/`normal`/`loose`，无法识别的值按标准显示）；不保存任何字幕或发言内容，存储不可用时退回默认值。

## 开发者命令

```bash
npm ci                              # 安装依赖
npm run lint && npm run typecheck   # 静态检查
npm run build                       # 构建到 dist/
npm test                            # 单元测试
npm run test:integration            # 集成测试：真实 dev 依赖实例（需 AIDH_DEP_* 变量）
npm run test:e2e                    # 构建后用 Playwright 运行端到端测试（需 AIDH_DEP_* 变量）
npm run test:functional             # 运行全部端到端用例（tests/e2e/*.spec.ts，不构建）；设置 AIDH_SERVICE_WEB_URL 时对着该地址运行（不启动本地服务）
npm run test:load                   # 构建后运行负载验收 ML-1（tests/e2e/*.load.ts，约 17 分钟，真实服务）
```

对着已部署的环境运行端到端用例用 `scripts/e2e-run.sh`（自带独立的检出副本、`npm ci`、`TMPDIR` 与虚拟屏幕）：`AIDH_SERVICE_WEB_URL=<地址> bash scripts/e2e-run.sh <屏幕号> <playwright 参数…>`；可选环境变量 `E2E_CONFIG` 选择 Playwright 配置（默认 `playwright.functional.config.ts`，取值须为仓库根目录下存在的 `playwright[.<名称>].config.ts`，否则退出码 2），例如负载验收：`E2E_CONFIG=playwright.load.config.ts bash scripts/e2e-run.sh 211 tests/e2e/meetingLoad.load.ts`。

术语表端到端用例与集成测试使用真实存储：集成测试只读写自己的 `it-<uuid>.json` 并在结束时删除；端到端用例只创建保留原文（`Apollo`、`Helix`、`Kubernetes`、`Zephyr`、`GLTEST-` 前缀）并在前后清理，GL-01（空表）先备份再恢复整份术语表，GL-04（500 条上限）只补足并删除自己补的条目。

本地运行：`npm run build && node dist/server/main.js`，访问 `http://localhost:8080`（localhost 为安全上下文，可使用麦克风）。

端到端测试说明：`npm run test:e2e` 在 `xvfb-run`（虚拟屏幕 1920×1080）下以有界面（headed）Chromium 运行，`workers: 1` 串行执行（各用例共用依赖实例的并发与配额）；本机需安装 `xvfb`。服务端在本机端口 `18180+` 启动构建产物，服务端输出写入 `test-results/server-logs/`（用于检查日志不含客户内容）；浏览器使用完整版 Chromium（`channel: 'chromium'`，headless shell 不支持假音频采集），以 `--use-fake-device-for-media-stream --use-file-for-fake-audio-capture` 把 TTS 合成的英语 WAV 作为麦克风输入。测试素材见 `tests/fixtures/sentences.en.json`（`meeting` 组为 6 句会议发言，附参考译文、关键要素与唯一锚点，用于流式临时字幕、含义一致与多句不重不漏的测试）。TTS 按句合成后拼接（前导静音 1 秒、句间 2 秒、末尾 4 秒），WAV 与每句起止时间（`.json`）缓存在系统临时目录；TTS 用托管身份取得的 Entra 令牌，以 `Authorization: Bearer` 直接调用语音资源自定义子域（`AIDH_DEP_SPEECH_ENDPOINT`）的 `/tts/cognitiveservices/v1`，不经 STS，不需要密钥。假麦克风会循环播放 WAV，因此“字幕条数恰好等于句数”的断言在末尾静音之后、循环重放第一句之前进行。

系统声音验收在 `tests/e2e/system.spec.ts`（IQA-101～112、114～117）：每个 worker 用 Playwright 路由打开一个标题为 `RTMT-player-<worker 序号>` 的“播放器”标签页（`tests/support/player.ts`），播放 TTS 合成的 `multi` 组素材；Chromium 以 `--auto-select-tab-capture-source-by-title=…` 自动选中该标签页并共享其音频，同时假麦克风播放 `interference` 组（干扰句，用于验证只翻译所选来源）。取消共享用不存在的标题让共享窗口停留，再由 `tests/support/xkey.py`（Python 3 + `libX11`/`libXtst`，通过 XTest 发送 Esc）关闭；“共享内容没有声音”用 `--auto-select-desktop-capture-source=Entire screen`。默认设备模拟为 Windows Chrome，与 Linux 相关的断言用 `test.use({ userAgent })` 覆盖。IQA-109 需要 Playwright Firefox（`npx playwright install firefox`）；Playwright Firefox 中 Speech SDK 的 AudioWorklet（blob 脚本）被 CSP `script-src 'self'` 拦截，麦克风识别停在“正在启动…”，该用例只验证改回麦克风后可以发起采集（既有限制，v1 端到端测试只覆盖 Chromium）；同一用例也验证 IQA-123（“弹出字幕小窗”不可用并显示原因）。注意 Playwright 自带的 Firefox 159 在安全上下文（如 `http://localhost`）中已提供 Document Picture-in-Picture，该用例在页面脚本运行前移除这个 API 来模拟不支持的浏览器。

字幕小窗验收在 `tests/e2e/pip.spec.ts`（IQA-122）：麦克风与系统声音两种模式下运行中点击“弹出字幕小窗”，经 `documentPictureInPicture.window` 读取小窗文档；仪表脚本（`tests/e2e/fixtures.ts`）在主页面或小窗字幕每次变化时同时记录两处列表，断言逐次一致；另验证字号与状态同步、关闭后主页面继续更新、再次弹出内容一致、小窗无媒体元素且不含凭据。不判定“悬浮在全屏之上”（DD-101）。

界面验收在 `tests/e2e/ui.spec.ts`（IQA-118～121：五种状态、字幕样式与 4 档字号、首次引导、5 种窗口尺寸 × 4 种状态的布局；测量辅助见 `tests/e2e/ui.ts`），截图与测量 JSON 写入各用例的 `test-results/` 输出目录。用例默认通过初始化脚本标记“已看过引导”，`test.use({ guideSeen: false })` 可模拟首次打开。

逐句定稿与字幕区跟随（Feature 011）在 `tests/e2e/captionFlow.spec.ts`（FIN-1～FIN-4，麦克风 / 系统声音 × 窄窗口 900×600 / 宽窗口 1280×600，`meeting` 素材、特大字号，走真实服务）：6 句都在说完后 30 秒内定稿、结束 30 秒后没有临时字幕；停在底部时每次字幕变化后最新一条都在“字幕区 ∩ 视口”内完整可见；用滚轮往上翻不被拉回并出现“回到最新字幕 ↓”；运行中和停止后都能翻看到第一句；字幕小窗（FIN-1、FIN-2）与导出文件的定稿字幕与主页面一致。麦克风用例让假麦克风只播放一遍素材（`--use-file-for-fake-audio-capture=<WAV>%noloop`）。单独运行：`npm run build && xvfb-run -a --server-args="-screen 0 1920x1080x24" npx playwright test tests/e2e/captionFlow.spec.ts`（约 6 分钟）。

翻译失败的句子留在字幕区（Feature 012）在 `tests/e2e/failedCaption.spec.ts`（FAIL-1～FAIL-5，`meeting` 素材，走真实服务）：`tests/e2e/translationOverride.ts` 的规则 `{ kind: 'final', sentence: N, attempt: 'all', action: 'error', code }` 只让第 N 句的每个定稿请求（含重试、重译）返回 NDJSON `error` 行，其余请求都走真实服务；`upstream_unavailable` 造“首次失败、自动重试也失败”，`upstream_rejected` 造“直接拒绝”。FAIL-1（麦克风，900×600、特大字号）：失败句在前后两条中文定稿之间，显示“⚠ 这句没能翻译”与该句识别原文、无中文，状态一直“正在听”，非中文句仍为“（此句未能翻译成中文）”；小窗（失败后打开）与主页面一致；观感（0.75 倍字号、左侧双线、原文颜色、标签不折行、无横向滚动）；停止后往回翻能看到；导出含 `HH:MM:SS 【这句没能翻译】原文：…` 一行、不含提示条目。FAIL-2 系统声音（小窗先打开、正在听时导出），FAIL-3 直接拒绝，FAIL-4 连续 3 句失败进入“出错”，FAIL-5 只有失败句时也能导出。单独运行：`npm run build && xvfb-run -a --server-args="-screen 0 1920x1080x24" npx playwright test tests/e2e/failedCaption.spec.ts`（约 7 分钟）。

“只显示中文”类检查遇到没能翻译的句子（Feature 013）：`chinese-only`、`non-chinese`、`streaming`、`captionFlow` 4 个文件中“字幕区只显示中文 / 不出现原文”与句数、顺序、含义检查改由 `tests/e2e/captionVerdict.ts` 统一判定（单元测试 `tests/unit/captionVerdict.test.ts`）。页面标明为失败句的条目（`data-status="failed"` 且带“⚠ 这句没能翻译”标签）显示的原文不算违规，并按“中文定稿 + 失败句 = 句数、顺序不变”计句数；一次运行最多 1 句，用例专门在考的句子（IQA-303/304 第 2 句、IQA-305/307 第 2～4 句、IQA-306 唯一一句、IQA-312 第 1 句、streaming 第 1 句）不得是失败句；失败句前的临时译文、未标明的原文、中文定稿与提示条目照旧检查；captionFlow 与 streaming 中失败句须在讲完后 30 秒内进入失败状态且之后不变，captionFlow 的导出按页面比对（失败句为 `【这句没能翻译】原文：…` 一行）。判定结果是只含规则名、计数与位置的违规记录，断言信息不含字幕与原文。等待改为 `tests/e2e/captionRows.ts` 的 `waitForSettledCaptions`（中文定稿或失败句）。核验用例 TOL-1～TOL-6 只让指定句的定稿请求失败（`attempt: 'all'`、`upstream_unavailable`），其余走真实服务：TOL-1 韩语第 3 句（小窗）、TOL-3 会议第 4 句、TOL-5 会议第 3 句（同 FIN-1 流程）、TOL-6 IQA-303 流程加第 4 句时检查通过；TOL-2 日语第 2、5 句时恰好报出“失败句过多”，TOL-4 会议第 1 句时恰好报出“在考的句子没能翻译”。单独运行：`npm run build && xvfb-run -a --server-args="-screen 0 1920x1080x24" npx playwright test tests/e2e/chinese-only.spec.ts tests/e2e/streaming.spec.ts tests/e2e/captionFlow.spec.ts tests/e2e/non-chinese.spec.ts -g "TOL-"`（约 8 分钟）。

导出字幕标明原文语言（Feature 015）在 `tests/e2e/exportLanguage.spec.ts`（LANG-1、LANG-2，走真实服务）：素材 `mix-languages`（`tests/fixtures/sentences.mix.json`，英语、日语、韩语、中文各一句，每句用该语言的 TTS 声音合成；开头静音 3 秒、句间 3 秒，`tests/support/tts.ts` 支持逐句 `speakers` 与按句组的 `leadingSilenceMs`），假麦克风只播放一遍、先打开字幕小窗。LANG-1：导出恰好 4 行，语言依次为英语、日语、韩语、中文，且每行语言等于该句定稿翻译请求的 `sourceLanguage`（`translationOverride.ts` 记录）；去掉语言标注后与页面一致、时刻不倒序、导出不发请求、文件名格式不变，再导出一次内容相同；导出前后主页面与小窗的 DOM 逐字相同、都不出现语言标注。LANG-2：第 2 句（日语）的定稿请求全部失败，导出该行为 `【日语】【这句没能翻译】原文：<页面上的识别原文>`。导出文件解析与测试侧语言名称对照表在 `tests/e2e/exportLines.ts`（其他导出相关用例共用，英语素材断言每行 `【英语】`）。“语言未识别”与四种以外的语言由单元测试证明（`tests/unit/exportText.test.ts`、`captionTranscript.test.ts`、`captionPipeline.test.ts`）；语言切换时的识别由集成测试 `speechRecognition.int.test.ts` 的混合语言用例验证。单独运行：`npm run build && xvfb-run -a --server-args="-screen 0 1920x1080x24" npx playwright test tests/e2e/exportLanguage.spec.ts`（约 1.5 分钟）。

字幕小窗窄窗口跟随（Feature 012，TD-1102 的回归保护）在 `tests/e2e/pipNarrow.spec.ts`（PIPN-1）：Playwright 会把浏览器上下文的视口模拟套到小窗页面上（小窗因此与主窗口同尺寸、走宽布局），用例在开始前对小窗页面 `setViewportSize(560×260)`，恢复应用请求的默认尺寸并断言命中窄窗口媒体查询；默认字号“中”播放 6 句，每次小窗字幕变化后检查最新一条在“`.pip-scroll` ∩ 小窗视口”内完整可见；最后在小窗中注入 `contain: none` 确认同一检查能发现回退（只检验检查手段）。单独运行：`npm run build && xvfb-run -a --server-args="-screen 0 1920x1080x24" npx playwright test tests/e2e/pipNarrow.spec.ts`（约 1.5 分钟）。

测试环境中的全量端到端（`docs/deployment.json` 的 `fullEndToEndCommands`）分 4 条命令，由平台同时执行，都经 `scripts/e2e-run.sh <虚拟屏幕起始编号> <Playwright 参数…>` 运行（只对 `AIDH_SERVICE_WEB_URL` 指定的已部署环境运行；脚本在自己的临时副本中 `npm ci`、使用自己的 `TMPDIR` 与虚拟屏幕，结果复制回 `test-results/e2e-run-<编号>/`，因此多条命令可以同时运行）：

| 编号 | 覆盖的文件 | 大致用时 |
| --- | --- | --- |
| E2E-1（111） | `stall` | 约 20 分钟 |
| E2E-2（121） | `captionFlow`、`system`、`chinese-only`、`pip`、`stop`、`microphone`、`isolation` | 约 16 分钟（估计） |
| E2E-3（131） | `glossary.panel`、`glossary.sync`、`glossary.translate`、`captionSpacing`、`exportCaptions`、`non-chinese`、`ui`、`captions`、`streaming`、`topbar` | 约 16 分钟（估计） |
| E2E-4（141） | `failedCaption`、`pipNarrow`、`startFailure`、`exportLanguage` | 约 16 分钟（估计） |

新增端到端用例文件时，要把它写进其中一条命令（三个 `glossary.*` 文件改同一份共享术语表，须留在同一条命令中）；`tests/unit/e2eCommands.test.ts`（`npm test`）检查每个 `tests/e2e/*.spec.ts` 恰好出现在一条命令中、命令不带 `-g` 等筛选参数。本机模拟：`npm run build && PORT=8099 npm start` 后，`AIDH_SERVICE_WEB_URL=http://localhost:8099 bash scripts/e2e-run.sh 151 tests/e2e/captionFlow.spec.ts`。

只显示中文的验收（第 3 版）：

- `tests/e2e/chinese-only.spec.ts`（IQA-301、302）：韩语、日语的 `drama` 素材各运行 3 次，走真实服务。素材见 `tests/fixtures/sentences.ko.json` 和 `sentences.ja.json`，TTS 声音分别为 `ko-KR-SunHiNeural` 和 `ja-JP-NanamiNeural`。韩语第 1 次运行打开字幕小窗。
- `tests/e2e/non-chinese.spec.ts`（IQA-303～307、312）：受控触发。`tests/e2e/translationOverride.ts` 用初始化脚本包装页面的 `window.fetch`，只把指定句子的首次定稿、重译或第 n 个临时翻译替换为谚文流，或者延迟转发；其余请求都走真实服务。生产代码没有任何测试开关。
- 已知限制：上下文启用 Playwright 路由（系统声音的播放器标签页）后，字幕小窗的样式表在测试中不生效，所以提示样式与小窗一致性的用例（IQA-305/307）用麦克风输入。
- 集成测试 `tests/integration/translationChinese.int.test.ts`（TD-311）：向真实模型发送韩语、日语句子（含片段和误标为 zh-CN 的句子），只统计非中文的条数。

语音识别停滞检测（IR-003，设计见 `.ai-delivery/features/007-v1/design.md`）：

- 行为：仅系统声音模式。运行中由 `src/web/stallWatchdog.ts` 每秒检查一次（另在混音 AudioContext 状态变化时立即检查），出现以下任一情况即结束本次运行，页面与字幕小窗显示“出错”，提示“翻译已中断：语音识别已停止输出结果……”，已有字幕保留，可直接点击“开始”重新共享：识别会话意外结束；混音链路中断（AudioContext 不在运行，或送给识别器的混音输出轨道已结束，静音时同样检测）；混音有声音（RMS ≥ −50 dBFS）累计 30 秒仍没有任何识别结果（静音暂停计时、不清零）。停止、共享结束、翻译不可用等既有结束路径不变，结束后不会再出现停滞提示。麦克风模式不启用该检测。
- 测试：单元测试见 `tests/unit/stallWatchdog.test.ts`、`tests/unit/displayAudio.test.ts`（`npm test`）。端到端测试见 `tests/e2e/stall.spec.ts`，走真实服务，故障在浏览器中注入，生产代码没有测试开关：`tests/e2e/speechStall.ts` 包装 `WebSocket`，按需截住语音服务（`AIDH_DEP_SPEECH_STT_HOST`）的下行消息来模拟识别器静默停止；同一文件记录页面创建的混音 AudioContext 及其输出轨道，`breakAudioChain` 用来挂起、关闭它或停止输出轨道（AC-2）；`tests/e2e/translationOverride.ts` 的 `TRANSLATION_FAILURE_SCRIPT` 在运行中让接下来若干句的定稿翻译返回 `upstream_rejected` 或 `upstream_unavailable`（AC-7）。单独运行：`npm run build && xvfb-run -a --server-args="-screen 0 1920x1080x24" npx playwright test tests/e2e/stall.spec.ts -g "AC-2"`（约 1.5 分钟；`-g "AC-7"` 约 4 分钟；整个文件约 18 分钟，含 5 分钟不误报用例）。

## 对外部服务的连接（Feature 014）

- 服务端到语音令牌服务（STS）、翻译服务、术语表存储与身份认证服务的连接由进程内唯一的 `src/server/upstream/connections.ts` 管理：STS 与翻译服务各用一个 undici `Pool`，术语表存储（`BlobServiceClient` 的 `agent`）与身份认证服务（`DefaultAzureCredential` 的 `agent`）各用一个 keep-alive `https.Agent`。每个外部服务每个实例最多 128 个连接（`MAX_CONNECTIONS_PER_UPSTREAM`），空闲连接保留供之后的请求复用；超过上限的请求在池内等待，等待时间计入该请求原有的时限（翻译临时 10 秒、定稿 20 秒，STS 单次 10 秒，术语表读取 5 秒），超时按原有规则处理。服务装配在 `src/server/services.ts`（`main.ts` 与集成测试共用）。
- 浏览器中途中止翻译请求（例如一句话定稿时中止它的临时翻译）时，服务端照旧立即记一条 `client_aborted` 并停止写回，但不再中止上游响应，而是在后台读完丢弃（以原时限为界），连接回池；`[DONE]` 之后最多再读 500 ms 等响应结束，不立即取消。这样每句话不必新建 TCP+TLS 连接。
- 每 60 秒按外部服务各写一行 `{"event":"upstream_connections","upstream":"<speech-sts|chat-model|glossary-store|identity>","connections":<当时已建立的连接数>}`（语音与模型服务只用托管身份，所以 `identity` 一项始终出现）。部署声明的错误日志规则 `upstream-connections-over-cap` 在连接数超过 128 时报告。
- 注意：生产镜像是 Node 22，全局 `fetch` 用 HTTP/1.1；Node 26 起全局 `fetch` 与 Azure 协商 HTTP/2，因此集成测试 IT-1（`tests/integration/connectionReuse.int.test.ts`）把测试进程的全局分发器设为与 Node 22 相同的 HTTP/1.1，以复现生产行为。

点“开始”后的开始阶段（Feature 014）：从拿到麦克风或共享起最多 30 秒（`src/web/startPhase.ts`）。识别会话只有在语音 SDK 报告 `sessionStarted` 后才算建立。期间服务端回复失败（如取不到语音令牌的 502）、识别连接被明确报告失败时立即进入“出错”；没有响应或识别会话迟迟建立不起来时满 30 秒进入“出错”。两种情况都提示“连不上服务，暂时无法开始翻译。请稍后再点击“开始”重试。”；被按客户端限流拒绝（429）时提示“请求过于频繁，请稍候再点击“开始”。”。都会释放麦克风或共享，“开始”重新可用，不自动重试；超时后才到的结果不改变状态。“正在启动…”期间点“停止”仍回到“已停止”。会议进行中翻译连不上时的处理（“翻译已中断，请稍后重新开始。”）不变。

## 日志

日志为 JSON 行（pino），只输出白名单字段，取值逐项校验，不合格的字段直接丢弃；从不记录识别原文、译文、令牌或密钥。

字段：`event`、`reqId`、`method`、`route`、`status`、`durationMs`、`kind`、`textLength`、`deltaCount`、`ttfbMs`、`reasoningTokens`、`upstream`（含 `glossary-store`）、`upstreamStatus`、`errorCode`、`authMode`、`sourceLanguage`、`inputSource`（`microphone`/`system`）、`glossaryTerms`（本次翻译命中的术语条数）、`glossaryMissed`（定稿译文中未原样出现的命中译法条数）、`connections`（`upstream_connections` 事件中的连接数，非负整数；`upstream` 在该事件中可为 `identity`），以及下述例外字段。术语的原文与译法从不写入日志。

**白名单例外（相对设计 TD-009 新增，理由如下）：**

| 字段 | 取值约束 | 理由 |
| --- | --- | --- |
| `model` | `^[A-Za-z0-9._:-]{1,64}$` | 记录模型服务实际返回的模型名（如 `gpt-5.1-2025-11-13`），作为 AC-07“使用指定模型”的运行证据；不含客户内容 |
| `errorClass` | `^[A-Za-z][A-Za-z0-9_]{0,63}$` | 未处理异常只记录异常类名，便于排障，不记录异常消息（消息可能含上游返回内容） |
| `configKeys` | `^[A-Z0-9_]+(,[A-Z0-9_]+)*$` | `config_invalid` 时列出缺失/不合法的变量名，不含取值 |

## 模型说明

客户倾向的 `gpt-sol-6.1` 在测试环境新建部署时被 Azure 以 `DeploymentModelNotSupported` 拒绝，按设计 TD-016 改用 `gpt-5.1`（支持 `reasoning_effort: "none"`，`usage` 中 `reasoning_tokens` 为 0）。集成测试会核对实际模型名与推理令牌数。

## 待人工确认的事项

以下事项由技术方案提出、随设计确认决定（见设计“开放决策”），实现未替人选择：是否仅部署测试环境、依赖 IaC 资源清单。认证方式已由 Feature 016 决定：语音与模型服务只用托管身份（组织策略已关闭其密钥认证），术语表存储仍支持两种方式。
