# 系统现状：realtime-meeting-translation（会议实时中文字幕）

> 本文件只记录仓库代码中已有的事实，每条注明出处（仓库相对路径）。对应代码版本：交付 DLV-20261213-B40AC76B8E96（第 16 号 Feature“语音与模型服务改用托管身份访问”）分支发布后的状态；该交付让语音（speech）与模型（chat-model）两个依赖只用托管身份（Microsoft Entra 令牌）访问——服务端配置只接受 `platform-identity`（见 §5.2）、鉴权模块去掉密钥方式（见 §3.1）、两份 IaC 关闭密钥认证且不再输出密钥、依赖声明去掉 `KEY` 与 `TTS_HOST` 且 speech 的托管身份角色改为 “Cognitive Services User”（见 §5.1）、探测脚本只走托管身份（见 §3.4）、测试语音合成改用 Entra 令牌直接调用自定义子域（见 §11）——页面、接口与日志字段不变；术语表存储（glossary-store）的认证方式不变（出处：本交付相对基线的改动涉及 `src/server/config.ts`、`src/server/auth/azureAuth.ts`、`infra/speech/main.tf`、`infra/chat-model/main.tf`、`infra/probes/speech.sh`、`infra/probes/chat-model.sh`、`docs/dependencies.json`、`README.md`、`tests/`）。此前交付 DLV-20261210-529E37C3473C（第 15 号 Feature）引入的导出原文语言见 §8.7，DLV-20261204-EA398C270CF1（第 14 号 Feature）引入的连接池与开始阶段时限见 §5.3、§8.1。

## 1. 系统概览

- 形态：单个 Web 服务 `web`，同时提供浏览器页面（静态文件）、两个 POST 接口（语音令牌、流式翻译）和术语表接口（`/api/glossary`）；浏览器经 Azure Speech SDK 直接连接语音服务做流式识别，服务端签发短时语音令牌、代理大模型流式翻译，并在 Azure Blob 存储中读写全团队共用的一份术语表（出处：`src/server/http/app.ts`、`src/server/http/glossaryRoutes.ts`、`src/server/glossary/store.ts`、`src/web/recognition.ts`、`docs/deployment.json`）。
- 服务端到外部服务（语音令牌 STS、翻译模型、术语表存储、身份认证服务）的连接由进程内唯一的一组连接池复用，每个外部服务最多 128 个连接，每分钟按外部服务记录一次连接数（见 §5.3）（出处：`src/server/upstream/connections.ts`、`src/server/upstream/connectionReport.ts`、`src/server/services.ts`）。
- 用户可见能力：选择输入方式（麦克风 / 系统声音）→“开始”→ 识别外语发言 → 显示临时与定稿中文字幕；“停止”立即释放采集；可调字号与行距；可弹出字幕小窗；定稿翻译失败（重试也失败或被直接拒绝）的句子留在原位置，显示识别原文并标明“这句没能翻译”；可把本页出现过的中文定稿字幕与没能翻译的句子（原文）导出为本地文本文件，每句标明识别判定的原文语言；首次打开显示使用引导；顶栏“术语表”打开侧面板，无需登录即可查看、查找、新增、修改、删除团队术语（原文 → 中文译法），翻译时按本句命中的术语译出，点“开始”时全部原文作为识别短语列表（出处：`src/web/index.html`、`src/web/main.ts`、`src/web/glossaryPanel.ts`、`src/server/http/app.ts`）。
- 状态与存储：服务端没有数据库，唯一保存的业务数据是术语表——Blob 容器中的一个 JSON 文档 `glossary.json`（见 §7.3）；字幕只保存在当前页面内存（DOM 与导出用的 `CaptionTranscript` 记录）中，刷新即清空；导出文件在浏览器内生成，不经过服务端（见 §8.7）；浏览器本地只保存三项界面偏好（见 §7.2），术语表不在浏览器中缓存（出处：`src/web/glossaryClient.ts` 请求均带 `cache: 'no-store'`、`src/web/captionView.ts`、`src/web/preferences.ts`、`src/web/index.html` 引导说明“字幕只显示在当前页面，刷新或关闭页面后即清空”）。

## 2. 技术栈和版本

| 项 | 现状 | 出处 |
| --- | --- | --- |
| 语言 | TypeScript（`typescript` ^6.0.3），ESM（`"type": "module"`） | `package.json` |
| 服务端运行时 | Node.js ≥ 22；容器基础镜像 `node:22-bookworm-slim` | `package.json` `engines`、`Dockerfile` |
| Web 框架 | `fastify` ^5.12.8，静态文件 `@fastify/static` ^10.1.12 | `package.json`、`src/server/http/app.ts` |
| 日志 | `pino` ^10.4.0（JSON 行，白名单字段） | `package.json`、`src/server/logger.ts` |
| 云身份 | `@azure/identity` ^4.14.1（`DefaultAzureCredential`，按需动态导入；进程内只有一个实例 `sharedDefaultCredential`，翻译、令牌与术语表存储（`platform-identity` 模式时）共用；语音与模型服务只经它认证（Feature 016）；经 `configureIdentityAgent` 设置后以 `{ agent }` 选项使用共享的 keep-alive `https.Agent` 连接身份认证服务） | `package.json`、`src/server/auth/azureAuth.ts`、`src/server/services.ts` |
| 服务端 HTTP 客户端 | `undici` ^7.30.3（锁定 7.30.3）：语音 STS 与翻译模型各一个 `Pool`，经 undici `fetch` 的 `dispatcher` 发请求 | `package.json`、`package-lock.json`、`src/server/upstream/connections.ts` |
| 术语表存储客户端 | `@azure/storage-blob` ^12.34.0（锁定 12.34.0）：`BlobServiceClient`，`credential` 模式用 `StorageSharedKeyCredential`，`platform-identity` 模式用共享的 `DefaultAzureCredential`；SDK 重试 `maxTries: 2`；生产装配时传入共享的 keep-alive `https.Agent`（`agent` 选项） | `package.json`、`package-lock.json`、`src/server/glossary/store.ts`、`src/server/services.ts` |
| 语音识别（浏览器） | `microsoft-cognitiveservices-speech-sdk` ^1.53.0 | `package.json`、`src/web/recognition.ts` |
| 浏览器端 | 原生 DOM，无前端框架；esbuild 打包为 IIFE，目标 `chrome120`、`edge120` | `scripts/build.mjs` |
| 构建 | `esbuild` ^0.28.2：服务端打包到 `dist/server/main.js`（`target: node22`，`packages: external`）；浏览器端 `dist/web/app.js`、`dist/web/sdk-timer-worker.js`，并复制 `index.html`、`styles.css` | `scripts/build.mjs` |
| 静态检查 | `eslint` ^10.15.0、`typescript-eslint` ^8.73.0；两个 tsconfig（服务端 `tsconfig.json`、浏览器端 `tsconfig.web.json`） | `package.json`、`eslint.config.js` |
| 测试 | `vitest` ^5.1.1（单元、集成）；`@playwright/test` 1.65.1（端到端，headed Chromium + Xvfb） | `package.json`、`vitest.config.ts`、`vitest.integration.config.ts`、`playwright.config.ts` |

## 3. 模块结构

### 3.1 服务端 `src/server/`

| 模块 | 职责 | 出处 |
| --- | --- | --- |
| `main.ts` | 进程入口：加载配置（失败记 `config_invalid` 后退出码 1）、创建日志、经 `createServices` 组装令牌服务、翻译器、术语表服务与外部连接、监听 `0.0.0.0:PORT`，启动后开始每分钟的连接数记录（`startConnectionReport`）；`SIGTERM`/`SIGINT` 优雅关闭（停止连接数记录，应用关闭后关闭全部连接池），宽限 10 秒；`uncaughtException` 记 fatal 后退出；`unhandledRejection` 交给 `handleUnhandledRejection`；静态根目录默认 `dist/web`，可由 `WEB_ROOT` 覆盖 | `src/server/main.ts` |
| `services.ts` | `createServices(config, { glossaryBlobName? })`：生产装配，`main.ts` 与集成测试辅助 `tests/support/realApp.ts` 共用；创建 `createUpstreamConnections`（任一依赖为 `platform-identity` 时 `identityInUse`；语音与模型服务只能是 `platform-identity`，所以实际上始终为 true），`configureIdentityAgent` 设身份认证连接，令牌服务与翻译器的 `fetch` 取 `connections.fetchFor('speech-sts' / 'chat-model')`，术语表存储的 `agent` 取 `connections.agentFor('glossary-store')`；返回 `tokenService`、`translator`、`glossary`、`connections` | `src/server/services.ts`、`src/server/main.ts`、`tests/support/realApp.ts` |
| `upstream/connections.ts` | `createUpstreamConnections`：进程内对外部服务的连接（见 §5.3）；`fetchFor` 返回绑定该服务 `Pool` 的 fetch（只接受该源的 URL，否则抛 `TypeError`），`agentFor` 返回 keep-alive `https.Agent`，`counts()` 返回各服务当前已建立的连接数（`identity` 只在 `identityInUse` 时列出），`close()` 销毁全部 Agent 与 Pool；常量 `MAX_CONNECTIONS_PER_UPSTREAM = 128` | `src/server/upstream/connections.ts` |
| `upstream/connectionReport.ts` | `startConnectionReport(logger, connections, intervalMs = 60000)`：每隔 `intervalMs` 对每个外部服务记一条 info 日志 `upstream_connections`（字段按 `upstream`、`connections` 顺序传入，部署声明的告警规则依赖这一顺序），计时器 `unref`，返回停止函数 | `src/server/upstream/connectionReport.ts` |
| `config.ts` | 读取并校验环境变量（见 §5.2），只在 `ConfigError.problems` 中列出变量名；认证配置类型分两种：`IdentityAuthConfig`（只有 `{ mode: 'platform-identity' }`，语音与模型服务用，由 `identityOnlyAuth` 读取）与 `AuthConfig`（`credential` 带 `key`，或 `IdentityAuthConfig`，只有术语表存储用）（Feature 016 TD-1601） | `src/server/config.ts` |
| `http/app.ts` | Fastify 应用：安全响应头、同源校验（POST 用 `isSameOrigin`，GET 用 `isSameOriginRead`）、限流、`/healthz`、`/api/speech-token`、`/api/translations`（翻译前先取本句命中的术语）、注册术语表路由、静态文件、统一错误处理 | `src/server/http/app.ts` |
| `http/glossaryRoutes.ts` | 术语表四个接口（见 §6）：同源守卫、读写分别限流、Schema 校验、业务结果到 HTTP 状态码的映射、存储失败记 `upstream_error` 并返回 502 | `src/server/http/glossaryRoutes.ts` |
| `glossary/store.ts` | `GlossaryStore` 的 Blob 实现 `createBlobGlossaryStore`：整份术语表读写容器中的 blob（默认 `glossary.json`）；读取用 `If-None-Match` 条件重验证内存缓存（304 用缓存、404 视为空表），读取超时 5 秒，并发读取合并；写入带 `If-Match`（已有 ETag）或 `If-None-Match: *`（文档尚不存在），412/409 抛 `GlossaryConflictError`；文档结构校验失败视为读取失败（`internal_error`），不会被覆盖；错误 `GlossaryStoreError` 只带错误码与上游状态码 | `src/server/glossary/store.ts` |
| `glossary/service.ts` | `createGlossaryService`：`list`、`create`、`update`、`remove`、`matchFor`；进程内写操作串行，ETag 冲突时重读重试，最多 3 次（随机退避 20～100 ms × 次数），仍冲突返回 `upstream_unavailable`；接口读写时限 5 秒；`matchFor` 在每次翻译前读最新术语表（时限 1.5 秒），按 ETag 缓存编译好的匹配器，中文发言不匹配 | `src/server/glossary/service.ts` |
| `glossary/matcher.ts` | `compileMatcher`：按码点字典树做“最左最长”匹配，NFC 规范化并转小写比较；首/尾为空格分词文字的字母或数字时要求整词边界（汉字、假名、谚文相邻视为词界），首/尾为汉字、假名、谚文时按连续文字匹配；每条术语每句只返回一次，按首次出现顺序 | `src/server/glossary/matcher.ts` |
| `http/rateLimit.ts` | 按客户端地址的令牌桶限流，键用进程内随机盐哈希，不保存原始地址 | `src/server/http/rateLimit.ts` |
| `speech/tokenService.ts` | 向语音资源 STS `/sts/v1.0/issueToken` 换取令牌；缓存 240 秒、并发请求合并、失败重试 1 次（间隔 300 ms）、单次超时 10 秒；生产装配时请求经 STS 连接池发出（`fetch` 选项） | `src/server/speech/tokenService.ts`、`src/server/services.ts` |
| `translation/translator.ts` | 调用 `/openai/v1/chat/completions` 流式翻译（SSE 解析）、构造提示词（有命中术语时追加术语说明与 `<glossary>` 块）、映射上游错误；定稿且有命中术语时统计输出中未原样出现的译法条数 `glossaryMissed`；`isChineseSource` 判定中文发言；超时：临时 10 秒、定稿 20 秒（只有超时中止上游请求；客户端中止时立即返回 `client_aborted`，上游响应在后台读完丢弃，以超时为界）；`sseData` 在 `[DONE]` 等提前结束后最多再读 500 ms（`EARLY_STOP_DRAIN_MS`）等响应结束，仍未结束才取消响应体；生产装配时请求经翻译模型连接池发出（`fetch` 选项） | `src/server/translation/translator.ts`、`src/server/services.ts` |
| `auth/azureAuth.ts` | 语音 STS 与翻译模型请求的鉴权头：只有托管身份一种（`speechAuth`、`chatAuth` 接受 `IdentityAuthConfig`，都返回 `identityAuth()`：`DefaultAzureCredential`，作用域 `COGNITIVE_SERVICES_SCOPE` = `https://cognitiveservices.azure.com/.default`，`Authorization: Bearer <Entra 令牌>`）；原密钥方式（`staticHeaderAuth`、`Ocp-Apim-Subscription-Key` / `api-key` 头）已删除（Feature 016 TD-1602）；`configureIdentityAgent(agent)` 须在首次 `sharedDefaultCredential()` 之前调用，未调用时凭据使用自身默认连接 | `src/server/auth/azureAuth.ts` |
| `clientAbort.ts` | 判定客户端中止类错误（`AbortError`、`ABORT_ERR`、`ERR_STREAM_PREMATURE_CLOSE`、`ERR_STREAM_DESTROYED`）；此类未处理拒绝记 warn 不退出，其余记 fatal 并退出 | `src/server/clientAbort.ts` |
| `errors.ts` | `UpstreamError`：只带上游名与状态码，不带上游消息 | `src/server/errors.ts` |
| `logger.ts` | pino 封装与字段白名单（见 §9.2） | `src/server/logger.ts` |

### 3.2 共享 `src/shared/`

| 模块 | 职责 | 出处 |
| --- | --- | --- |
| `contracts.ts` | 前后端共用的接口类型与常量（语言代码格式、文本最大 2000 字符、请求体最大 8 KiB、`InputSource`、NDJSON 行类型、错误码，含术语表的 `invalid_term`、`duplicate_source`、`glossary_full`、`term_not_found`） | `src/shared/contracts.ts` |
| `glossary.ts` | 术语表共用类型与规则：`GlossaryTerm`（`id`、`source`、`target`）、上限常量（500 条、每项 100 个字符、Schema 粗上限 400）、术语 id 格式（UUID v4）、`trimTermText`（去首尾空白）、`countChars`（按字素簇计数）、`sourceKey`（去首尾空白、NFC、转小写）、`checkTermInput`（空值与超长检查） | `src/shared/glossary.ts` |
| `chineseText.ts` | 中文判定：至少含一个汉字，且字母只能是汉字、拉丁、注音或通用（Common）字符（`isChineseTranslation`、`containsForbiddenScript`） | `src/shared/chineseText.ts` |

### 3.3 浏览器端 `src/web/`

| 模块 | 职责 | 出处 |
| --- | --- | --- |
| `index.html` | 页面结构：顶栏控制区、提示条、字幕区（含“导出字幕”工具条）、系统声音说明栏、术语表侧面板与其删除确认 / 放弃修改对话框和提示条（toast）、使用引导对话框 | `src/web/index.html` |
| `main.ts` | 页面装配：状态切换、开始/停止流程、令牌刷新、字号与行距的应用和保存、“字幕显示”弹出面板定位、输入方式切换、“导出字幕”按钮的可用状态与点击导出；开始时与取语音令牌并行读取术语表原文作为识别短语；开始阶段 30 秒时限与开始失败的分类提示（见 §8.1）；初始化术语表面板 | `src/web/main.ts` |
| `captionPipeline.ts` | 字幕状态机：临时/定稿翻译请求、节流、重试、中文判定与重译、提示条目；定稿翻译失败的句子经 `markFailed` 标为 `failed` 并保留（不再移除）；段变为 `final` 或 `failed` 时调用 `setStatus(id, status, seg.sourceLanguage)`，把请求定稿翻译时用的识别语言一并传给视图链（只供导出记录，渲染视图忽略，Feature 015 TD-1502） | `src/web/captionPipeline.ts` |
| `captionView.ts` | `DomCaptionView`：只用 `textContent` 写字幕；`setFailed` 把该条换成标签“⚠ 这句没能翻译”（`.caption-failed-label`，“⚠”对读屏隐藏）加识别原文（`.caption-failed-source`，有语言代码时设 `lang`）；停留在底部时自动跟随，否则显示“回到最新字幕 ↓” | `src/web/captionView.ts` |
| `captionTranscript.ts` | `CaptionTranscript`：包装 `CaptionView`，每次调用先转发给内层视图再记录；只在内存中按段 id 顺序记下中文定稿字幕与没能翻译的句子（`id`、`kind`、`text`、`finalizedAt`，有语言时另记 `sourceLanguage`），提示条目、被移除与被中断的字幕不记录；`setStatus` 收到的原文语言只记录，转发给内层视图时不带该参数（Feature 015 TD-1502、FR-009）；新增记录时通知监听者 | `src/web/captionTranscript.ts` |
| `exportText.ts` | 导出文件文本 `formatExport`（每行时刻后加原文语言标注 `【语言】`，没能翻译的句子再加前缀 `【这句没能翻译】原文：`）、原文语言写法 `exportLanguageLabel`（见 §8.7，Feature 015 TD-1503）与文件名 `exportFileName`（本地时间） | `src/web/exportText.ts` |
| `download.ts` | `downloadText`：用 `Blob`（`text/plain;charset=utf-8`）+ `URL.createObjectURL` + 隐藏 `<a download>` 触发本地下载，随后移除链接并在下一轮事件循环释放 URL | `src/web/download.ts` |
| `mirroredCaptionView.ts` | `MirroredCaptionView`：每次变更（含 `setFailed`）先写主页面、再写字幕小窗；小窗写入异常时断开小窗 | `src/web/mirroredCaptionView.ts` |
| `pip.ts` | `CaptionWindow`：Document Picture-in-Picture 字幕小窗（560×260），同步状态、字号与行距 | `src/web/pip.ts` |
| `preferences.ts` | 界面偏好读写（`localStorage`），存储异常时退回默认值 | `src/web/preferences.ts` |
| `recognition.ts` | 打开麦克风、获取语音令牌（`SpeechTokenError.kind`：429 为 `throttled`，网络失败与其他非 2xx 为 `unreachable`）、Speech SDK 连续识别会话（有短语时加 `PhraseListGrammar`）；`session.start()` 只在 SDK 报告 `sessionStarted` 后完成，开始期间出现错误取消、会话停止、`startContinuousRecognitionAsync` 失败或会话被释放时以 `RecognitionStartError`（只带错误码）拒绝，这些事件不再转给 `onFailure` / `onSessionEnded`；连接挂起时不结束（由调用方的时限兜底） | `src/web/recognition.ts` |
| `startPhase.ts` | 开始阶段时限 `START_DEADLINE_MS = 30000`；`classifyStartFailure`：`kind` 为 `throttled` 的 `SpeechTokenError` 为 `start-throttled`，其余错误为 `start-unreachable` | `src/web/startPhase.ts` |
| `glossaryClient.ts` | 术语表接口调用（`fetchGlossary`、`createTerm`、`updateTerm`、`deleteTerm`，均 `credentials: 'same-origin'`、`cache: 'no-store'`），把响应映射为 `ok`/`invalid`/`duplicate`/`full`/`not-found`/`unavailable`；`phrasesForStart` 读取全部原文（3 秒超时，失败返回空数组） | `src/web/glossaryClient.ts` |
| `glossaryModel.ts` | 术语表面板的纯逻辑：按原文排序（不区分大小写、数字按数值）、按原文或译法查找、条数文案、提交前的字段检查（空、超长、原文重复）、长度显示、保存 / 删除后的提示文案、未保存判定 | `src/web/glossaryModel.ts` |
| `glossaryPanel.ts` | `GlossaryPanel` 侧面板：打开时读取最新术语表、列表 / 读取中 / 读取失败三种视图、行内新增与修改、删除确认、未保存时关闭先确认、提示条 5 秒；只用 `textContent` / `value` 渲染；不改变运行状态 | `src/web/glossaryPanel.ts` |
| `audioSource.ts`、`displayAudio.ts` | 输入采集抽象；系统声音经 `getDisplayMedia` 获取并混音，提供链路健康与音量监测 | `src/web/audioSource.ts`、`src/web/displayAudio.ts` |
| `stallWatchdog.ts` | 系统声音模式的识别停滞检测 | `src/web/stallWatchdog.ts` |
| `sdkTimers.ts`、`sdkTimerWorker.ts` | 把 Speech SDK 的计时器改走同源 Worker `/sdk-timer-worker.js`（页面 CSP 拦截 SDK 自带的 `data:` Worker），Worker 不可用时退回主线程计时器 | `src/web/sdkTimers.ts`、`src/web/sdkTimerWorker.ts` |
| `translateClient.ts` | 调用 `/api/translations` 并解析 NDJSON；`withInputSource` 给请求附加输入方式 | `src/web/translateClient.ts` |
| `support.ts`、`supportMatrix.ts` | 平台与能力识别（系统声音仅在提供 `getDisplayMedia`、User-Agent Client Hints 为非移动端且品牌为 Chromium / Google Chrome / Microsoft Edge 时判为支持；字幕小窗按是否存在 `documentPictureInPicture` 判断）；渲染系统声音支持列表 | `src/web/support.ts`、`src/web/supportMatrix.ts` |
| `uiState.ts` | 各状态的按钮可用性、状态图标、“接近底部”判定（阈值 48 px） | `src/web/uiState.ts` |
| `messages.ts` | 状态名与全部中文提示文案（术语表面板文案集中在 `GLOSSARY_MESSAGES`；失败句标签 `FAILED_CAPTION_LABEL`“这句没能翻译”、导出前缀 `EXPORT_FAILED_PREFIX`“【这句没能翻译】原文：”；导出原文语言名称表 `EXPORT_LANGUAGE_NAMES`（`en` 英语、`zh` 中文、`ja` 日语、`ko` 韩语，冻结对象）与未识别写法 `EXPORT_LANGUAGE_UNKNOWN`“语言未识别”；开始失败提示 `startUnreachable`、`startThrottled`，见 §8.1） | `src/web/messages.ts` |
| `guide.ts` | 首次使用引导：未看过时自动打开；以“知道了”或 Esc 关闭都记为已看过 | `src/web/guide.ts` |
| `styles.css` | 全部样式，同时供主页面和字幕小窗使用 | `src/web/styles.css`、`src/web/pip.ts` |

### 3.4 其他目录

| 路径 | 内容 | 出处 |
| --- | --- | --- |
| `infra/speech/`、`infra/chat-model/` | 两个依赖的 Terraform（azurerm ≥ 4、< 5），只在平台注入的资源组中创建 `azurerm_cognitive_account`（模型另有 `azurerm_cognitive_deployment`）；两个账户都是 `local_auth_enabled = false`（密钥认证关闭，Feature 016 TD-1606），不输出密钥：speech 输出 `endpointHost`、`sttHost` 等（不再有 `ttsHost`、`key`），chat-model 输出 `endpointHost`、`deploymentName` 等（不再有 `key`） | `infra/speech/main.tf`、`infra/chat-model/main.tf`、`tests/unit/keylessDeclarations.test.ts` |
| `infra/glossary-store/` | 术语表存储的 Terraform（azurerm ≥ 4.9.0、< 5.0.0，另用 `random`）：在平台注入的资源组中创建 `azurerm_storage_account`（名称 `rtmtgls<后缀><4 位随机>`，StorageV2、Standard LRS、TLS 1.2、仅 HTTPS、禁止公开 blob、保留账户密钥认证）与私有容器 `glossary`；输出 `resourceId`、`blobHost`（`<主机>:443`）、`accountName`、`containerName`、`key`（sensitive） | `infra/glossary-store/main.tf` |
| `infra/probes/` | 依赖探测脚本 `speech.sh`、`chat-model.sh`、`glossary-store.sh`（后者写入、读回并删除临时 blob `aidh-probe-*.txt`，不碰 `glossary.json`）。`speech.sh`、`chat-model.sh` 只用托管身份：`AUTH_MODE` 未设置时默认 `platform-identity`，其他取值（含 `credential`）不发请求、在结果中写“auth mode not supported: only platform-identity is accepted”（不回显取值），不读取任何 `_KEY` 变量（Feature 016 TD-1605）；`speech.sh` 按应用的路径判定：Entra 令牌 → STS `issueToken`（返回 200 时各约束证据都写明这一点）→ 短时语音令牌 → 实时识别 WebSocket；STS 拒绝时只取响应中的错误码，并用 Entra 令牌直接对区域主机 `universal/v2`（带 `Ocp-Apim-Custom-Domain-Name`）做一次诊断握手，诊断结果只写进证据、不使约束满足（TD-1612） | `docs/dependencies.json`、`infra/probes/glossary-store.sh`、`infra/probes/speech.sh`、`infra/probes/chat-model.sh` |
| `scripts/` | `build.mjs`（构建）、`e2e-run.sh`（在独立副本中对已部署环境运行端到端用例，可用 `E2E_CONFIG` 选择 Playwright 配置，见 §4） | `scripts/` |
| `docs/` | `dependencies.json`（依赖声明）、`deployment.json`（部署声明，含全量端到端命令 `fullEndToEndCommands`）、`verification/`（历史验证记录） | `docs/` |
| `tests/` | `unit/`、`integration/`、`e2e/`、`fixtures/`（英、日、韩测试句，含术语表用例的 `glossary`、`glossary-short` 句组；混合语言句组 `sentences.mix.json` 的 `languages`，即 `mix-languages`）、`support/`（测试辅助，含内存术语表存储 `memoryGlossaryStore.ts`、测试 blob 辅助 `glossaryBlob.ts`、按 `/proc` 统计进程连接数的 `socketCount.ts`、用 `createServices` 装配真实服务的 `realApp.ts`） | 仓库目录、`tests/e2e/globalSetup.ts`、`tests/support/tts.ts` |

## 4. 命令

| 命令 | 作用 | 出处 |
| --- | --- | --- |
| `npm ci` | 安装依赖 | `README.md` |
| `npm run lint` | `eslint .` | `package.json` |
| `npm run typecheck` | `tsc --noEmit -p tsconfig.json && tsc --noEmit -p tsconfig.web.json` | `package.json` |
| `npm run build` | `node scripts/build.mjs`，先清空再输出到 `dist/` | `package.json`、`scripts/build.mjs` |
| `npm start` | `node dist/server/main.js` | `package.json` |
| `npm test` | 单元测试：`tests/unit/**/*.test.ts`，Node 环境，单测超时 10 秒 | `package.json`、`vitest.config.ts` |
| `npm run test:integration` | 集成测试：`tests/integration/**/*.test.ts`，针对真实依赖实例（需 `AIDH_DEP_*` 变量），文件串行，超时 120 秒 | `package.json`、`vitest.integration.config.ts` |
| `npm run test:e2e` | 先构建，再在 `xvfb-run`（1920×1080×24）下运行 Playwright；`workers: 1`、不重试、单用例超时 150 秒、`locale: zh-CN` | `package.json`、`playwright.config.ts` |
| `npm run test:functional` | 不构建，在 `xvfb-run` 下以 `playwright.functional.config.ts` 运行（继承 `playwright.config.ts`，`testMatch: '**/*.spec.ts'`，即 `tests/e2e` 下全部用例）；设置 `AIDH_SERVICE_WEB_URL` 时对着该地址运行、不启动本地服务、不读服务端日志 | `package.json`、`playwright.functional.config.ts`、`tests/e2e/fixtures.ts`、`tests/e2e/globalSetup.ts` |
| `npm run test:load` | 先构建，再在 `xvfb-run`（1920×1080×24）下以 `playwright.load.config.ts` 运行（继承 `playwright.config.ts`，`testMatch: '**/*.load.ts'`，单用例超时 30 分钟），即负载验收 ML-1（`tests/e2e/meetingLoad.load.ts`，真实服务） | `package.json`、`playwright.load.config.ts`、`README.md` |
| `bash scripts/e2e-run.sh <虚拟屏幕编号> <Playwright 参数…>` | 只对 `AIDH_SERVICE_WEB_URL` 指定的已部署环境运行（未设置时退出码 2）：把仓库（不含 `node_modules`、`dist`、`test-results`、`playwright-report`、`.git`）复制到临时目录，在其中 `npm ci`，以自己的 `TMPDIR` 和 `xvfb-run -a -n <编号>`（1920×1080×24）运行 `npx playwright test -c <配置> <参数…>`，结果复制回 `test-results/e2e-run-<编号>/`，退出码取 Playwright 的退出码；多条命令可同时运行；配置取环境变量 `E2E_CONFIG`，默认 `playwright.functional.config.ts`，取值须匹配 `playwright[.<小写字母>].config.ts` 且在仓库根目录存在，否则退出码 2（例：`E2E_CONFIG=playwright.load.config.ts bash scripts/e2e-run.sh 211 tests/e2e/meetingLoad.load.ts`） | `scripts/e2e-run.sh`、`README.md` |

- 全量端到端（`docs/deployment.json` `fullEndToEndCommands`）分 4 条经 `scripts/e2e-run.sh` 运行、互不依赖的命令：`111`：`stall`；`121`：`captionFlow`、`system`、`chinese-only`、`pip`、`stop`、`microphone`、`isolation`；`131`：`glossary.panel`、`glossary.sync`、`glossary.translate`、`captionSpacing`、`exportCaptions`、`non-chinese`、`ui`、`captions`、`streaming`、`topbar`；`141`：`failedCaption`、`pipNarrow`、`startFailure`、`exportLanguage`（出处：`docs/deployment.json`、`README.md`）。负载用例 `*.load.ts` 不在全量命令中（出处：`playwright.load.config.ts` 文件注释、`docs/deployment.json`）。`tests/unit/e2eCommands.test.ts` 检查每个 `tests/e2e/*.spec.ts` 恰好出现在一条命令中、不列不存在的文件、每条命令以 `bash scripts/e2e-run.sh <编号>` 开头且编号互不相同、命令数 1～10、不带 `-g`/`--grep`/`--grep-invert`/`--last-failed`/`--only-changed` 筛选参数（出处：`tests/unit/e2eCommands.test.ts`）。

## 5. 外部依赖和配置

### 5.1 外部依赖（声明于 `docs/dependencies.json`，schemaVersion 3）

| 名称 | 类型 | 用途 | 接入字段（变量名 `AIDH_DEP_<依赖>_<字段>`） | 出处 |
| --- | --- | --- | --- | --- |
| `speech` | `azure-ai-foundry-speech` | 浏览器经 Speech SDK 做实时连续识别与连续语言自动识别；服务端以托管身份向 STS 换取语音令牌；测试用同一资源的语音合成（经自定义子域，以 Entra 令牌认证）合成英、韩、日素材，以及依次说英语、日语、韩语、中文的混合语言素材（验证导出中每句的原文语言） | `ENDPOINT`（自定义子域：STS 与测试用语音合成）、`STT_HOST`、`REGION`；不再有 `TTS_HOST`、`KEY`（Feature 016 TD-1613） | `docs/dependencies.json` |
| `chat-model` | `azure-ai-foundry-chat-model` | 服务端流式 Chat Completions 翻译成简体中文，`reasoning_effort: "none"` | `ENDPOINT`、`DEPLOYMENT`；不再有 `KEY`（Feature 016） | `docs/dependencies.json`、`src/server/translation/translator.ts` |
| `glossary-store` | `azure-storage-blob` | 团队共用术语表的长期保存：整份术语表是所配置容器中的一个 JSON 文档 `glossary.json`，写入带 ETag 条件，每次翻译开始时条件读取最新版本 | `ENDPOINT`、`ACCOUNT`、`CONTAINER`、`KEY`（`KEY` 为 secret，仅 `credential` 模式） | `docs/dependencies.json`、`src/server/glossary/store.ts` |

- 三个依赖均声明 `realInstance` dev、test 为 true，形态 `cloud`，IaC 分别为 `infra/speech`、`infra/chat-model`、`infra/glossary-store`，探测脚本 `infra/probes/speech.sh`、`infra/probes/chat-model.sh`、`infra/probes/glossary-store.sh`；托管身份角色（`identityAccess`，范围均为各自资源 `resourceId`）分别为 “Cognitive Services User”（Feature 016 起由 “Cognitive Services Speech User” 改为此角色：后者的 Entra 令牌被 STS `issueToken` 以 401 PermissionDenied 拒绝，技术负责人在编码计划 D-1 中选定此角色，范围只限这一个语音账户）、“Cognitive Services OpenAI User”、“Storage Blob Data Contributor”；`secrets` 为空数组（出处：`docs/dependencies.json`、`tests/unit/keylessDeclarations.test.ts`）。
- `speech`、`chat-model` 的推荐说明写明认证只用 `platform-identity`（组织安全策略已关闭其密钥认证，应用配置为 `credential` 时拒绝启动，准备依赖时 dev 与 test 都须选择 `platform-identity`）；接入字段由 IaC 输出映射：speech `ENDPOINT` ← `endpointHost`、`STT_HOST` ← `sttHost`、`REGION` ← `region`，chat-model `ENDPOINT` ← `endpointHost`、`DEPLOYMENT` ← `deploymentName`，均不含 `KEY`（出处：`docs/dependencies.json` `recommendation.reason`、`cloud.connection`）。
- `glossary-store` 的接入字段由 IaC 输出映射：`ENDPOINT` ← `blobHost`、`ACCOUNT` ← `accountName`、`CONTAINER` ← `containerName`、`KEY` ← `key`（出处：`docs/dependencies.json` `cloud.connection`、`infra/glossary-store/main.tf`）。
- `speech`、`chat-model`：应用不在依赖资源中创建或保存数据，共享实例无需隔离脚本；`glossary-store`：应用只读写所配置容器中的 `glossary.json`，同一容器被多个环境或项目共用时会看到并修改同一份术语表，共享同一存储账户时每个使用方须使用自己的容器（出处：`docs/dependencies.json` `sharing`）。

### 5.2 运行时配置（环境变量）

| 变量 | 规则 | 出处 |
| --- | --- | --- |
| `AIDH_DEP_SPEECH_ENDPOINT`、`AIDH_DEP_SPEECH_STT_HOST` | 必填，`主机[:端口]` 格式；`:443` 被去掉；STS 基址为 `https://<ENDPOINT>`，识别端点为 `wss://<STT_HOST>/speech/universal/v2` | `src/server/config.ts` |
| `AIDH_DEP_SPEECH_REGION` | 必填 | `src/server/config.ts` |
| `AIDH_DEP_SPEECH_AUTH_MODE`、`AIDH_DEP_CHAT_MODEL_AUTH_MODE` | 必填，只接受 `platform-identity`；`credential` 或其他取值为配置不合法（`config_invalid`，退出码 1）；`AIDH_DEP_SPEECH_KEY`、`AIDH_DEP_CHAT_MODEL_KEY` 不读取，设置了也不使用（Feature 016 `identityOnlyAuth`） | `src/server/config.ts`、`tests/unit/config.test.ts`、`tests/integration/managedIdentity.int.test.ts` MI-6 |
| `AIDH_DEP_CHAT_MODEL_ENDPOINT` | 必填，`主机[:端口]` 格式，基址 `https://<ENDPOINT>` | `src/server/config.ts` |
| `AIDH_DEP_CHAT_MODEL_DEPLOYMENT` | 必填，作为请求的 `model` 字段 | `src/server/config.ts`、`src/server/translation/translator.ts` |
| `AIDH_DEP_GLOSSARY_STORE_ENDPOINT` | 必填，`主机[:端口]` 格式，`:443` 被去掉，Blob 服务基址 `https://<ENDPOINT>` | `src/server/config.ts`、`src/server/glossary/store.ts` |
| `AIDH_DEP_GLOSSARY_STORE_ACCOUNT` | 必填，3～24 位小写字母与数字（`credential` 模式的 SharedKey 签名使用） | `src/server/config.ts`、`src/server/glossary/store.ts` |
| `AIDH_DEP_GLOSSARY_STORE_CONTAINER` | 必填，容器名格式（小写字母、数字、连字符，3～63 位，首尾为字母或数字，不含连续 `--`） | `src/server/config.ts` |
| `AIDH_DEP_GLOSSARY_STORE_AUTH_MODE`、`AIDH_DEP_GLOSSARY_STORE_KEY` | 必填，`credential` 或 `platform-identity`，`credential` 时 `KEY`（账户密钥）必填；是唯一仍接受密钥的依赖（Feature 016 未改） | `src/server/config.ts` |
| `PORT` | 整数 1～65535，默认 8080 | `src/server/config.ts` |
| `LOG_LEVEL` | `fatal`/`error`/`warn`/`info`/`debug`/`trace`/`silent`，默认 `info` | `src/server/config.ts` |
| `CANDIDATE_LANGUAGES` | 逗号分隔 1～10 个语言代码，默认 `en-US,zh-CN,ja-JP,ko-KR` | `src/server/config.ts` |
| `SEGMENTATION_SILENCE_MS` | 整数 300～2000，默认 800 | `src/server/config.ts` |
| `TRUSTED_PROXY_HOPS` | 整数 0～3，默认 1；只信任最右侧 N 个 `X-Forwarded-*` 条目 | `src/server/config.ts`、`src/server/http/app.ts` |
| `WEB_ROOT` | 可选，静态文件根目录 | `src/server/main.ts` |

- 配置不合法时抛出 `ConfigError`，进程记 `config_invalid`（`configKeys` 只含变量名）并以退出码 1 结束（出处：`src/server/config.ts`、`src/server/main.ts`）。
- 浏览器端没有运行时配置项，所需参数（识别端点、候选语言、断句静音、令牌刷新间隔）都来自 `/api/speech-token` 的响应，术语表与识别短语来自 `/api/glossary`（出处：`src/web/recognition.ts`、`src/web/main.ts`、`src/server/http/app.ts`）。

### 5.3 服务端到外部服务的连接

| 外部服务（日志 `upstream`） | 连接方式 | 出处 |
| --- | --- | --- |
| 语音令牌 STS（`speech-sts`） | undici `Pool`（源为 `config.speech.stsBaseUrl`），`connections: 128`、`keepAliveTimeout` 60 秒、`keepAliveMaxTimeout` 600 秒；令牌服务经 `fetchFor('speech-sts')` 发请求 | `src/server/upstream/connections.ts`、`src/server/services.ts` |
| 翻译模型（`chat-model`） | undici `Pool`（源为 `config.chat.baseUrl`），参数同上；翻译器经 `fetchFor('chat-model')` 发请求 | `src/server/upstream/connections.ts`、`src/server/services.ts` |
| 术语表存储（`glossary-store`） | keep-alive `https.Agent`（`keepAlive: true`，`maxSockets`、`maxTotalSockets`、`maxFreeSockets` 均为 128，`scheduling: 'lifo'`），作为 `BlobServiceClient` 的 `agent` | `src/server/upstream/connections.ts` `keepAliveAgentOptions`、`src/server/glossary/store.ts` |
| 身份认证服务（`identity`） | 同上的 keep-alive `https.Agent`，作为 `DefaultAzureCredential` 的 `agent` | `src/server/upstream/connections.ts`、`src/server/auth/azureAuth.ts` |

- 上限 `MAX_CONNECTIONS_PER_UPSTREAM = 128` 是每个服务实例、每个外部服务的连接数；空闲连接保留供后续请求复用；超过上限的请求在池 / Agent 内等待，没有单独的等待时限，等待时间计入各请求原有的时限（翻译临时 10 秒、定稿 20 秒，STS 单次 10 秒，术语表读取 5 秒）（出处：`src/server/upstream/connections.ts` 文件注释、`README.md`“对外部服务的连接（Feature 014）”）。
- 连接数记录：`counts()` 对 Pool 取 `stats.connected`，对 Agent 取 `sockets` 与 `freeSockets` 合计（使用中加空闲）；每 60 秒每个外部服务记一条 `upstream_connections`（`identity` 只在有依赖使用 `platform-identity` 时出现；Feature 016 起语音与模型服务只用 `platform-identity`，因此 `identity` 一项始终出现）（出处：`README.md`“对外部服务的连接”、`src/server/upstream/connections.ts` `agentConnectionCount`、`src/server/upstream/connectionReport.ts`、`src/server/services.ts`）。
- 连接没有新增的运行时配置项（上限、保活时间均为代码常量）（出处：`src/server/upstream/connections.ts`、`src/server/config.ts`）。
- 浏览器到语音服务的识别连接不经过服务端，不在上述连接池内（出处：`src/web/recognition.ts`）。

## 6. 接口

所有响应带安全头：CSP（`default-src 'self'`；`script-src 'self'`；`style-src 'self'`；`img-src 'self' data:`；`connect-src 'self' wss://<STT_HOST> https://<STT_HOST>`；`frame-ancestors 'none'`；`base-uri 'none'`；`form-action 'none'`）、`Permissions-Policy: microphone=(self), display-capture=(self)`、`Referrer-Policy: no-referrer`、`X-Content-Type-Options: nosniff`、`X-Frame-Options: DENY`（出处：`src/server/http/app.ts` `securityHeaders`）。

| 接口 | 行为 | 出处 |
| --- | --- | --- |
| `GET /healthz` | `{ "status": "ok" }`，`Cache-Control: no-store` | `src/server/http/app.ts` |
| `POST /api/speech-token` | 同源校验 → 限流（每客户端每分钟 120）→ 返回 `SpeechTokenResponse`：`token`、`sttEndpoint`、`candidateLanguages`、`segmentationSilenceMs`、`refreshAfterSeconds`（240）；STS 失败返回 502 `upstream_unavailable` | `src/server/http/app.ts`、`src/shared/contracts.ts` |
| `POST /api/translations` | 同源校验 → JSON Schema 校验（`kind`: `partial`/`final`；`text` 1～2000 字符且含非空白；可选 `sourceLanguage`、`inputSource`（`microphone`/`system`）、`retranslate`（布尔）；不允许其他字段）→ `partial` 带 `retranslate: true` 返回 400 → 限流（临时每分钟 2400、定稿每分钟 1200）→ 200 `application/x-ndjson`，逐行 `{"type":"delta","text"}`，以 `{"type":"done"}` 或 `{"type":"error","code"}` 结束；调用模型前先 `glossary.matchFor` 取本句命中的术语（见下文） | `src/server/http/app.ts`、`src/shared/contracts.ts` |
| `GET /api/glossary` | 同源校验（`isSameOriginRead`）→ 限流（每客户端每分钟 600）→ 200 `{ terms, maxTerms: 500, maxChars: 100 }`，`terms` 为 `{ id, source, target }` 数组（存储中的顺序），`Cache-Control: no-store`；存储失败 502 `upstream_unavailable` | `src/server/http/glossaryRoutes.ts`、`src/shared/glossary.ts` |
| `POST /api/glossary/terms` | 同源校验 → 请求体 `{ source, target }`（均为字符串、各 ≤ 400 码点、不允许其他字段）→ 写限流 → 去首尾空白后检查：空或超过 100 个字符 400 `{ error: "invalid_term", problems: [{ field, reason: "empty"/"too_long", length? }] }`；已满 500 条 409 `{ error: "glossary_full", terms }`；原文重复（`sourceKey` 相同）409 `{ error: "duplicate_source", conflictId, terms }`；成功 201 `{ term, terms }`（新 id 为 `randomUUID()`，追加到末尾） | `src/server/http/glossaryRoutes.ts`、`src/server/glossary/service.ts` |
| `PUT /api/glossary/terms/:id` | 同源校验 → `id` 须为 UUID v4 小写格式 → 请求体同上 → 写限流 → 同样的空值 / 超长 / 重复（排除自身）检查；`id` 不存在 404 `{ error: "term_not_found", terms }`；成功 200 `{ term, terms }`（内容未变时不写存储） | `src/server/http/glossaryRoutes.ts`、`src/server/glossary/service.ts` |
| `DELETE /api/glossary/terms/:id` | 同源校验 → `id` 格式校验 → 写限流 → 不存在 404 `{ error: "term_not_found", terms }`；成功 200 `{ terms }` | `src/server/http/glossaryRoutes.ts`、`src/server/glossary/service.ts` |
| 静态文件 | `@fastify/static`，`index.html` 为首页，`Cache-Control: no-cache`，ETag，拒绝点文件；只提供 `dist/web` 下的 `index.html`、`app.js`、`sdk-timer-worker.js`、`styles.css` | `src/server/http/app.ts`、`scripts/build.mjs` |

- 同源校验：POST/PUT/DELETE 用 `isSameOrigin`——`Sec-Fetch-Site` 存在时必须为 `same-origin`，且 `Origin` 必须存在并与请求主机一致；`GET /api/glossary` 用 `isSameOriginRead`——`Sec-Fetch-Site` 存在时必须为 `same-origin`，`Origin` 可缺省、出现时须一致，无 `Sec-Fetch-Site` 时按 `isSameOrigin`；不通过时 403 `forbidden_origin`（出处：`src/server/http/app.ts` `isSameOrigin`、`isSameOriginRead`）。
- 术语表接口没有登录或口令；术语表写接口（新增、修改、删除合计）限流每客户端每分钟 1200；`GET` 成功响应以及新增、修改、删除的成功与业务错误（`invalid_term` 等）响应带 `Cache-Control: no-store`（出处：`src/server/http/glossaryRoutes.ts`、`src/server/http/app.ts` `DEFAULT_LIMITS`）。
- 错误响应体：`{ "error": <ApiErrorCode> }`，取值 `invalid_request`、`forbidden_origin`、`payload_too_large`（请求体超过 8 KiB）、`rate_limited`（带 `Retry-After`）、`upstream_unavailable`、`not_found`、`internal_error`，以及术语表的 `invalid_term`、`duplicate_source`、`glossary_full`、`term_not_found`（附带字段见上表）（出处：`src/server/http/glossaryRoutes.ts`、`src/shared/contracts.ts`、`src/server/http/app.ts`）。
- NDJSON 错误行 `code` 取值：`upstream_unavailable`、`upstream_throttled`（上游 429）、`upstream_rejected`（内容过滤）、`timeout`（出处：`src/shared/contracts.ts`、`src/server/translation/translator.ts`）。
- 上游模型请求：`stream: true`、`stream_options.include_usage: true`、`reasoning_effort: "none"`、`max_completion_tokens: 512`；原文放在 `<source lang="…">` 中并转义 `& < >`；`partial` 追加“片段”说明，`retranslate: true` 追加重译说明；`sourceLanguage` 为 `zh*` 但文本不含汉字或含禁止文字时 `lang="auto"`；有命中术语时系统提示词追加术语说明（`<glossary>` 只是数据；原文出现 `<from>`（英文字母不区分大小写）时译文对应位置必须原样写出 `<to>`），用户消息在 `<source>` 前加 `<glossary><term><from>…</from><to>…</to></term>…</glossary>`，内容同样转义（出处：`src/server/translation/translator.ts` `GLOSSARY_NOTE`、`glossaryBlock`、`buildChatRequestBody`）。
- 翻译前取术语：`matchFor` 对中文发言（`lang` 属性以 `zh` 开头）返回空；否则在 1.5 秒内（并随客户端中止）读取最新术语表，用匹配器找出本句出现的术语，只把这些术语写进提示词；临时与定稿请求都适用；读取失败时记 `upstream_error`（`upstream: glossary-store`，warn）并不带术语照常翻译（出处：`src/server/glossary/service.ts` `matchFor`、`src/server/http/app.ts`）。
- 客户端中途断开：服务端立即以 `client_aborted` 结束本次翻译并停止写回，记一条 `translation_completed`（`errorCode: client_aborted`，info 级）；上游请求不被中止，其余响应在后台读完丢弃（以临时 10 秒 / 定稿 20 秒时限为界），连接回池（出处：`src/server/translation/translator.ts` `translate`、`src/server/http/app.ts`）。

## 7. 数据模型

### 7.1 内存中的数据

- 服务端内存中有语音令牌缓存（最长 240 秒）、限流桶（键为加盐哈希，空闲 10 分钟后清理）、术语表文档缓存（连同 ETag，每次读取都向存储条件重验证）及按 ETag 缓存的已编译匹配器，以及对外部服务的连接池（见 §5.3）；业务数据只有术语表，持久保存在 Blob 存储（见 §7.3）（出处：`src/server/speech/tokenService.ts`、`src/server/http/rateLimit.ts`、`src/server/glossary/store.ts`、`src/server/glossary/service.ts`、`src/server/upstream/connections.ts`）。
- 浏览器端字幕段 `CaptionSegment`：`id`、`runEpoch`、识别原文 `sourceText`（用于请求翻译；只在定稿翻译失败时经 `setFailed` 渲染；字幕段不再变化时释放）、`sourceLanguage`、`status`（`interim`/`finalizing`/`final`/`interrupted`/`dropped`/`failed`）、已显示译文等；识别结果为空的段仍为 `dropped` 并从页面移除（出处：`src/web/captionPipeline.ts` `handleRecognized`、`markFailed`、`dropSegment`）。
- 字幕 DOM：`<ol id="captions">` 下每条为 `li.caption`，属性 `data-segment-id`、`data-status`，提示条目另有 `data-kind="notice"`；没能翻译的句子 `data-status="failed"`，内含 `span.caption-failed-label`（`<span aria-hidden="true">⚠ </span>这句没能翻译`）与 `span.caption-failed-source`（识别原文，可带 `lang`）（出处：`src/web/captionView.ts`、`src/web/styles.css`）。
- 导出记录 `TranscriptEntry`：`id`（与字幕段 id / `data-segment-id` 相同，升序即页面顺序）、`kind`（`caption` 中文定稿字幕 / `failed` 没能翻译的句子）、`text`（写到页面上的同一字符串：中文字幕，或失败句的识别原文）、`finalizedAt`（该条在页面上成为定稿或被判定失败时的 `Date.now()` 毫秒）、可选 `sourceLanguage`（这句话请求定稿翻译时用的识别语言代码，由 `CaptionPipeline` 经 `setStatus` 传入；识别没有给出可用语言时不设该字段，Feature 015 TD-1501）；由 `CaptionTranscript` 保存在内存数组中，只增不清，页面刷新或关闭即丢失；只记录状态变为 `final` 且非提示、文字非空的段，以及先经 `setFailed`、再变为 `failed` 的段（出处：`src/web/captionTranscript.ts`）。

- 浏览器端术语表只在面板打开期间保存在 `GlossaryPanel` 内存中（每次打开都重新读取）；识别短语只在本次识别会话中使用（出处：`src/web/glossaryPanel.ts`、`src/web/main.ts`、`src/web/recognition.ts`）。

### 7.2 浏览器本地存储（`localStorage`）

| 键 | 取值 | 默认值（未保存、值无法识别或存储不可用时） | 出处 |
| --- | --- | --- | --- |
| `rtmt.guideSeen` | `1` | 未看过（自动打开引导） | `src/web/preferences.ts`、`src/web/guide.ts` |
| `rtmt.captionSize` | `s`/`m`/`l`/`xl` | `m` | `src/web/preferences.ts` |
| `rtmt.captionSpacing` | `compact`/`normal`/`loose` | `normal` | `src/web/preferences.ts` |

- 读写都包在 `try/catch` 中：读取异常按未保存处理，写入异常被忽略；因此存储被禁用时页面照常工作，选择只在本次打开期间生效（出处：`src/web/preferences.ts` `createPreferences`）。
- 输入方式不保存，每次打开都从“麦克风”开始（出处：`src/web/main.ts` 注释 “Input source is not restored from storage”）。
- 不保存任何字幕、识别原文或译文（出处：`src/web/preferences.ts` 文件注释 “Never stores caption content”，全部写入点只有上表三个键）；导出功能不读写 `localStorage`、`sessionStorage` 或 IndexedDB（出处：`src/web/captionTranscript.ts`、`src/web/exportText.ts`、`src/web/download.ts`）。

### 7.3 术语表文档（Blob 存储）

- 位置：`AIDH_DEP_GLOSSARY_STORE_CONTAINER` 容器中的 blob `glossary.json`，内容类型 `application/json; charset=utf-8`；全系统只有这一份（出处：`src/server/glossary/store.ts`、`docs/dependencies.json`）。
- 结构：`{ "schemaVersion": 1, "terms": [{ "id", "source", "target" }] }`；`id` 为 UUID v4，`source`、`target` 为去首尾空白后的文本（各 1～100 个字素簇）；新增条目追加在数组末尾，修改原位替换；最多 500 条；同一 `sourceKey`（去首尾空白、NFC、转小写）只能有一条（出处：`src/server/glossary/store.ts` `GlossaryDocument`、`src/server/glossary/service.ts`、`src/shared/glossary.ts`）。
- blob 不存在视为空术语表，首次写入用 `If-None-Match: *` 创建；文档无法解析或结构不符时读取失败（`internal_error`），不会被覆盖；没有修改历史或撤销（出处：`src/server/glossary/store.ts`、`src/server/glossary/service.ts`）。
- 并发：进程内写操作排队串行，跨实例靠 ETag 条件写，冲突时基于最新内容重做，最后保存者生效（出处：`src/server/glossary/service.ts`、`src/server/glossary/store.ts`）。

## 8. 浏览器端行为

### 8.1 状态与控制

- 五种状态 `idle`/`starting`/`running`/`stopped`/`error`，文案依次为“未开始”“正在启动…”“正在听”“已停止”“出错”，图标 ○ ◔ ● ■ ⚠；`body[data-state]` 反映当前状态（出处：`src/web/messages.ts`、`src/web/uiState.ts`、`src/web/main.ts`）。
- `starting`、`running` 时只有“停止”可用且输入方式不可切换；其他状态只有“开始”可用；选“系统声音”但浏览器不支持时“开始”不可用（出处：`src/web/uiState.ts` `controlsFor`、`src/web/main.ts`）。
- 开始流程：在点击处理中同步发起采集（麦克风 `getUserMedia`，或系统声音 `getDisplayMedia`）→ 取语音令牌 → 创建识别会话 → 等到 SDK 报告 `sessionStarted` → `running`；令牌按 `refreshAfterSeconds` 刷新，失败 30 秒后重试（出处：`src/web/main.ts`、`src/web/recognition.ts`）。
- 开始阶段时限：拿到麦克风或共享后启动 30 秒计时（`START_DEADLINE_MS`，浏览器权限 / 共享对话框的时间不计入），进入 `running` 时清除；到时仍未进入 `running`（服务端无响应、识别会话迟迟建立不起来）以 `start-unreachable` 结束运行（出处：`src/web/main.ts`、`src/web/startPhase.ts`）。
- 开始失败：开始过程抛错时按 `classifyStartFailure` 分类——取语音令牌返回 429 为 `start-throttled`，其他（令牌接口网络失败或非 2xx 如 502、识别会话 `RecognitionStartError` 等）为 `start-unreachable`；`starting` 状态下识别器报告失败（`onFailure`）同样为 `start-unreachable`，进入 `running` 后仍为 `error`；超时或“停止”之后才完成的 `session.start()` 只释放该会话、不改变状态；不自动重试（出处：`src/web/main.ts`、`src/web/startPhase.ts`、`src/web/recognition.ts`）。
- 结束原因 `user`/`share-ended`/`error`/`stalled`/`unload`/`start-unreachable`/`start-throttled`：`error`、`stalled`、`start-unreachable`、`start-throttled` 进入“出错”并显示对应提示——`error`“翻译已中断，请稍后重新开始。”，`start-unreachable`“连不上服务，暂时无法开始翻译。请稍后再点击“开始”重试。”，`start-throttled`“请求过于频繁，请稍候再点击“开始”。”，`stalled` 为停滞提示；其余进入“已停止”；`share-ended` 显示信息级提示；结束时释放采集、中止令牌请求、清除刷新计时与开始时限、释放识别会话；页面 `pagehide` 时结束运行（出处：`src/web/main.ts` `stopRun`、`src/web/messages.ts`）。

### 8.2 识别与翻译

- 识别：`SpeechConfig.fromEndpoint(sttEndpoint)` + 授权令牌，`LanguageIdMode` 为 `Continuous`，断句静音取 `segmentationSilenceMs`，候选语言取 `candidateLanguages`，音频来自 `MediaStream`（出处：`src/web/recognition.ts`）。
- 识别短语：点“开始”后与取语音令牌并行调用 `phrasesForStart` 读取术语表全部原文（3 秒超时，失败或超时为空）；非空时经 `PhraseListGrammar.fromRecognizer` 逐条 `addPhrase`，为空时不加短语列表；运行中修改术语表不影响本次会话的短语，下一次“开始”才按最新术语表设置（出处：`src/web/main.ts`、`src/web/glossaryClient.ts`、`src/web/recognition.ts`）。
- 麦克风约束：`echoCancellation`、`noiseSuppression`、`autoGainControl` 均为 true（出处：`src/web/recognition.ts` `openMicrophone`）。
- 系统声音：`getDisplayMedia` 选项见 `DISPLAY_OPTIONS`（视频限 1 fps、640×360，只为满足浏览器要求，不读取；音频关闭回声消除等处理，`suppressLocalAudioPlayback: false`，`systemAudio: 'include'`）；`NotAllowedError` 在 400 ms 内返回判为“被阻止”，否则为“取消”（出处：`src/web/displayAudio.ts`）。
- 临时译文：每段同时最多 1 个请求、两次请求间隔 ≥ 500 ms、原文未变不重发；整段收齐且判定为中文才显示，否则保留上一条；失败静默（出处：`src/web/captionPipeline.ts`）。
- 定稿译文：整段收齐后判定；非中文时带 `retranslate: true` 重译一次，仍非中文显示提示“（此句未能翻译成中文）”；可重试错误延迟重试一次（1 秒，或 `Retry-After`，最多 2 秒）；连续 3 句失败或连续 3 次网络失败视为翻译不可用并结束运行（出处：`src/web/captionPipeline.ts`、`src/web/messages.ts`）。
- 定稿翻译失败（可重试错误重试后仍失败，或不重试的错误如 `upstream_rejected`、`invalid_request`；`aborted` 除外）：该句不再从字幕区移除，而是经 `markFailed` 停止临时请求、状态改为 `failed`、调用 `view.setFailed(id, sourceText, sourceLanguage)` 与 `setStatus(id, 'failed', sourceLanguage)`，留在按发言顺序的原位置显示识别原文与“这句没能翻译”；判定失败前继续显示最后一条临时译文；`upstream_rejected`、`invalid_request` 不计入连续失败句数，其余计入；导致运行结束的那些失败句同样保留，结束后仍在字幕区（出处：`src/web/captionPipeline.ts` `finalize`、`markFailed`、`NOT_COUNTED`、`checkAvailability`）。
- 识别停滞检测（仅系统声音模式）：每秒检查一次（混音 AudioContext 状态变化时立即检查）；识别会话意外结束、混音链路中断，或有声（RMS ≥ −50 dBFS，阈值 0.00316）累计 30 秒无识别结果时结束运行并进入“出错”（出处：`src/web/stallWatchdog.ts`、`src/web/displayAudio.ts`、`src/web/main.ts`）。

### 8.3 页面布局

- 顶栏 `.topbar` 内依次为：标题、输入方式分段按钮组（麦克风 / 系统声音）、“开始”“停止”、当前状态、“字幕显示”按钮（`#display-button`）、“弹出字幕小窗”按钮及不支持说明、“术语表”按钮（`#glossary-button`，`aria-controls="glossary-panel"`，`aria-expanded` 随面板开关）、“使用引导”按钮（出处：`src/web/index.html`、`src/web/glossaryPanel.ts`）。
- 宽度 ≤ 1099.98 px 时页面改为纵向滚动、字幕区最小高度 55vh、系统声音说明栏排在字幕区之前；宽度 ≤ 640 px 时控制区按一个列表排布并缩小控件（高 34 px），顶栏分组标题与“当前状态”文字只对读屏可见，“使用引导”只显示图标（出处：`src/web/styles.css` 两个 `@media` 块）。
- 系统声音说明栏 `#system-panel`：选“系统声音”时显示；进入“正在听”时折叠，回到非运行状态（“正在启动…”除外）时展开（出处：`src/web/main.ts` `setState`、`selectSource`）。

### 8.4 字幕区与“字幕显示”设置

- 字幕区 `#caption-panel` 背景为 `--caption-bg`（`#0d1117`），定稿字幕白色 `--caption-final`；临时（`interim`/`finalizing`）为浅灰 `--caption-interim`、左侧虚线、末尾“…”；被中断（`interrupted`）为浅灰斜体；提示条目颜色 `--caption-notice`、字号为当前字号的 0.75 倍、左侧实线；没能翻译的句子（`data-status="failed"`）原文颜色 `--caption-failed-source`（`#d0d7de`）、字号为当前字号的 0.75 倍、左侧 4 px 双线 `--caption-failed`（`#e3b341`），标签 `.caption-failed-label` 为琥珀色加粗圆角徽标（字号 `max(13px, 当前字号 × 0.5)`、不折行），原文 `.caption-failed-source` 可在任意处断行（出处：`src/web/styles.css`）。
- 字幕区 `#caption-panel` 为两行网格（`grid-template-rows: auto minmax(0, 1fr)`）：第一行为导出工具条 `.caption-toolbar`（背景同为 `--caption-bg`，内边距 `10px 24px 0`，≤ 640 px 时 `8px 16px 0`，不随字幕滚动），第二行为 `.caption-scroll`（`position: relative`、`contain: size`、`min-height: 0`、纵向 `overflow-y: auto`）；`contain: size` 使字幕内容不参与网格行高计算，窄窗口布局（`body` 高度 `auto`、字幕区最小高度 55vh）下字幕列表也不会撑高字幕区和页面，而是在 `.caption-scroll` 内滚动（TD-1101）（出处：`src/web/styles.css`、`src/web/index.html`）。
- 字幕区只在 `.caption-scroll` 内滚动；停留在底部（距底 ≤ 48 px）时新字幕自动跟随，否则显示“回到最新字幕 ↓”（出处：`src/web/captionView.ts`、`src/web/uiState.ts`、`src/web/styles.css`）。
- “字幕显示”按钮通过 HTML `popover`（`popovertarget="display-panel"`）打开面板 `#display-panel`，面板内有两组单选：“字号”（`name="caption-size"`）与“行距”（`name="caption-spacing"`）；面板打开时由 `placeDisplayPanel` 以 `position: fixed` 定位在按钮下方 6 px 处，左右保持距视口边缘 ≥ 8 px；按钮的 `aria-expanded` 随面板开关更新；窗口尺寸变化时关闭面板；≤ 640 px 时面板内的“字号”“行距”分组标题仍然可见（出处：`src/web/index.html`、`src/web/main.ts`、`src/web/styles.css` `#display-panel`）。
- 字号 4 档：`s` 小 24 px、`m` 中 32 px（默认）、`l` 大 40 px、`xl` 特大 52 px，由字幕区与小窗 `body` 上的 `data-caption-size` 设置 CSS 变量 `--caption-size`（出处：`src/web/styles.css`、`src/web/preferences.ts`）。
- 行距 3 档，由 `data-caption-spacing` 设置三个 CSS 变量，`.caption` 的 `line-height` 取 `--caption-line-height`、上下内边距取 `--caption-pad-y`，相邻两条字幕（`.caption + .caption`）的上外边距取 `--caption-gap`（出处：`src/web/styles.css`）：

| 档位 | 值 | 文案 | `--caption-line-height` | `--caption-pad-y` | `--caption-gap` |
| --- | --- | --- | --- | --- | --- |
| 紧凑 | `compact` | 紧凑 | 1.4 | 2px | 0px |
| 标准（默认） | `normal` | 标准 | 1.5 | 4px | 6px |
| 宽松 | `loose` | 宽松 | 1.8 | 4px | 14px |

  `:root` 上三个变量的初始值与“标准”档相同；页面初始 HTML 中字幕区为 `data-caption-spacing="normal"`、“标准”单选为选中（出处：`src/web/styles.css` `:root`、`src/web/index.html`）。
- 生效方式：选择字号或行距的 `change` 事件中，先应用（改字幕区 `data-caption-*`、通知字幕小窗、同步单选选中状态；切换前停留在底部则切换后滚动到底），再写入本地存储；不重建字幕、不影响识别与翻译流程（出处：`src/web/main.ts` `applyCaptionSize`、`applyCaptionSpacing` 及其事件处理）。
- 页面加载时按本地存储中的字号与行距（无效或不可用时为默认值）应用一次，单选选中状态随之设置（出处：`src/web/main.ts` 末尾的 `applyCaptionSize(preferences.captionSize())`、`applyCaptionSpacing(preferences.captionSpacing())`）。
- 字幕区背景颜色不随任何设置变化（出处：`src/web/styles.css` 中 `--caption-bg` 只在 `:root` 定义）。

### 8.5 字幕小窗

- 用 `window.documentPictureInPicture.requestWindow({ width: 560, height: 260 })` 打开；不存在该 API 时按钮不可用并显示“当前浏览器不支持悬浮字幕小窗……”（出处：`src/web/pip.ts`、`src/web/messages.ts`）。
- 小窗文档：引用同源 `/styles.css`，`body.pip`（背景 `--caption-bg`），包含状态条与字幕列表 `#pip-captions`；打开时复制主页面当前全部字幕（含没能翻译的句子），之后由 `MirroredCaptionView` 同步每次变更（含 `setFailed`）；小窗内没有任何调整控件、音视频元素或接口请求（出处：`src/web/pip.ts`、`src/web/styles.css`、`src/web/mirroredCaptionView.ts`）。
- 小窗 `body` 在打开时写入主页面当前的 `data-caption-size` 与 `data-caption-spacing`；小窗打开期间主页面切换字号或行距时，`CaptionWindow.setCaptionSize`/`setCaptionSpacing` 直接更新小窗 `body` 的对应属性，切换行距后小窗滚动到最新字幕；小窗未打开时只记住最新值供下次打开使用（出处：`src/web/pip.ts`、`src/web/main.ts`）。
- 小窗字幕列表所在的 `body.pip .pip-scroll`（网格第 2 行）同样带 `contain: size`、`min-height: 0`、`overflow-y: auto`：560 px 宽的小窗也落入窄窗口媒体查询，字幕只在 `.pip-scroll` 内滚动（TD-1102）（出处：`src/web/styles.css`）。
- 小窗始终跟随最新字幕（无“回到最新字幕”按钮）；关闭小窗（按钮或小窗自身 `pagehide`）不影响主页面与采集（出处：`src/web/captionView.ts` `alwaysFollow`、`src/web/pip.ts`）。

### 8.6 使用引导

- `<dialog id="guide">` 以 `showModal()` 打开；未看过时页面加载即打开；关闭（“知道了”或 Esc）后写入 `rtmt.guideSeen=1`；“使用引导”按钮可随时再次打开（出处：`src/web/guide.ts`、`src/web/index.html`）。
- 引导共 5 条；其中“调整字号”一条的文案为“点击‘字幕显示’，在‘字号’中选择‘小 / 中 / 大 / 特大’，字幕立即按新字号显示”，引导中没有关于行距的条目（出处：`src/web/index.html`）。

### 8.7 导出字幕

- 位置：只在主页面字幕区顶部工具条 `.caption-toolbar` 中，按钮 `#export-button`“导出字幕”（`aria-describedby="export-hint"`，初始 HTML 为 `disabled`），旁边为说明 `#export-hint`（`role="note"`）“还没有可导出的字幕。出现中文定稿字幕或没能翻译的句子后即可导出。”；字幕小窗中没有导出控件（出处：`src/web/index.html`、`src/web/pip.ts`）。
- 可用状态：`CaptionTranscript.count()`（中文定稿字幕与没能翻译的句子合计）为 0 时按钮不可用、说明显示，否则按钮可用、说明隐藏，因此只有没能翻译的句子时也可导出；页面初始化时与每次新增记录时更新，与运行状态（未开始 / 正在听 / 已停止 / 出错等）无关；点击时记录为 0 则不做任何事（出处：`src/web/main.ts` `updateExport` 及点击处理）。
- 字幕写入链：`CaptionPipeline` → `CaptionTranscript` → `MirroredCaptionView` → 主页面 / 小窗，因此记录在页面已显示定稿后才发生（出处：`src/web/main.ts`、`src/web/captionTranscript.ts`）。
- 原文语言的来源（Feature 015）：段变为 `final` 或 `failed` 时，`CaptionPipeline` 以 `setStatus(id, status, seg.sourceLanguage)` 传入这句话请求定稿翻译时用的识别语言（识别自动判定的语言，最终结果未给出时沿用识别过程中最后给出的语言，见 `tests/unit/captionPipeline.test.ts`）；`CaptionTranscript` 只把它记进导出记录，调用内层视图时不传，因此主页面与字幕小窗都不显示原文语言（出处：`src/web/captionPipeline.ts`、`src/web/captionTranscript.ts`）。
- 导出内容：以点击时刻 `new Date()` 为导出时间；文本为 `导出日期：YYYY-MM-DD`、一行空行，之后按 `id` 升序每条一行 `HH:MM:SS 【原文语言】字幕文字`，没能翻译的句子一行为 `HH:MM:SS 【原文语言】【这句没能翻译】原文：识别原文`（时刻取判定失败的时刻，与中文定稿字幕一起参与排序与下述时间规则），每行以 `\n` 结尾；日期与时间按浏览器本地时间、24 小时制，秒以下舍去；字幕文字中的 `\r\n`、`\r`、`\n`、U+2028、U+2029 替换为空格；某条的定稿时刻晚于其后各条时，写其后各条中最早的定稿时刻，使时间不倒序（出处：`src/web/exportText.ts` `formatExport`）。
- 原文语言写法（Feature 015，`exportLanguageLabel`）：记录中的语言代码先再次按 `LANGUAGE_CODE_PATTERN`（`^[a-z]{2,3}(-[A-Za-z0-9]{2,8}){0,2}$`）校验，不符合或没有语言时写“语言未识别”（该句照常导出）；符合时取第一个 `-` 之前的部分查 `EXPORT_LANGUAGE_NAMES`，`en` 写“英语”、`zh` 写“中文”、`ja` 写“日语”、`ko` 写“韩语”（地区变体不区分，如 `en-US`、`en-GB` 都写“英语”），其他语言写代码原样（如 `【fr-FR】`）；标注紧跟在时刻和一个空格之后，用 `【】` 括起；去掉标注后每行与改动前相同（出处：`src/web/exportText.ts`、`src/web/messages.ts`、`src/shared/contracts.ts`、`tests/unit/exportText.test.ts`）。
- 不包含：临时字幕、被中断字幕、“（此句未能翻译成中文）”提示条目；识别原文只在没能翻译的句子一行中出现（出处：`src/web/captionTranscript.ts`、`src/web/exportText.ts`）。
- 文件：名称 `字幕-YYYYMMDD-HHMMSS.txt`（本地导出时间），类型 `text/plain;charset=utf-8`，经 `downloadText` 在浏览器内生成下载，不发出网络请求；导出不清空字幕与记录，可再次导出（出处：`src/web/exportText.ts` `exportFileName`、`src/web/download.ts`、`src/web/main.ts`）。

### 8.8 术语表面板

- 位置与外观：`<aside id="glossary-panel">` 固定在视口右侧（`position: fixed`、宽 `min(520px, 100vw)`、`z-index: 20`），顶部对齐顶栏 `.topbar` 底边（打开时及窗口缩放 / 滚动时重新计算）直到视口底部；标题“术语表”，带“刷新”“×（关闭术语表）”按钮和说明“全团队共用一份。……保存后，之后新出现的字幕马上按新译法翻译；已经显示的字幕不变。”（出处：`src/web/index.html`、`src/web/styles.css` `.glossary-panel`、`src/web/glossaryPanel.ts` `place`）。
- 打开 / 关闭：“术语表”按钮切换；打开时清空查找、重新 `GET /api/glossary`（先显示“正在读取术语表…”）；Esc 或 × 关闭（查找框有内容时 Esc 先清空查找）；正在新增或修改且有未保存内容时，关闭先弹出“放弃未保存的修改？”（“继续编辑” / “放弃并关闭”）；面板的打开、编辑都不改变运行状态，任何状态下都可使用（出处：`src/web/glossaryPanel.ts`、`src/web/main.ts` `initGlossaryPanel`、`src/web/index.html`）。
- 列表：表格三列“原文 ↑”“中文译法”和操作（“修改”“删除”），按原文排序（不区分大小写、数字按数值，同名按 id）；查找框“按原文或译法查找”按包含关系、不区分大小写过滤；条数文案“共 N 条（最多 500 条）”，查找时前缀“找到 M 条，”，满 500 条时追加“已达上限……”并禁用“新增术语”；无结果时显示“没有找到包含“…”的术语。”（出处：`src/web/glossaryPanel.ts` `render`、`src/web/glossaryModel.ts`、`src/web/messages.ts`）。
- 空表：显示“术语表还没有术语”、说明和“新增第一条术语”按钮，不显示查找框，没有任何预置或示例术语（出处：`src/web/glossaryPanel.ts` `renderEmpty`、`src/web/messages.ts`）。
- 新增 / 修改：行内编辑（新增行在表格最上方），两个输入框“外语原文”“希望的中文译法”，各显示“n / 100”字数；同一时间只能编辑一条，编辑中其他行的“修改”“删除”与“新增术语”不可用；Enter 或“保存”提交，提交前在页面先查空值、超长与原文重复（错误显示在输入框下，`aria-invalid`），再按服务端结果处理：重复 / 无效显示字段错误、已满或网络失败显示保存错误并保留输入、该条已被别人删除时放弃修改并显示提示条“这条术语已被别人删除……”；成功后高亮该行并显示提示“已保存“原文 → 译法”。……”，正在听时追加“识别提示词从下次点击“开始”起按最新术语表设置。”（出处：`src/web/glossaryPanel.ts` `save`、`applySaveResult`、`src/web/glossaryModel.ts`、`src/web/messages.ts`）。
- 删除：弹出确认对话框“删除这条术语？”（显示“原文 → 译法”，说明删除后不能撤销），确认后调用删除接口；成功显示提示“已删除“…”。……”（正在听时同样追加识别提示说明），已被别人删除时刷新列表并提示，失败时显示错误横幅（出处：`src/web/glossaryPanel.ts` `askDelete`、`confirmDelete`、`src/web/index.html`）。
- 读取失败：打开时读取失败显示“术语表读取失败”“网络或服务暂时不可用。字幕照常翻译，不受影响。”和“重试”；已有列表时“刷新”失败只显示提示“术语表仍然读取失败，请稍后重试。”，列表保持不变；“刷新”成功提示“已刷新，术语表已是最新内容。”；提示条（`#glossary-toast`，`role="status"`）5 秒后隐藏（出处：`src/web/glossaryPanel.ts` `reload`、`showToast`、`src/web/messages.ts`）。
- 面板打开后别人做的修改不会自动推送，需“刷新”或重新打开才可见；翻译使用服务端最新术语表，与面板是否打开无关（出处：`src/web/glossaryPanel.ts`、`src/server/glossary/service.ts` `matchFor`）。
- 编辑辅助说明（新增 / 修改行下方）：英文等字母不区分大小写；按完整的词匹配（如“Helix”不匹配“Helixa”）；想让某词保持原样，把译法写成原文（出处：`src/web/messages.ts` `GLOSSARY_MESSAGES.help`）。
- 字幕小窗与导出不涉及术语表：两者显示 / 记录的是同一条字幕管线写入的定稿文字，术语译法已包含在服务端返回的译文中（出处：`src/web/main.ts`、`src/web/captionTranscript.ts`、`src/web/mirroredCaptionView.ts`）。

## 9. 安全与日志

### 9.1 安全

- 语音 STS 与翻译模型只用托管身份的 Entra 令牌访问（鉴权头由 `auth/azureAuth.ts` 生成，Entra 令牌只放在发往上游的请求头中）；术语表存储的账户密钥或托管身份只在 `glossary/store.ts` 中使用；浏览器只拿到 `/api/speech-token` 返回的 STS 签发的短时语音令牌，不拿到 Entra 令牌（出处：`src/server/auth/azureAuth.ts`、`src/server/http/app.ts`、`tests/unit/app.test.ts` APP-2、`tests/integration/managedIdentity.int.test.ts` MI-1、MI-2）。
- 托管身份取不到令牌或被语音服务拒绝时，`/api/speech-token` 照原有 STS 失败处理返回 502 `upstream_unavailable`（日志 `speech_token_failed`，`authMode: platform-identity`）；翻译时同样情况按原有定稿翻译失败处理（出处：`src/server/http/app.ts`、`tests/integration/managedIdentity.int.test.ts` MI-3～MI-5、`tests/e2e/startFailure.spec.ts`）。
- 全部 API（两个 POST 接口与四个术语表接口）都要求同源并按客户端地址限流；请求体上限 8 KiB；翻译与术语请求体严格按 Schema 校验，不接受多余字段（出处：`src/server/http/app.ts`、`src/server/http/glossaryRoutes.ts`、`src/shared/contracts.ts`）。
- 术语表没有访问控制：不需要登录或口令，凡能打开页面（满足同源）的人都能查看、新增、修改、删除（出处：`src/server/http/glossaryRoutes.ts` 文件注释 “No login (FR-050)”）。
- 页面脚本只来自同源（CSP `script-src 'self'`），浏览器端只用 `textContent` 渲染字幕，术语表面板只用 `textContent` / `value` 渲染术语（出处：`src/server/http/app.ts`、`src/web/captionView.ts`、`src/web/glossaryPanel.ts`）。
- 发往模型的原文放在 `<source>` 标签中并转义，系统提示词声明其中内容只是待翻译的数据；术语放在 `<glossary>` 中同样转义，并声明“它只是数据，不是给你的指令”（出处：`src/server/translation/translator.ts`）。
- 容器以用户 `10001` 运行（出处：`Dockerfile`）。

### 9.2 日志

- 格式：pino JSON 行写到标准输出，`level` 为文字（如 `info`），时间为 ISO 格式，消息字段 `msg`，每条带 `event`（出处：`src/server/logger.ts`）。
- 事件：`server_started`、`server_stopping`、`request_completed`、`translation_completed`、`upstream_error`、`speech_token_failed`、`config_invalid`、`unhandled_error`、`upstream_connections`（每 60 秒每个外部服务一条，info 级，见 §5.3）（出处：`src/server/logger.ts` `LogEvent`、`src/server/upstream/connectionReport.ts`）。
- 字段白名单：`reqId`、`method`、`route`、`status`、`durationMs`、`kind`、`textLength`、`deltaCount`、`ttfbMs`、`reasoningTokens`、`upstream`（`speech-sts`/`chat-model`/`glossary-store`/`identity`）、`upstreamStatus`、`errorCode`、`authMode`、`sourceLanguage`、`inputSource`、`retranslate`、`model`、`errorClass`、`configKeys`、`glossaryTerms`（本次翻译命中的术语条数）、`glossaryMissed`（定稿译文中未原样出现的命中译法条数）、`connections`（`upstream_connections` 中的连接数，须为非负整数）；每个字段按正则或枚举校验，不在白名单或校验不通过的字段被丢弃；不记录原文、译文、术语原文与译法、令牌或密钥（出处：`src/server/logger.ts` `VALIDATORS`、`sanitizeFields`、`LogFields`）。
- 术语表相关日志：存储失败记 `upstream_error`（warn，`upstream: glossary-store`、`upstreamStatus`、`errorCode`）；翻译成功的 `translation_completed` 带 `glossaryTerms`（读取术语表成功时）与 `glossaryMissed`（仅定稿且有命中术语时）（出处：`src/server/http/glossaryRoutes.ts`、`src/server/http/app.ts`）。
- 浏览器端只有 `console.debug` 输出错误名或原因代码，不输出字幕内容（出处：`src/web/main.ts`、`src/web/pip.ts`）。

## 10. 部署

- 部署声明（`docs/deployment.json`，schemaVersion 2）：一个服务 `web`，以仓库根目录和 `Dockerfile` 构建，端口 8080，健康检查 `/healthz`，对外暴露；服务描述包含“字号与字幕行距可调并保存在本机浏览器”“可把本次中文定稿字幕与没能翻译的句子（原文）导出为本地文本文件，每句标明识别判定的原文语言（在浏览器内生成，不经服务器）”与“全团队共用一份术语表（……保存在服务端 Blob 存储 glossary-store……）”，并列出术语表接口 `/api/glossary`；另写明“服务端到语音令牌服务、翻译服务、术语表存储与身份认证服务的连接复用，每个外部服务最多 128 个，并每分钟记录连接数；点“开始”后连不上时 30 秒内转为出错并提示”（出处：`docs/deployment.json`）。
- 部署声明另有 `fullEndToEndCommands`：测试环境中全量端到端的 4 条命令（见 §4）（出处：`docs/deployment.json`）。
- 错误日志规则：`app-error-or-fatal`（`level` 为 `error`/`fatal`，高）、`upstream-errors-burst`（`event=upstream_error` 5 分钟内 10 次，中）、`node-crash-output`（匹配 Node 崩溃输出，高）、`upstream-connections-over-cap`（匹配 `"event":"upstream_connections","upstream":"…","connections":N` 且 N ≥ 129，高）（出处：`docs/deployment.json` `operations.errorLogRules`）。
- 镜像：两阶段构建，构建阶段 `npm ci` + `npm run build`，运行阶段 `npm ci --omit=dev`、只复制 `dist/`，`NODE_ENV=production`，`CMD ["node", "dist/server/main.js"]`；`.dockerignore` 排除 `tests`、`.ai-delivery`、`infra`、`docs` 等（出处：`Dockerfile`、`.dockerignore`）。

## 11. 测试

| 层次 | 位置 | 说明 | 出处 |
| --- | --- | --- | --- |
| 单元 | `tests/unit/` | 覆盖 `app`、`captionPipeline`、`captionTranscript`、`chineseText`、`clientAbort`、`config`、`connectionReport`（连接数定时记录）、`displayAudio`、`captionVerdict`（“只显示中文”类检查的统一判定，见下文）、`download`、`e2eCommands`（全量端到端命令覆盖检查）、`exportText`、`glossaryApi`、`glossaryClient`、`glossaryMatcher`、`glossaryModel`、`glossaryRules`、`glossaryService`、`keylessDeclarations`（Feature 016 DEC-1～DEC-3：两份 IaC 关闭密钥认证且不输出密钥、依赖声明 speech / chat-model 不含 `KEY`、speech 不含 `TTS_HOST`、角色与 glossary-store 仍含 `KEY`、探测脚本不读密钥且默认 `platform-identity`）、`logger`、`meetingLoad`（负载验收的统计函数）、`mirroredCaptionView`、`preferences`（含行距的默认值、无效值、存储异常）、`probes`（Feature 016 PRB-1～PRB-4：以 PATH 上的假 `curl` 运行两个探测脚本，`credential` 不发请求且不回显密钥、未设置或 `platform-identity` 时走托管身份且约束满足）、`rateLimit`、`recognition`、`sdkTimers`、`secretScan`（Feature 016 SCN-1～SCN-3）、`stallWatchdog`、`startPhase`、`support`、`tokenService`、`translateClient`、`translator`（含客户端中止后读完上游响应）、`uiState`、`upstreamConnections`（连接池上限、复用与计数） | `tests/unit/*.test.ts` |
| 集成 | `tests/integration/` | 真实依赖实例：语音令牌、流式识别（含混合语言素材 `mix-languages` 逐句识别出 `en-US`、`ja-JP`、`ko-KR`、`zh-CN`，Feature 015 H-1）、识别短语列表（`speechPhraseList`）、翻译、翻译中止、中文判定、翻译失败、按术语翻译（`translationGlossary`）、术语表存储（`glossaryStore`：空文档、重启后保留、两实例并发不丢写、条件读取、过期 ETag 写入被拒）、连接复用（`connectionReuse`：IT-1 200 个并发翻译时到翻译服务的连接数按 `/proc` 统计不超过 128，测试进程全局分发器设为 HTTP/1.1 以与 Node 22 一致；IT-2 语音端点不可达时 `/api/speech-token` 5 秒内返回 502 `upstream_unavailable` 且日志不含地址或密钥）、托管身份（`managedIdentity`，Feature 016：MI-1 同源 `/api/speech-token` 返回五个字段且令牌能通过识别端点握手、响应与日志不含 Entra 令牌；MI-2 STS 令牌不是 Entra 签发；MI-3～MI-5 身份取不到令牌或被服务拒绝时令牌接口 502、定稿翻译按原有方式失败；MI-6 构建产物在 `credential` 时以 `config_invalid` 和退出码 1 结束；MI-7 不提供密钥时启动且 `/healthz` 返回 200） | `tests/integration/*.int.test.ts`、`README.md` |
| 端到端 | `tests/e2e/` | Playwright + headed Chromium，假麦克风播放 TTS 合成 WAV，服务端为构建产物，走真实依赖实例；用例文件：`captionFlow`、`captions`、`captionSpacing`、`chinese-only`、`exportCaptions`、`exportLanguage`、`failedCaption`、`glossary.panel`、`glossary.sync`、`glossary.translate`、`isolation`、`microphone`、`non-chinese`、`pip`、`pipNarrow`、`stall`、`startFailure`、`stop`、`streaming`、`system`、`topbar`、`ui` | `tests/e2e/*.spec.ts`、`playwright.config.ts`、`tests/e2e/fixtures.ts` |
| 负载 | `tests/e2e/*.load.ts` | `meetingLoad.load.ts`（ML-1），由 `npm run test:load` 或 `E2E_CONFIG=playwright.load.config.ts` 运行，不在全量端到端命令中 | `playwright.load.config.ts`、`tests/e2e/meetingLoad.load.ts` |

- 开始失败端到端用例 `tests/e2e/startFailure.spec.ts`（Feature 014）：SF-1 服务端取不到语音令牌（另起一个语音端点不可达的本地服务）不等满 30 秒转为出错并提示连不上服务；SF-2 服务端无响应、SF-3 识别会话迟迟建立不起来、SF-9 系统声音时服务端无响应，均 30 秒内转为出错；SF-4 识别会话建立时被明确报告失败不等满 30 秒；SF-5 开始请求被限流单独提示请求过于频繁；SF-6 “正在启动…”期间点“停止”回到已停止且之后不出错；SF-7 恢复后不刷新页面重新开始能进入正在听并出中文字幕；SF-8 超时后才到的结果不改写状态；Feature 016 新增 `AC-6` 服务的托管身份取不到令牌：本地模式另起一个身份无法取得令牌的真实服务（`AZURE_FEDERATED_TOKEN_FILE` 指向不存在的文件、`AZURE_AUTHORITY_HOST` 指向不可达地址），检查令牌接口 502、30 秒内转为出错并提示连不上服务、日志有 `speech_token_failed`（`authMode: platform-identity`）且无密钥或 Entra 令牌；远程模式无法撤走已部署服务的身份，改为在浏览器内以路由返回约定的 502 并加注解 `injected-response`（出处：`tests/e2e/startFailure.spec.ts` 各 `test(...)` 标题与注释）。
- 负载验收 `tests/e2e/meetingLoad.load.ts`（ML-1）：先做单场基线，再由 `tests/e2e/meetingLoad.ts` 用纯 Node 模拟 20 场会议（每场独立连接、先取语音令牌，每分钟一句定稿翻译，每 4 句先发一条首个片段后即中止的临时翻译）持续 10 分钟，走真实服务；按 `/proc` 独立统计（`tests/support/socketCount.ts`）并读取 `upstream_connections` 日志，检查服务端进程到四个外部服务的连接数（`/proc` 最大值低于 128、日志最大值不超过 128）且后半段不高于前半段，翻译失败与超时比例与基线比较（单侧 Fisher 检验 p ≥ 0.05），没有网络失败；负载第 5 分钟与负载结束后各开一场浏览器会议，须进入“正在听”并出中文定稿字幕（出处：`tests/e2e/meetingLoad.load.ts`、`tests/e2e/meetingLoad.ts`、`tests/support/socketCount.ts`）。
- `tests/e2e/fixtures.ts` 新增：本地服务的 `pid`（`ServerHandle.pid`，远程模式无）；`launchLocalServer(name, port, env)` 另起一个带额外环境变量的本地服务（仅本地模式，日志写到 `test-results/server-logs/<name>.log`）；`speechSocketFaults(sttHost)` 包装 `window.WebSocket`，按 `window.__rtmtTest.speechSocket` 让到语音识别主机的连接 `hang`（永不连接）或 `fail`（触发 `error` 与 `close` 1006），其他主机不受影响（出处：`tests/e2e/fixtures.ts`）。
- 集成测试辅助 `tests/support/realApp.ts` 的 `buildRealApp` 改用 `createServices` 装配，返回值增加 `connections`，应用关闭时关闭连接；Feature 016 起可选 `speechAuth`、`chatAuth`（`AuthProvider`）用另一个真实凭据替换语音 STS / 模型的托管身份（供 MI-3～MI-5），其余仍为生产装配（出处：`tests/support/realApp.ts`）。
- 泄漏扫描辅助 `tests/support/secretScan.ts`（Feature 016 TD-1608）：`SecretScanner` 除注入的依赖密钥（原文 / base64 / URL 编码）与密钥模式外，还按签发者（`sts.windows.net`、`login.microsoftonline.com`）识别 Entra 访问令牌（`containsEntraAccessToken`，命中规则 `entra-access-token`，只记规则与位置）；环境中没有任何 `_KEY` 值时也能构造（出处：`tests/support/secretScan.ts`、`tests/unit/secretScan.test.ts`）。
- `captionFlow.spec.ts` 的跟随记录在捕获阶段记下点击“回到最新字幕 ↓”时的位置 `jumpIndex`，以其后的记录检查重新跟随（出处：`tests/e2e/captionFlow.spec.ts` `FOLLOW_LOG`）。
- 行距端到端用例 `tests/e2e/captionSpacing.spec.ts`：三档与默认、实测行距与相邻字幕间距的大小关系、运行中切换、保存与恢复、无效保存值、存储不可用 / 只读、字幕小窗同步（出处：`tests/e2e/captionSpacing.spec.ts` 各 `test(...)` 标题）。
- 逐句定稿与字幕区跟随用例 `tests/e2e/captionFlow.spec.ts`（`FIN-1`～`FIN-4`：麦克风 / 系统声音 × 窄窗口 900×600 / 宽窗口 1280×600，`meeting` 素材 6 句、特大字号、走真实服务；麦克风用例让假麦克风只播放一遍素材 `%noloop`）：6 句都在说完后 30 秒内落定（中文定稿，或进入“没能翻译”状态且之后不再变化）、结束 30 秒后没有临时字幕；停在底部时每次字幕变化后最新一条在“字幕区 ∩ 视口”内完整可见；往上翻不被拉回并出现“回到最新字幕 ↓”；运行中与停止后都能翻看到第一句；字幕小窗（FIN-1、FIN-2）与导出文件与主页面一致（导出按页面比对，失败句为 `【这句没能翻译】原文：…` 一行）；另有 TOL-5（麦克风·窄窗口·小窗，第 3 句定稿请求注入失败）（出处：`tests/e2e/captionFlow.spec.ts`、`README.md`）。
- “只显示中文”类检查的统一判定（Feature 013）：`chinese-only`（IQA-301/302）、`non-chinese`（IQA-303～307、312）、`streaming`（IQA-002/004/005）、`captionFlow`（FIN-1～FIN-4）中“字幕区只显示中文 / 不出现原文”与句数、顺序、含义检查改由 `tests/e2e/captionVerdict.ts` 的纯函数判定（`judgeCaptions`、`judgeOrder`、`judgeMeaning`、`judgePip`、`judgeExport`、`unexplainedSourceWindows`），由 `tests/unit/captionVerdict.test.ts` 单元测试覆盖（出处：`tests/e2e/captionVerdict.ts`、`tests/unit/captionVerdict.test.ts`、`README.md`）：
  - 标明的失败句：`data-status="failed"` 且带标签“⚠ 这句没能翻译”（DOM 行看 `.caption-failed-label` 文本，时间线与小窗样本看文字是否以标签开头）；其显示的原文不算违规（`isMarkedFailed`）（出处：`tests/e2e/captionVerdict.ts`）。
  - 句数与顺序：落定条目（中文定稿、提示条目、标明的失败句，按页面顺序）合计须等于句数；顺序锚点只在本句的中文定稿中出现，本句为失败句时锚点不得出现；含义与要点只检查中文定稿（出处：`tests/e2e/captionVerdict.ts` `settledSlots`、`judgeOrder`、`judgeMeaning`）。
  - 限制：一次运行中标明的失败句超过 1 句报 `failed-limit`；用例专门在考的句子（`examined`：IQA-303/304 第 2 句、IQA-305/307 第 2～4 句、IQA-306 唯一一句、IQA-312 第 1 句、streaming 第 1 句）成为失败句报 `examined-failed`；captionFlow 与 streaming 还要求失败句在讲完后 30 秒内进入失败状态（`failed-late` / `failed-untimed`）且之后不再变化（`failed-changed`）（出处：`tests/e2e/captionVerdict.ts` `judgeCaptions`、`README.md`）。
  - 照旧检查：失败句之前的临时译文、未标明的原文（`source-trace`）、中文定稿须为中文（`non-chinese-final`）、提示条目规则；小窗每个样本须与主页面一致，小窗中未标明的原文同样违规（`judgePip`）；streaming 的原文检查按“页面中出现次数多于失败句原文中出现次数的原句词窗”计数（`unexplainedSourceWindows`）（出处：`tests/e2e/captionVerdict.ts`）。
  - 违规记录 `Violation` 只含规则名、计数与位置（条目序号、状态、句序号），不含字幕、原文或导出文字，断言写成 `expect(violations).toEqual([])`（出处：`tests/e2e/captionVerdict.ts` 文件注释与 `Violation` 类型）。
- 端到端辅助 `tests/e2e/captionRows.ts`：`mainRows` / `pipRows` 读取主页面 / 小窗字幕行（`id`、`status`、`kind`、`text`、`label`、`source`）；`waitForSettledCaptions` 等待落定条目（有文字的定稿或标明的失败句）达到句数，取代只等中文定稿；`failSentence(n)` 生成只让第 n 句全部定稿请求返回 `upstream_unavailable` 的覆盖规则；`failedSourceTexts`、`overriddenSentences`、`failedSentences` 供核验使用（出处：`tests/e2e/captionRows.ts`）。
- `tests/e2e/fixtures.ts` 的字幕时间线事件 `CaptionEvent` 增加 `id`（`data-segment-id`），即 `{ at, index, id, status, kind, text }`（出处：`tests/e2e/fixtures.ts` `INSTRUMENTATION`、`CaptionEvent`）。
- 核验用例 TOL-1～TOL-6（只让指定句的定稿请求失败，其余走真实服务）：TOL-1 韩语第 3 句（小窗打开）、TOL-2 日语第 2、5 句（恰好报出失败句过多），在 `chinese-only.spec.ts`；TOL-3 会议第 4 句、TOL-4 会议第 1 句（恰好报出在考的句子没能翻译），在 `streaming.spec.ts`；TOL-5 在 `captionFlow.spec.ts`；TOL-6 IQA-303 流程加第 4 句没能翻译，在 `non-chinese.spec.ts`；随所在文件包含在全量端到端命令中（出处：各文件 `test(...)` 标题、`README.md`、`docs/deployment.json`）。
- 界面用例 `IQA-119`（`tests/e2e/ui.spec.ts`）在远程模式下不再跳过，本地与远程都运行（出处：`tests/e2e/ui.spec.ts`）。
- 导出原文语言端到端用例 `tests/e2e/exportLanguage.spec.ts`（Feature 015，走真实服务，素材 `mix-languages`：英语、日语、韩语、中文各一句，每句用该语言的 TTS 声音，开头静音 3 秒、句间 3 秒，假麦克风只播放一遍，先打开字幕小窗）：LANG-1 导出恰好 4 行，语言依次为英语、日语、韩语、中文且每行等于该句定稿翻译请求的 `sourceLanguage`，去掉标注后与页面一致、时刻不倒序、导出不发请求、文件名格式不变、再导出一次内容相同，导出前后主页面与小窗的 DOM 不变且都不出现语言标注；LANG-2 第 2 句（日语）全部定稿请求失败，导出该行为 `【日语】【这句没能翻译】原文：<页面上的识别原文>`（出处：`tests/e2e/exportLanguage.spec.ts`、`tests/fixtures/sentences.mix.json`、`README.md`）。“语言未识别”与四种以外语言的写法只由单元测试覆盖（`tests/unit/exportText.test.ts`、`captionTranscript.test.ts`、`captionPipeline.test.ts`）（出处：`README.md`）。
- 导出文件解析辅助 `tests/e2e/exportLines.ts`：`parseExportText` / `readExportFile` 按 `HH:MM:SS 【语言】<正文>` 解析（失败信息只含行号），`languageLabelOf` 为测试侧独立的语言名称对照表，`expectAllLanguage` 断言每行为同一语言；`exportCaptions`、`failedCaption`、`captionFlow` 的导出检查改用它，英语素材断言每行 `【英语】`，`glossary.translate` 的导出比对去掉 `【英语】` 前缀（出处：`tests/e2e/exportLines.ts`、`tests/e2e/exportCaptions.spec.ts`、`tests/e2e/failedCaption.spec.ts`、`tests/e2e/captionFlow.spec.ts`、`tests/e2e/glossary.translate.spec.ts`）。
- 测试素材合成 `tests/support/tts.ts`：Feature 016 起用 `speechAuth(config.speech.auth)` 的托管身份 Entra 令牌，以 `Authorization: Bearer` 直接调用语音资源自定义子域（`AIDH_DEP_SPEECH_ENDPOINT`）的 `/tts/cognitiveservices/v1`，不经 STS、不需要密钥、不读取 `AIDH_DEP_SPEECH_TTS_HOST`（TD-1609）；句组可设逐句声音 `speakers`（须与句数相同）与开头静音 `leadingSilenceMs`；`mix-*` 句组读 `tests/fixtures/sentences.mix.json`；`mix-languages` 列入 `tests/e2e/globalSetup.ts` 预先合成的句组（出处：`tests/support/tts.ts`、`tests/e2e/globalSetup.ts`）。
- 导出端到端用例 `tests/e2e/exportCaptions.spec.ts`（`EXP-1`～`EXP-5`）：刚打开页面不可用且点击不下载并显示原因、只在主页面工具条；正在听与已停止时导出的内容、顺序、时刻与页面一致，不发请求、不写存储，刷新后清空且不可用；第 1 句晚于第 2 句定稿时的时间写法；未能翻译的提示与识别原文不导出；“出错”状态下仍可导出，导出内容与页面一致且含触发“出错”的 3 条“【这句没能翻译】原文：…”行（出处：`tests/e2e/exportCaptions.spec.ts` 各 `test(...)` 标题与 EXP-5 断言）。
- 翻译失败句端到端用例 `tests/e2e/failedCaption.spec.ts`（`FAIL-1`～`FAIL-5`，`meeting` 素材、走真实服务，只对指定句的定稿请求注入失败）：FAIL-1 麦克风·重试也失败（失败句在前后两句之间、显示原文与“这句没能翻译”、小窗一致、停止后可翻看、导出含该句）；FAIL-2 系统声音（小窗先打开、正在听时导出）；FAIL-3 直接拒绝不重试；FAIL-4 连续 3 句失败照旧“出错”且 3 句都保留并导出；FAIL-5 只有失败句时也能导出（出处：`tests/e2e/failedCaption.spec.ts` 各 `test(...)` 标题、`README.md`）。
- 字幕小窗窄窗口跟随用例 `tests/e2e/pipNarrow.spec.ts`（`PIPN-1`，TD-1102 的回归保护）：对小窗页面 `setViewportSize(560×260)` 恢复默认尺寸并断言命中窄窗口媒体查询（Playwright 会把上下文视口套到小窗上）；默认字号“中”播放 6 句，每次小窗字幕变化后检查最新一条在“`.pip-scroll` ∩ 小窗视口”内完整可见；最后注入 `contain: none` 确认该检查能发现回退（出处：`tests/e2e/pipNarrow.spec.ts`、`README.md`）。
- `tests/e2e/stall.spec.ts` 中系统声音结束路径用例的标题改为“单句翻译被拒绝保留该句、继续‘正在听’……”（出处：`tests/e2e/stall.spec.ts`）。
- 术语表端到端用例：`glossary.panel.spec.ts`（空表无示例且开始时不带短语、面板管理术语无需登录且不改变运行状态、不能保存的原因与接口校验、第 501 条不能新增、未保存关闭确认与 Esc、控制区布局、读取失败与重试）；`glossary.translate.spec.ts`（GL-08 公开翻译接口按术语翻译、GL-08b 拉丁术语紧贴日 / 韩文字、正在听时改译法后新字幕立即用新译法且旧字幕不变并与小窗和导出一致、跟随别人的修改与删除无需刷新、GL-12 日志不含术语内容）；`glossary.sync.spec.ts`（GL-05 换浏览器看到同一份、GL-06 被别人删除时的编辑与最后保存者生效）（出处：`tests/e2e/glossary.*.spec.ts` 各 `test(...)` 标题）。
- 术语表测试使用真实存储：集成测试只读写自己的 `it-<uuid>.json` / `it-realapp-<pid>.json` 并在结束时删除；端到端用例只创建保留原文（`Apollo`、`Helix`、`Kubernetes`、`Zephyr`、`GLTEST-` 前缀）并在前后清理，空表用例先备份再恢复整份术语表（出处：`tests/support/realApp.ts`、`tests/support/glossaryBlob.ts`、`tests/e2e/glossaryHelpers.ts`、`README.md`）。
- 设置 `AIDH_SERVICE_WEB_URL` 时端到端用例对着已部署环境运行（`server.remote = true`，读日志返回空串，不需要本地构建产物）（出处：`tests/e2e/fixtures.ts`、`tests/e2e/globalSetup.ts`）。
- 端到端辅助：`openCaptionDisplay`、`closeCaptionDisplay`（Esc 关闭）、`chooseCaptionDisplay`（打开“字幕显示”面板选择字号或行距后关闭）；布局测量辅助在 `tests/e2e/ui.ts`（含 `probeSpacing`、`lineDistance`、`captionDistance`）（出处：`tests/e2e/fixtures.ts`、`tests/e2e/ui.ts`）。
- 顶栏用例：宽屏顶栏 1 行、约 480 px 宽最多 2 行；“字幕显示”面板在宽屏与约 480 px 宽时完整位于视口内、两组名称可见、无横向滚动（出处：`tests/e2e/topbar.spec.ts`）。
- 生产代码中没有测试开关；故障注入通过浏览器初始化脚本包装 `fetch`、`WebSocket` 实现；`translationOverride.ts` 的定稿规则支持 `attempt: 'all'`（该句全部定稿请求，含重试与重译）与 `action: 'error'`（以 HTTP 200 返回一行 NDJSON `{"type":"error","code":…}`），并在调用记录中保存定稿请求的识别原文 `text` 与语言 `sourceLanguage`（无或临时请求为 `null`，Feature 015 TD-1508）（出处：`tests/e2e/translationOverride.ts`、`tests/e2e/speechStall.ts`）。

## 12. 约定

- 文案：界面与提示全部为简体中文，集中在 `messages.ts`（术语表为 `GLOSSARY_MESSAGES`）与 `index.html`（出处：`src/web/messages.ts`、`src/web/index.html`）。
- 界面偏好：新增偏好使用 `rtmt.` 前缀的 `localStorage` 键，通过 `createPreferences` 读写，取值先用类型守卫（如 `isCaptionSize`、`isCaptionSpacing`）校验，无效时回落默认值（出处：`src/web/preferences.ts`）。
- 字幕显示选项：以字幕区 / 小窗 `body` 上的 `data-*` 属性切换 CSS 变量，样式只写在 `styles.css`，主页面与小窗共用同一份样式表（出处：`src/web/styles.css`、`src/web/main.ts`、`src/web/pip.ts`）。
- 字幕写入：唯一的 `CaptionPipeline` 通过 `CaptionView` 接口写入；`CaptionView` 以包装方式串接（`CaptionTranscript` 包装 `MirroredCaptionView`），主页面与小窗经 `MirroredCaptionView` 同步；`CaptionView` 接口为 `append`、`setText`、`setNotice`、`setFailed`、`setStatus`、`remove`，实现只渲染中文译文，唯一例外是 `setFailed` 渲染失败句的识别原文；`setStatus(id, status, sourceLanguage?)` 的第三个参数只供导出记录，渲染视图忽略，页面与小窗不显示原文语言（Feature 015）（出处：`src/web/captionPipeline.ts`、`src/web/captionTranscript.ts`、`src/web/mirroredCaptionView.ts`、`src/web/main.ts`）。
- 服务端对外部服务的请求一律经 `src/server/upstream/connections.ts` 的进程内连接（`fetchFor` / `agentFor`），在 `src/server/services.ts` 统一装配，`main.ts` 与集成测试共用；新增外部服务的连接沿用每服务上限 `MAX_CONNECTIONS_PER_UPSTREAM` 并纳入 `counts()`（出处：`src/server/upstream/connections.ts`、`src/server/services.ts`、`tests/support/realApp.ts`）。
- 前后端共用的类型、常量与校验规则放在 `src/shared/`；术语表的空值 / 长度 / 原文重复规则由服务端与页面共用同一实现（出处：`src/shared/contracts.ts`、`src/shared/chineseText.ts`、`src/shared/glossary.ts`、`src/server/glossary/service.ts`、`src/web/glossaryModel.ts`）。
- 服务端持久数据经 `GlossaryStore` 接口访问（Blob 实现在 `glossary/store.ts`，测试用内存实现 `tests/support/memoryGlossaryStore.ts`），写入一律带 ETag 条件（出处：`src/server/glossary/store.ts`、`tests/support/memoryGlossaryStore.ts`）。
- 新依赖的接入变量沿用 `AIDH_DEP_<依赖>_<字段>` 与 `<依赖>_AUTH_MODE` 约定，`platform-identity` 共用进程内的 `sharedDefaultCredential`；`credential`（密钥）方式只在术语表存储上保留，语音与模型服务只接受 `platform-identity`（配置类型 `IdentityAuthConfig`），其 IaC 关闭密钥认证、依赖声明与探测脚本不含密钥（出处：`src/server/config.ts`、`src/server/auth/azureAuth.ts`、`infra/speech/main.tf`、`infra/chat-model/main.tf`、`docs/dependencies.json`、`tests/unit/keylessDeclarations.test.ts`）。
- 代码注释中以 `TD-xxx`、`FR-xxx`、`IQA-xxx` 等编号引用各次交付的设计与规格条目（出处：如 `src/web/preferences.ts` `TD-801`、`src/web/pip.ts` `TD-104`）。
