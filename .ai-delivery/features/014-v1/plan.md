# 编码计划：并发使用时对外部服务的连接复用、连不上时给出明确错误（Feature 014-v1）

> 依据：意图第 3 版（已确认，AC-1～AC-7，Q5 人的答案）、`spec.md`（FR-001～FR-022、LF-001～LF-007、假设 A-1～A-5）、已批准原型第 2 轮（R1～R5）、`.ai-delivery/system-current.md`（下称“现状”）、项目宪章与仓库现状。现状中已有的结构、约定、命令与接口一律沿用，本计划只写本次改什么。
>
> 第 2 版修订（按 coding-plan.approve 的退回意见，其余内容不变）：只改负载验收 ML-1。仍是 20 场会议同时进行，但把每场的发句频率降到每 60 秒 1 句，总负载约 25 RPM、实际约 1 万 TPM，明显低于测试 `chat-model` 实例的配额（50K TPM、约 300 RPM）。配额计算见 §7.4 的预算表。A2 的统计窗口随发句频率改为 2 分钟；基准相应改为 4 分钟。依赖容量不改；仍出现 429 时以 `asks` 提出，不放宽断言（§9 R2）。新增假设 H5（RPM 换算）。

## 0. 结论摘要

- **根因（两处）**：
  1. 服务端到语音令牌服务（STS）与翻译服务用的是 Node 全局 `fetch`，它的默认连接池对每个目标地址**不限连接数**；术语表存储（`@azure/storage-blob`）与身份认证服务（`@azure/identity`）用的是各自 SDK 内部的 keep-alive `https.Agent`，同样**不限连接数**（出处：仓库外实验 §1 E1、E2；`@typespec/ts-http-runtime` `nodeHttpClient.js` `new https.Agent({ keepAlive })` 不带 `maxSockets`）。
  2. 浏览器在一句话定稿时会中止这句还在进行的临时翻译请求（`src/web/captionPipeline.ts` `handleRecognized` → `stopPartials` → `partialInflight.abort()`）。服务端随之中止上游流（`src/server/http/app.ts` 客户端断开时 `controller.abort()`）。HTTP/1.1 的响应中途被中止，**连接只能销毁、不能复用**，所以每场会议每句话都要新建一条 TCP+TLS 连接。连接数随会议数、句子数和运行时长持续增长，被关闭的连接还会占用出网端口。旁证：Feature 013 的编码计划第 3 版记录了技术负责人提供的测试环境事实：web 服务 3 小时内 `chat-model` 有 512 次 `upstream_unavailable`，原因是“集群出网 SNAT 端口用满导致连不上”（出处：`.ai-delivery/features/013-v1/plan.md` 第 3 版修订说明）。
- **服务端修复**：新增进程内唯一的“上游连接”模块。STS 与翻译服务各用一个 undici `Pool`，术语表存储与身份认证服务各用一个 keep-alive `https.Agent`。每个外部服务最多 128 个连接（FR-002），空闲连接保留 60 秒供复用（FR-001）。超过上限的请求在池内等待，等待时间计入该请求现有的时限（FR-005）。客户端中途断开时，服务端照旧立即记 `client_aborted` 并停止向浏览器写，但**不再中止上游流**：在后台把上游响应读完丢弃（以现有的 10 秒或 20 秒翻译时限为界），连接就能回池复用（FR-001）。每分钟按外部服务各记一条连接数日志（FR-020～FR-022）。
- **浏览器修复**：从授权通过（拿到麦克风或共享）起计 30 秒的开始阶段时限（FR-010、FR-011）。只有收到 Speech SDK 的 `sessionStarted`，才算识别会话建立。开始阶段的失败分成两类：被限流拒绝（FR-012）与连不上服务（FR-008、FR-009，A-1），分别显示原型 R1、R4 定下的提示，统一释放采集、让“开始”可用。超时之后才到的结果一律丢弃（FR-014）。
- **防止复发（AC-7）**：新增集成复现测试 `tests/integration/connectionReuse.int.test.ts`，用真实翻译服务突发 200 个并发请求，并从 `/proc` 数出本进程到翻译服务的连接。旧代码约 200 条，应失败；修复后不超过 128 条。新增端到端用例 `tests/e2e/startFailure.spec.ts`，其中“服务端无响应”一例在旧代码上一直停在“正在启动…”，应失败。按 tdd 技能，两者都要在修改前、后各跑一次并记录。
- **负载验收（AC-1～AC-3）**：新增 `tests/e2e/meetingLoad.load.ts`，在 API 层模拟 20 场会议、持续 10 分钟，使用真实翻译服务；每场每 60 秒 1 句，总负载约 25 RPM、1 万 TPM，明显低于测试 `chat-model` 实例的配额（50K TPM，约 300 RPM），见 §7.4；在负载期间和负载之后，各用真实浏览器开一场会议。
- **不改**：接口路径与响应体、限流额度、翻译时限与重试规则、依赖声明 `docs/dependencies.json`、IaC、探测脚本、`Dockerfile`。**改** `docs/deployment.json`：`fullEndToEndCommands` 第 4 条加入新的端到端文件；`operations.errorLogRules` 新增一条“连接数超上限”规则；服务描述补一句。新增运行时依赖 npm 包 `undici`，它不是外部服务。

## 1. 一次性实验（仓库外临时目录 `/tmp/exp014`、`/tmp/exp014s`，会话结束前已删除）

按仓库 `package-lock.json` 在临时目录 `npm ci`，只做读代码和本机回环实验，不连云资源。

| 编号 | 问题 | 结论 | 影响的决定 |
| --- | --- | --- | --- |
| E1 | `@azure/storage-blob` 12.34 是否接受自带的 `agent`，从而限制连接数 | `new BlobServiceClient(url, cred, { agent })`：自带的 `http.Agent({ keepAlive: true, maxSockets: 2 })` 被使用，6 个并发请求只建了 2 条连接，其余在 agent 内排队 | TD-1402 |
| E2 | `@azure/identity` 4.14 的 `DefaultAzureCredential({ agent })` 是否经这个 agent 访问身份认证服务 | 在本 Pod 的工作负载身份（`AZURE_FEDERATED_TOKEN_FILE` 等变量存在，不读取值）下取令牌成功，令牌请求经自带的 `https.Agent` 建了 1 条连接并保持 keep-alive | TD-1402 |
| E3 | undici 7（`7.30.3`）的 `Pool({ connections })` + `fetch(url, { dispatcher })` 是否限制连接、超出时排队、排队时间是否计入请求的 `AbortSignal` | 上限 2、6 个并发：对端看到的连接峰值是 2，按 2 个一批完成；第 6 个带 400 ms 时限的请求在排队中以 `TimeoutError` 失败；`pool.stats.connected` 给出当时已建立的连接数；`body.cancel()` 之后连接仍留在池中可复用 | TD-1401、TD-1404 |
| E4 | Speech SDK 1.53 的 `startContinuousRecognitionAsync` 什么时候回调成功 | 读 `distrib/lib/src/common.speech/ServiceRecognizerBase.js` `recognize()` 与 `sdk/Recognizer.js`：先 `await conPromise`（WebSocket 连接）。连接失败时先触发 `canceled`（`Error`/`ConnectionFailure`），**然后照常返回**，成功回调照样被调用。连接成功时先触发 `sessionStarted` 再返回。连接一直挂起时，回调永远不来 | TD-1407 |
| E5 | 在 Pod 内能否从 `/proc` 数出某个进程到某个远端端口的已建立 TCP 连接 | 读 `/proc/<pid>/fd` 的 `socket:[inode]` 与 `/proc/<pid>/net/tcp{,6}`（状态 `01`），与实际连接数一致（7 条） | TD-1412 |

## 2. 技术决定

| 编号 | 决定 | 理由（指回） |
| --- | --- | --- |
| TD-1401 | STS 与翻译服务改用 npm 包 `undici`（`^7`，`engines` 为 Node ≥ 20.18.1，与现有 Node 22 相符）的 `fetch`，并为每个外部服务的 origin 各建一个 `Pool`：`connections: 128`，`keepAliveTimeout: 60_000`，`keepAliveMaxTimeout: 600_000`。不用 Node 自带的全局 `fetch` 加 `dispatcher`，因为 Node 内置的 undici 版本与 npm 包的版本可能不一致 | FR-001、FR-002；E3 |
| TD-1402 | 术语表存储与身份认证服务各用一个 `https.Agent`：`keepAlive: true`，`maxSockets`、`maxTotalSockets`、`maxFreeSockets` 都是 128，`scheduling: 'lifo'`（优先复用最近用过的空闲连接，多余的空闲连接自然老化）。前者以 `BlobServiceClient` 的 `agent` 选项传入，后者以 `DefaultAzureCredential({ agent })` 传入 | FR-001、FR-002；E1、E2 |
| TD-1403 | 上限 128 是一个常量 `MAX_CONNECTIONS_PER_UPSTREAM`，按“每个服务端实例、每个外部服务”计，不做成配置项。估算：20 场会议，每场同一时刻最多约 3 个在途翻译请求（每段 1 个临时请求，加上一句可能与下一句的临时请求重叠的定稿请求），约 60 个，小于 128，不会等连接 | FR-002、FR-004、A-2 |
| TD-1404 | 超过上限时**在池内等待**，不另加时限。等待时间计入请求现有的时限：翻译用 `AbortSignal.timeout`（临时 10 秒、定稿 20 秒），在发请求前就已创建；STS 单次 10 秒；术语表读取 5 秒（`matchFor` 另有 1.5 秒）。超时之后的结果全部沿用现有规则 | FR-005、Q5 的人的答案、A-4 |
| TD-1405 | 客户端中途断开时不中止上游流。`translate()` 照旧立即返回 `client_aborted`，日志记录的时机与字段都不变。上游请求只带时限信号，不再带客户端信号；客户端断开之后，后台把剩余响应读完丢弃（不再调用 `onDelta`），以原来的时限为界，读完连接回池。如果响应头到达之前客户端就已断开，请求照样完成、结果丢弃。只有触到时限才中止上游，这时连接销毁，这种情况少见 | FR-001“一次请求结束后，其连接可供之后……继续使用”；根因 2 |
| TD-1406 | 每分钟记录连接数：新事件 `upstream_connections`（info），每个外部服务各一条，字段只有 `upstream`（新增枚举值 `identity`）和新字段 `connections`（非负整数）。三个服务都不用托管身份（`credential`）时，不记 `identity` 这一条（A-5）。计时器 `unref()`，关机时停止。`upstream` 的取值、`connections` 的校验都走现有的日志白名单 | FR-020～FR-022、A-5 |
| TD-1407 | 浏览器只在 Speech SDK 触发 `sessionStarted` 后才认为识别会话已建立。建立之前收到 `canceled`（`Error`）或 `sessionStopped` 时，`start()` 以 `RecognitionStartError` 失败，**不再**调用 `onFailure`；建立之后才走原来的 `onFailure` / `onSessionEnded` | FR-010“识别会话在建立过程中被明确报告失败……立即”；E4 |
| TD-1408 | 开始阶段时限 `START_DEADLINE_MS = 30_000`，从采集成功（`acquireMicrophone` / `requestDisplayAudio` 完成）开始计时，到进入“正在听”、出错或停止时清除。时限一到就中止令牌请求、释放采集、释放识别会话，提示连不上服务 | FR-010、FR-011、FR-013 |
| TD-1409 | 开始阶段失败分两类：令牌接口返回 429 时为 `throttled`，提示 R4；其余情况一律为 `unreachable`，提示 R1。`unreachable` 包括网络错误、其他非 2xx 状态、响应体不合格、识别会话建立失败、30 秒超时、创建识别器时出错。开始阶段不自动重试 | FR-008、FR-009、FR-012、A-1、R3 |
| TD-1410 | 收尾统一用 `stopRun`，新增两个结束原因 `start-unreachable`、`start-throttled`：进入“出错”，显示对应提示，释放采集与识别会话，中止令牌请求，清掉时限计时器。超时之后才到的结果不会改写状态，沿用现有的 `run !== current` 判断，并保证这时已经创建的识别会话也被释放 | FR-008③④、FR-014 |
| TD-1411 | 负载验收在 API 层模拟 20 场会议。每场先 `POST /api/speech-token`（以此视为“进入正在听”），再按 §7.4 的低频节奏发定稿请求，并中途中止少量临时请求。目的是证明连接数不随会议数和时长增长，不追求高吞吐；节奏按配额计算（编码计划退回意见）。AC-3 另用真实浏览器各开一场会议，在负载期间和负载之后。浏览器到语音服务的识别连接不在本次范围内，20 个真实识别会话也会占用语音并发配额，所以不开 20 个浏览器 | AC-1～AC-3；意图“不做的事”1；见 §9 R3 |
| TD-1412 | 连接数的独立度量，即不依赖产品自报的那一份：本机运行时从 `/proc` 数被测进程到各外部服务 IP:443 的已建立连接（`tests/support/socketCount.ts`）。产品自己的每分钟日志作为第二份依据 | AC-1、AC-7；E5 |
| TD-1413 | 测试环境读不到服务端日志，所以在部署声明中加一条错误日志规则 `upstream-connections-over-cap`：日志里出现大于 128 的连接数时，由平台自动报告。这样测试环境里“不超过上限”也有证据 | AC-1、FR-020 |
| TD-1414 | 负载用例的文件名用 `.load.ts`，不用 `.spec.ts`，配一个单独的配置 `playwright.load.config.ts`。这样它不进入每次都跑的全量端到端命令（`tests/unit/e2eCommands.test.ts` 要求每个 `*.spec.ts` 恰好出现在一条全量命令中），只作为本交付的 `functionalTests` 运行。`scripts/e2e-run.sh` 新增可选环境变量 `E2E_CONFIG` 来选择配置，默认值不变 | AC-1～AC-3；控制以后每次交付的成本 |
| TD-1415 | 服务装配从 `main.ts` 提取到 `src/server/services.ts` `createServices(config, options)`，`main.ts` 与测试辅助 `tests/support/realApp.ts` 共用，保证集成测试测到的就是生产装配 | AC-7 复现测试必须走生产路径 |

实现中补充（非实质偏离，实现会话记录）：TD-1405 同一根因还有第三处——一句译文以 `[DONE]` 结束时，`sseData` 立即取消响应体；在 HTTP/1.1 上，响应的结尾（分块结束标记）往往还没读到，取消就会销毁连接（实测：10 句顺序定稿新建 12 条连接）。实现改为在 `[DONE]` 或 `content_filter` 提前结束读取后，再最多读 500 ms 等响应自然结束，读完连接回池；500 ms 内没结束才取消（原有单元测试“提前结束时取消响应体”不变）。修改后 10 句定稿加 5 个中止的临时请求只用 1 条连接。见实现报告。

没有采用的做法（记录理由）：HTTP/2 多路复用（undici 的 `allowH2`）。它可以把连接数降到个位数，但在 undici 7 中还是实验特性，Azure 端是否协商 h2 也未经验证。TD-1405 已经能消除每句话新建连接，因此不需要它。

## 3. 接口契约与数据模型

### 3.1 对外接口：不变

`/healthz`、`/api/speech-token`、`/api/translations`、`/api/glossary*` 的路径、请求、响应、状态码和错误码与现状 §6 完全一致，本次不新增端点。浏览器端依赖的现有错误语义如下（出处：现状 §6；`src/shared/contracts.ts`）：

| 接口 | 情形 | 状态 | 响应体 | 浏览器归类（TD-1409） |
| --- | --- | --- | --- | --- |
| `POST /api/speech-token` | 成功 | 200 | `SpeechTokenResponse`：`token`、`sttEndpoint`、`candidateLanguages`、`segmentationSilenceMs`、`refreshAfterSeconds` | — |
| 同上 | 被按客户端限流拒绝 | 429，带 `Retry-After` | `{ "error": "rate_limited" }` | `throttled` |
| 同上 | 服务端取不到 STS 令牌 | 502 | `{ "error": "upstream_unavailable" }` | `unreachable` |
| 同上 | 同源校验不通过 | 403 | `{ "error": "forbidden_origin" }` | `unreachable`（A-1） |
| 同上 | 其他错误 | 4xx/5xx | `{ "error": <ApiErrorCode> }` | `unreachable`（A-1） |
| 同上 | 网络错误、30 秒内没有响应、响应体不是合格的 `SpeechTokenResponse` | — | — | `unreachable` |

服务端取 STS 令牌的最长耗时沿用现有的单次 10 秒、重试 1 次、间隔 300 ms，约 20.3 秒，小于浏览器的 30 秒。因此“服务端取不到语音令牌”总是以 502 立即到达浏览器（FR-009）。

### 3.2 服务之间的接口：服务端 → 外部服务（只改连接方式，请求内容不变）

| 外部服务 | 连接对象（TD-1401/1402） | 上限 | 空闲保留 | 计数来源 |
| --- | --- | --- | --- | --- |
| `speech-sts`：`https://<AIDH_DEP_SPEECH_ENDPOINT>` | undici `Pool` | 128 | 60 秒（服务端 `Keep-Alive` 提示更短时按提示） | `pool.stats.connected` |
| `chat-model`：`https://<AIDH_DEP_CHAT_MODEL_ENDPOINT>` | undici `Pool` | 128 | 同上 | `pool.stats.connected` |
| `glossary-store`：`https://<AIDH_DEP_GLOSSARY_STORE_ENDPOINT>` | `https.Agent`（`BlobServiceClient` 的 `agent` 选项） | 128 | 直到对端关闭（lifo） | `agent.sockets` 与 `agent.freeSockets` 中全部 socket 之和 |
| `identity`：`AZURE_AUTHORITY_HOST` 或托管身份端点（由 `@azure/identity` 决定） | `https.Agent`（`DefaultAzureCredential({ agent })`） | 128 | 同上 | 同上 |

### 3.3 服务端内部接口（新增与改动）

`src/server/upstream/connections.ts`（新增）：

```ts
export type UpstreamName = 'speech-sts' | 'chat-model' | 'glossary-store' | 'identity';
export const MAX_CONNECTIONS_PER_UPSTREAM = 128;

export interface UpstreamConnectionsOptions {
  speechStsOrigin: string;       // config.speech.stsBaseUrl
  chatModelOrigin: string;       // config.chat.baseUrl
  /** 三个依赖中任何一个是 platform-identity 时为 true（A-5） */
  identityInUse: boolean;
  /** 只供单元测试使用：替换上限，默认 MAX_CONNECTIONS_PER_UPSTREAM */
  maxConnections?: number;
}

export interface UpstreamConnections {
  /** 绑定到该服务 Pool 的 fetch；只能请求该 origin */
  fetchFor(name: 'speech-sts' | 'chat-model'): FetchLike;
  /** 绑定到该服务的 keep-alive https.Agent */
  agentFor(name: 'glossary-store' | 'identity'): https.Agent;
  /** 当时已建立、尚未关闭的连接数；identityInUse 为 false 时不含 identity */
  counts(): Array<{ upstream: UpstreamName; connections: number }>;
  /** 关闭全部 Pool，销毁全部 Agent（关机与测试清理用） */
  close(): Promise<void>;
}

export function createUpstreamConnections(options: UpstreamConnectionsOptions): UpstreamConnections;
```

`src/server/upstream/connectionReport.ts`（新增）：

```ts
/** 每 intervalMs（默认 60_000）对 counts() 中的每一项记一条 info 日志 upstream_connections；返回停止函数 */
export function startConnectionReport(
  logger: AppLogger,
  connections: Pick<UpstreamConnections, 'counts'>,
  intervalMs?: number,
): () => void;
```

改动：

- `src/server/auth/azureAuth.ts`：新增 `configureIdentityAgent(agent: https.Agent): void`，必须在第一次调用 `sharedDefaultCredential()` 之前调用。`sharedDefaultCredential()` 以 `new DefaultAzureCredential({ agent })` 创建；没有配置时与现在一样（只有单元测试会这样用）。
- `src/server/glossary/store.ts`：`BlobGlossaryStoreOptions` 新增可选的 `agent?: https.Agent`，透传给 `new BlobServiceClient(url, credential, { retryOptions, agent })`。
- `src/server/translation/translator.ts`（TD-1405）：
  - 上游请求的信号改为只用时限信号 `timeoutSignal`，不再用 `AbortSignal.any([signal, timeoutSignal])`。
  - 发请求前、等响应头时、读流时一旦 `signal.aborted`：立即返回 `failure('client_aborted')`；剩余的 SSE 交给后台的 `drain(body, timeoutSignal)` 读完丢弃，出错一律忽略，读完连接回池。
  - 时限触发时照旧中止上游并返回 `timeout`。返回值类型 `TranslateResult` 不变。
- `src/server/services.ts`（新增，TD-1415）：

```ts
export interface Services {
  tokenService: SpeechTokenService;
  translator: Translator;
  glossary: GlossaryService;
  connections: UpstreamConnections;
}
export function createServices(config: AppConfig, options?: { glossaryBlobName?: string }): Services;
```

  先 `createUpstreamConnections`，再 `configureIdentityAgent(connections.agentFor('identity'))`，然后用 `fetchFor('speech-sts')` 创建令牌服务、用 `fetchFor('chat-model')` 创建翻译器，用 `agentFor('glossary-store')` 创建术语表存储。
- `src/server/main.ts`：改用 `createServices`；`app.listen` 之后 `startConnectionReport(logger, services.connections)`；关机时先停报告，在 `app.close()` 之后 `connections.close()`。
- `src/server/logger.ts`：`LogEvent` 新增 `'upstream_connections'`；`LogFields.upstream` 新增 `'identity'`；新增 `connections?: number`，校验为非负整数（`Number.isInteger(v) && v >= 0`）。

### 3.4 日志记录契约（FR-020～FR-022）

每个服务端实例每 60 秒，按外部服务各写一行（pino JSON，字段顺序就是实际输出的顺序）：

```json
{"level":"info","time":"2026-12-04T08:00:00.000Z","event":"upstream_connections","upstream":"chat-model","connections":12,"msg":"upstream connections"}
```

- `upstream` 取值为 `speech-sts`、`chat-model`、`glossary-store`、`identity`；`identity` 只在任一依赖使用 `platform-identity` 时出现。
- `connections` 是当时已建立、尚未关闭的连接数（正在用的加空闲保留的），为 0 时也照样写。
- 写日志时字段对象按 `{ upstream, connections }` 的顺序传入：pino 按插入顺序输出，`upstream-connections-over-cap` 规则（§5.2）依赖这个顺序，UT-8 守住它。
- 不写原文、译文、术语、会议或用户标识、服务地址、令牌、密钥。由日志白名单保证，单元测试覆盖。

### 3.5 浏览器内部接口（`src/web/`）

- `recognition.ts`：
  - `SpeechTokenError` 增加只读属性 `kind: 'throttled' | 'unreachable'`。`fetchSpeechToken` 在响应状态为 429 时抛 `kind = 'throttled'`，其余失败抛 `'unreachable'`。被调用方传入的信号中止时，同样抛 `'unreachable'`。
  - 新增 `class RecognitionStartError extends Error`（`name = 'RecognitionStartError'`，只带 SDK 的 `errorCode` 字符串）。
  - `RecognitionSession.start()`：等到 `sessionStarted` 才 resolve。在此之前收到 `canceled`（`CancellationReason.Error`）、`sessionStopped`，或 SDK 的失败回调，就 reject `RecognitionStartError`。建立之前的这些事件不再转给 `onFailure` / `onSessionEnded`（TD-1407）。
- `startPhase.ts`（新增，纯函数，便于单元测试）：

```ts
export const START_DEADLINE_MS = 30_000;
export type StartFailure = 'start-unreachable' | 'start-throttled';
/** SpeechTokenError(throttled) → 'start-throttled'；其余一切 → 'start-unreachable'（A-1） */
export function classifyStartFailure(error: unknown): StartFailure;
```

- `messages.ts`：`MESSAGES` 新增
  - `startUnreachable: '连不上服务，暂时无法开始翻译。请稍后再点击“开始”重试。'`（R1，LF-001）
  - `startThrottled: '请求过于频繁，请稍候再点击“开始”。'`（R4，LF-004）

  `interrupted` 不变（FR-017）。
- `main.ts`：`Run` 新增 `startDeadline?: ReturnType<typeof setTimeout>`；`StopReason` 新增 `'start-unreachable' | 'start-throttled'`；`stopRun` 对这两个原因进入 `error` 并显示对应提示，同时清掉 `startDeadline`。开始流程见 §4 步骤 7。

### 3.6 页面结构与文案（测试依赖的契约）

不新增元素。提示仍写在现有的 `#notice`（`role="alert"`，`data-kind="error"`）里，状态写在 `#status` 与 `body[data-state]`；“开始”“停止”按钮和输入方式单选沿用现有元素与可见名称（出处：现状 §8.1、§8.3；`src/web/index.html`）。

### 3.7 持久数据

不新增、不改变任何持久数据：术语表文档、`localStorage` 键都不变（spec“业务状态……不变量”）。

## 4. 改动的文件与顺序

按 tdd 技能：先写复现测试和单元测试，确认它们在旧代码上失败（复现测试要记下失败输出），再实现。每完成一条验收标准，在本地 `git commit` 一次。

### 步骤 1：复现测试先行（AC-7），在旧代码上运行并记录

1. `tests/support/socketCount.ts`（新增）：`establishedSockets(pid: number, addresses: Set<string>, port = 443): number`。读 `/proc/<pid>/fd` 与 `/proc/<pid>/net/tcp{,6}`（E5）。另有 `resolveAll(host): Promise<Set<string>>`，用 `dns.lookup(host, { all: true })`。
2. `tests/integration/connectionReuse.int.test.ts`（新增）：在旧代码上只用到旧代码已有的 `buildRealApp` 与 `app.inject`。用例见 §7.2 IT-1。
3. `tests/e2e/startFailure.spec.ts`（新增），先只写 SF-2（服务端无响应）。
4. 在旧代码上执行 `npm run test:integration -- tests/integration/connectionReuse.int.test.ts` 和 `npm run test:e2e -- tests/e2e/startFailure.spec.ts -g "SF-2"`，预期都失败。前者连接峰值大于 128；后者 30 秒后仍是“正在启动…”。失败输出的摘要（只有数字和断言信息，不含内容）写进实现报告，并写进本步骤结果信封的总结。

### 步骤 2：服务端单元测试先行

- `tests/unit/upstreamConnections.test.ts`（新增，见 §7.1 UT-1～UT-6）
- `tests/unit/connectionReport.test.ts`（新增，UT-7、UT-8）
- `tests/unit/translator.test.ts`：新增用例 UT-9、UT-10（TD-1405），已有用例不改
- `tests/unit/logger.test.ts`：新增 UT-11

### 步骤 3：服务端实现（AC-1、AC-2、AC-3、AC-6 的服务端部分）

顺序：`package.json`（`dependencies` 加 `undici: ^7`，`npm install` 更新 `package-lock.json`）→ `src/server/logger.ts` → `src/server/upstream/connections.ts` → `src/server/upstream/connectionReport.ts` → `src/server/auth/azureAuth.ts` → `src/server/glossary/store.ts` → `src/server/translation/translator.ts` → `src/server/services.ts` → `src/server/main.ts` → `tests/support/realApp.ts`（改用 `createServices`，对外签名不变；在 `app.addHook('onClose')` 中调用 `connections.close()`）。

完成后跑 `npm test`、`npm run test:integration`（包括 IT-1，这时应通过），提交“AC-1/AC-7 服务端连接复用与上限”。

### 步骤 4：浏览器单元测试先行

- `tests/unit/recognition.test.ts`：新增 UT-12～UT-15。现有的假识别器在 `startContinuousRecognitionAsync` 中补上触发 `sessionStarted`，与真实 SDK 一致（E4）。这只是测试替身的行为，**不改任何现有断言**。
- `tests/unit/startPhase.test.ts`（新增）：UT-16

### 步骤 5：浏览器实现（AC-4、AC-5、AC-6）

`src/web/messages.ts` → `src/web/recognition.ts` → `src/web/startPhase.ts` → `src/web/main.ts`。

`main.ts` 的开始流程（在现有流程上改）：

1. 采集成功、并且 `run === current` 之后：`current.startDeadline = setTimeout(() => { if (run === current) stopRun('start-unreachable'); }, START_DEADLINE_MS)`。
2. `Promise.all([fetchSpeechToken(current.tokenAbort.signal), phrasesForStart()])`：结束原因为 `stopRun` 时 `tokenAbort` 被中止，迟到的令牌会被现有的 `run !== current` 丢弃。
3. `createRecognitionSession` 的 `onFailure`：`state === 'starting'` 时按 `start-unreachable` 收尾（只在建立后、`setState('running')` 前那一个微任务间隙中可能发生），否则仍是 `stopRun('error')`（FR-017 不变）。
4. `await current.session.start()` 之后，如果 `run !== current`，就 `void current.session.dispose()` 再返回（FR-014）。如果 `stopRun` 已经释放过会话，`dispose` 是幂等的。
5. 进入 `running` 前清掉 `startDeadline`。
6. `catch (error)`：`run === current` 时 `stopRun(classifyStartFailure(error))`。
7. `stopRun`：清掉 `startDeadline`。`start-unreachable` 显示 `MESSAGES.startUnreachable`，`start-throttled` 显示 `MESSAGES.startThrottled`，状态都是 `error`；`user` 仍是“已停止”且不显示提示（FR-013）。

完成后跑 `npm test`，提交“AC-4/AC-5/AC-6 开始阶段明确出错”。

### 步骤 6：端到端用例（AC-4、AC-5、AC-6、AC-7 的页面部分）

- `tests/e2e/fixtures.ts`（只增不改）：
  - （实现时调整，非实质）Playwright 不允许在 `describe` 内使用 worker 级选项，改为新增 `launchLocalServer(name, port, env)`：SF-1 在本机模式下只为自己起一个带额外环境变量的服务端，用完即停。原计划为 worker 级选项 `serverEnv`。
  - `ServerHandle` 新增可选的 `pid`（只在本机模式下有）。
  - 新增初始化脚本常量 `SPEECH_SOCKET_FAULTS`：包装 `window.WebSocket`，对 STT 主机的连接按 `window.__rtmtTest.speechSocket = 'hang' | 'fail' | 'normal'` 处理。`hang` 时只建对象，不连接、不触发事件；`fail` 时下一轮事件循环依次触发 `error`、`close`（code 1006）。写法与现有的 `speechStall.ts` 一致。
- `tests/e2e/startFailure.spec.ts`：补全 SF-1～SF-9（§7.3）。
- `docs/deployment.json`：`fullEndToEndCommands` 第 4 条（`141`）加入 `tests/e2e/startFailure.spec.ts`（§5.2）。

本机跑 `npm run test:e2e -- tests/e2e/startFailure.spec.ts`，再用修复后的代码跑一次 SF-2（步骤 1 的第二次），提交。

### 步骤 7：负载验收用例（AC-1、AC-2、AC-3）

- `tests/e2e/meetingLoad.ts`（新增，纯 Node，不依赖页面）：模拟会议 `simulateMeeting(ctx, options)`（`options` 含首句偏移、发句间隔、每几句发 1 个临时请求，按 §7.4 的配额预算取值） 与统计 `summarize`、`fisherOneSidedP`（单侧 Fisher 精确检验）。
- `tests/e2e/meetingLoad.load.ts`（新增，ML-1，§7.4）。
- `playwright.load.config.ts`（新增）：继承 `playwright.config.ts`；`testMatch: '**/*.load.ts'`；`timeout: 30 * 60_000`。
- `scripts/e2e-run.sh`：新增可选环境变量 `E2E_CONFIG`，默认 `playwright.functional.config.ts`，取值必须匹配 `^playwright(\.[a-z]+)?\.config\.ts$` 且文件存在，否则退出码 2。其余不变。
- `package.json`：新增脚本 `"test:load": "npm run build && xvfb-run -a --server-args=\"-screen 0 1920x1080x24\" playwright test -c playwright.load.config.ts"`。
- `tests/unit/meetingLoad.test.ts`（新增）：UT-17，统计函数的单元测试。

本机跑一次 `npm run test:load`（真实 dev 依赖），提交“AC-1/AC-2/AC-3 20 场会议负载验收”。

### 步骤 8：说明与收尾

- `README.md`：补充连接上限与每分钟日志、开始阶段的两条新提示与 30 秒时限、`npm run test:load` 与 `E2E_CONFIG` 的用法；顺带更正 `npm run test:functional` 的说明，按 `playwright.functional.config.ts` 的实际范围写（现状 §4 指出的不一致，只改文字）。
- 实现报告 `reports/implementation.md`：“进度”“实现中自定的事项”（例如提示区出现时的读屏播报沿用 `role="alert"`）、“冒烟用例更新”（见 §6.6）。

### 不改的文件

`docs/dependencies.json`、`infra/**`（含探测脚本）、`Dockerfile`、`.dockerignore`、`scripts/build.mjs`、`src/server/http/app.ts`（路由与限流不变；客户端断开时它照旧调用 `controller.abort()`，TD-1405 只改 `translator.ts` 对这个信号的处理）、`src/server/speech/tokenService.ts`（它已经接受注入的 `fetch`）、`src/server/glossary/service.ts`、`src/web/captionPipeline.ts`、其他现有端到端用例。

## 5. 依赖与部署声明

### 5.1 依赖（`docs/dependencies.json`）：不变

本次涉及的外部服务都已声明并沿用：`speech`（STS）、`chat-model`、`glossary-store`。“身份认证服务”是平台注入的托管身份或工作负载身份端点，不是项目依赖，现有的 `platform-identity` 方式已在用，不新增声明。新增的 npm 包 `undici` 不是外部服务。负载验收对 `chat-model` 容量的要求见 §9 R2。

### 5.2 部署声明（`docs/deployment.json`，本计划已写入）

- `services[0]`：构建、端口、健康检查都不变；`description` 末尾补一句“服务端到语音令牌服务、翻译服务、术语表存储与身份认证服务的连接复用，每个外部服务最多 128 个，并每分钟记录连接数；点‘开始’后连不上时 30 秒内转为出错并提示”。
- `fullEndToEndCommands`：第 4 条改为 `bash scripts/e2e-run.sh 141 tests/e2e/failedCaption.spec.ts tests/e2e/pipNarrow.spec.ts tests/e2e/startFailure.spec.ts`，其余 3 条不变（满足 `tests/unit/e2eCommands.test.ts`）。
- `operations.errorLogRules`：原有 3 条不变，新增（TD-1413）：

```json
{
  "name": "upstream-connections-over-cap",
  "kind": "pattern",
  "pattern": "\"event\":\"upstream_connections\",\"upstream\":\"[a-z-]+\",\"connections\":(?<message>129|1[3-9][0-9]|[2-9][0-9]{2}|[0-9]{4,})[,}]",
  "severity": "high"
}
```

  这个正则按 §3.4 实际输出的字段顺序编写，`message` 分组取超限时的连接数。单元测试 UT-8 用真实的日志输出验证：128 不匹配，129 匹配。
- 不需要 `testIdentities`：没有登录、测试账号或造数令牌。

### 5.3 开发者命令（`.ai-delivery/features/014-v1/runtime/deployment.json`，本计划已写出）

| 类别 | 命令 | 全量一次的大致用时 |
| --- | --- | --- |
| `developerSetupCommands` | `npm ci` | 约 1 分钟 |
| `staticAnalysis` | `npm run lint`、`npm run typecheck` | 约 1 分钟 |
| `build` | `npm run build` | 小于 1 分钟 |
| `developerTests` | `npm test` | 约 1～2 分钟（新增用例使用本机回环的假上游和假计时器） |
| `integrationTests` | `npm run test:integration` | 约 8～10 分钟（现有约 6～8 分钟，IT-1/IT-2 约 2 分钟） |
| `functionalTests` | `bash scripts/e2e-run.sh 201 tests/e2e/startFailure.spec.ts` | 约 7 分钟（含 `npm ci`） |
| `functionalTests` | `E2E_CONFIG=playwright.load.config.ts bash scripts/e2e-run.sh 211 tests/e2e/meetingLoad.load.ts` | 约 19 分钟（基准 4 分钟、负载 10 分钟、负载后 2 分钟，加上安装） |

## 6. 可测性约定

现状中已有的约定（端到端的远程模式与本机模式、初始化脚本包装 `fetch`/`WebSocket`、生产代码中没有测试开关）一律沿用。

### 6.1 接口契约的位置

对外接口是现状 §6 和本计划 §3.1；类型在 `src/shared/contracts.ts`（不变）。服务端到外部服务的连接见 §3.2，日志记录契约见 §3.4。

### 6.2 关键控件的无障碍角色与可见名称（沿用，不新增）

| 控件 | 角色与名称 | 本次用途 |
| --- | --- | --- |
| 开始 | `button`，名称“开始” | 触发；出错后可用（LF-002） |
| 停止 | `button`，名称“停止” | “正在启动…”期间可用（FR-013） |
| 输入方式 | `radio`，名称“麦克风” / “系统声音” | 出错后可切换（LF-002） |
| 当前状态 | `#status` 文本：“正在启动…” / “正在听” / “出错” / “已停止” | 状态观察点 |
| 提示区 | `#notice`，`role="alert"` | 两条新提示（LF-001、LF-004） |

### 6.3 造数与清理

不需要造数。负载用例和开始失败用例不读写术语表。负载期间翻译请求只读术语表，不写。

### 6.4 测试身份

无。不需要 `testIdentities`。

### 6.5 公开观察点（产品有意改变行为的状态）

| 观察点 | 从哪里读 | 取值 |
| --- | --- | --- |
| 页面状态 | `body[data-state]`、`#status` 文本 | `starting`/“正在启动…”、`running`/“正在听”、`error`/“出错”、`stopped`/“已停止” |
| 开始失败提示 | `#notice` 文本（`hidden` 为 false 时） | `连不上服务，暂时无法开始翻译。请稍后再点击“开始”重试。` / `请求过于频繁，请稍候再点击“开始”。` |
| 采集是否释放 | 现有 INSTRUMENTATION 记录的 `MediaStreamTrack.readyState`（`trackStates`、`displayTracks`） | 全部为 `ended` |
| 各外部服务的连接数 | 服务端日志 `event=upstream_connections` 行的 `upstream`、`connections` | 见 §3.4；测试环境由 `upstream-connections-over-cap` 规则自动报告超限 |

### 6.6 端到端用例怎么运行

- 本机：`npm run test:e2e -- tests/e2e/startFailure.spec.ts`；`npm run test:load`。用例会自己启动构建好的服务端，连接真实的 dev 依赖。
- 测试环境：执行 §5.3 的两条 `functionalTests` 命令，`AIDH_SERVICE_WEB_URL` 由平台注入。远程模式下读不到服务端日志，也无法修改服务端环境，差异逐条见 §7.3、§7.4。
- 冒烟用例更新：不改现有冒烟用例。建议核验从 `startFailure.spec.ts` 中挑 SF-1 与 SF-7 作为主路径候选；是否入选由第 9 步决定。

## 7. 怎么证明做对

### 7.1 单元测试（`npm test`）

本机回环的假上游（`http.createServer`，可以挂起响应、按 SSE 分块输出）只用来验证连接机制。它是辅助证据，不能代替 §7.2～§7.4 的真实服务证据（宪章“测试与质量”）。

| 编号 | 文件 | 断言 | 指回 |
| --- | --- | --- | --- |
| UT-1 | `upstreamConnections.test.ts` | 以生产常量 128 为上限，经 `fetchFor('chat-model')` 发 300 个并发请求，假上游在每个响应上挂起 300 ms：假上游看到的连接峰值小于等于 128，`counts()` 中 `chat-model` 也不超过 128，300 个请求全部成功 | FR-002、FR-005 |
| UT-2 | 同上 | 连续 5 轮各 50 个并发请求：只在第 1 轮新建连接（假上游累计的 `connection` 事件数不超过 50），后 4 轮全部复用 | FR-001、FR-003 |
| UT-3 | 同上 | `maxConnections: 2`，请求带 300 ms 时限、上游挂起 1 秒：排队中的请求以 `TimeoutError` 失败，没有新建第 3 条连接 | FR-005 |
| UT-4 | 同上 | 假上游先关闭端口，请求失败；重新监听后请求成功，`counts()` 回到正常值，失败的连接没有占住上限 | FR-007 |
| UT-5 | 同上 | `agentFor('glossary-store')` 经 `http` 模式的同等 agent（测试中把 `https.Agent` 的选项套到 `http.Agent` 上）：60 个并发请求，连接峰值不超过上限；`counts()` 的计数等于 `sockets` 与 `freeSockets` 之和 | FR-002 |
| UT-6 | 同上 | `identityInUse: false` 时 `counts()` 不含 `identity`；为 true 时含 | A-5 |
| UT-7 | `connectionReport.test.ts` | 用假计时器：每推进 60 秒，每个外部服务各写一条 `upstream_connections`，连接数为 0 也写；记录只含 `level`、`time`、`event`、`upstream`、`connections`、`msg`；停止后不再写 | FR-020、FR-021 |
| UT-8 | 同上 | 用真实的 `createLogger` 写出一行，`connections` 为 128 时不匹配 `docs/deployment.json` 中 `upstream-connections-over-cap` 的正则，为 129 和 1000 时匹配且 `message` 分组等于该数；现有 3 条规则对这一行都不匹配 | TD-1413、FR-022 |
| UT-9 | `translator.test.ts` | 读流途中客户端信号中止：`translate()` 立即返回 `client_aborted`，之后不再调用 `onDelta`；假上游的响应被读完，连接回池（下一个请求复用同一条连接） | TD-1405、FR-001 |
| UT-10 | 同上 | 客户端中止之后上游一直不结束：时限一到连接被销毁，没有遗留的未处理拒绝 | TD-1405 |
| UT-11 | `logger.test.ts` | `upstream: 'identity'` 和 `connections` 的非负整数能写出；负数、小数、字符串都被丢弃 | FR-021 |
| UT-12 | `recognition.test.ts` | 假识别器先触发 `sessionStarted` 再回调成功：`start()` resolve。只回调成功、不触发 `sessionStarted`：`start()` 一直不 resolve | TD-1407 |
| UT-13 | 同上 | 建立之前收到 `canceled`（`Error`）：`start()` reject `RecognitionStartError`，`onFailure` 不被调用；建立之后收到：`onFailure` 照旧被调用 | FR-010、FR-017 |
| UT-14 | 同上 | `fetchSpeechToken`：429 时为 `kind = 'throttled'`；502、403、500、网络错误、不合格的响应体、信号中止时都为 `'unreachable'` | FR-009、FR-012、A-1 |
| UT-15 | 同上 | 已有用例在补上 `sessionStarted` 的假识别器下全部照旧通过（不改断言） | 回归 |
| UT-16 | `startPhase.test.ts` | `classifyStartFailure`：`SpeechTokenError('throttled')` 归为 `start-throttled`；`SpeechTokenError('unreachable')`、`RecognitionStartError`、普通 `Error`、非 Error 值都归为 `start-unreachable`；`START_DEADLINE_MS === 30_000` | FR-008～FR-012 |
| UT-17 | `meetingLoad.test.ts` | `fisherOneSidedP` 与已知值相符（例如 0/48 对 0/200 时 p=1，0/48 对 13/200 时 p≈0.056、大于 0.05，0/48 对 14/200 时 p≈0.045、小于 0.05）；`summarize` 按每场会议自己的 2 分钟窗口统计成功定稿数，并按分钟统计请求数（临时、定稿分开）和 `upstream_throttled` 次数；`simulateMeeting` 的发句时刻表（第 i 场 `i × 3` 秒起、每 60 秒 1 句、每 4 句 1 个临时请求）按给定参数生成 | AC-2 的判定工具 |

### 7.2 集成测试（`npm run test:integration`，真实 dev 依赖）

- **IT-1 复现：突发并发时到翻译服务的连接不超过上限**（`connectionReuse.int.test.ts`，AC-7、AC-1、FR-007）
  1. `buildRealApp()`；`resolveAll(chat 主机)` 得到翻译服务的 IP 集合。测试进程自己不直接连翻译服务，`app.inject` 也不走套接字，所以测试进程到这些 IP:443 的连接都是被测服务端的。
  2. 同时发出 200 个 `POST /api/translations`。每个请求 `kind: 'final'`、`sourceLanguage: 'en-US'`，原文是英语测试句库中的句子加编号。发出期间每 100 ms 采样一次 `establishedSockets(process.pid, ip 集合)`，直到全部完成。
  3. 断言：采样峰值小于等于 128（修复前约 200，预期失败）。
  4. 突发结束后再发 1 个定稿请求：200，以 `{"type":"done"}` 结束，译文含汉字（FR-007：服务端不需要重启）。
  5. 不断言突发中每个请求都成功：200 个超过了 20 场会议的规模，等待与超时按 FR-005 处理，且可能被配额限流。只记录 `done`、`timeout`、`upstream_throttled` 的个数，作为附件。
- **IT-2 服务端取不到语音令牌时立即回 502**（同一文件，FR-009 的服务端部分）：`buildRealApp({ AIDH_DEP_SPEECH_ENDPOINT: '127.0.0.1:1' })`，`POST /api/speech-token`（同源头）在 5 秒内返回 502 `{"error":"upstream_unavailable"}`，`speech_token_failed` 日志不含地址或密钥。
- 现有集成测试（含 `translationAbort.int.test.ts` 的“中止后照常服务”和“只记一条 `client_aborted`”）不改，应全部通过，证明 TD-1405 不改变日志与对外行为。

### 7.3 端到端用例 `tests/e2e/startFailure.spec.ts`（真实服务；故障只在被测环节注入）

通用做法：麦克风已授权（现有 `grantMicrophone`），声音素材用 `multi`。“时限内”以采集成功后的时刻（从 INSTRUMENTATION 记录的 `getUserMedia` resolve 时刻起算）为准。每例都断言 LF-001/LF-002：状态为“出错”，`#notice` 的文本恰好是规定的提示、不是“翻译已中断，请稍后重新开始。”，“开始”可用，“停止”不可用，两个输入方式单选可用，本次的音轨全部为 `ended`。

| 编号 | 情形与注入方式 | 额外断言 | 指回 |
| --- | --- | --- | --- |
| SF-1 | 服务端取不到语音令牌。本机：`test.use({ serverEnv: { AIDH_DEP_SPEECH_ENDPOINT: '127.0.0.1:1' } })`，起一个真实的服务端；远程：`page.route('/api/speech-token')` 按 §3.1 契约回 502 `{"error":"upstream_unavailable"}` | 10 秒内出错（不等满 30 秒） | AC-4、FR-009 |
| SF-2 | 服务端无响应：`page.route('/api/speech-token')` 不回复 | 小于等于 31 秒内出错（时限 30 秒，加 1 秒判定余量）；“正在启动…”期间 `#notice` 隐藏、没有其他过程提示（LF-003）。**修复前预期失败**（AC-7） | AC-5、FR-010、FR-011、R5 |
| SF-3 | 识别会话迟迟建立不起来：真实令牌，`SPEECH_SOCKET_FAULTS` 设为 `hang` | 小于等于 31 秒内出错 | AC-5、FR-010 |
| SF-4 | 识别会话建立时被明确报告失败：`SPEECH_SOCKET_FAULTS` 设为 `fail` | 10 秒内出错 | FR-010、R3 |
| SF-5 | 被按客户端限流拒绝。本机：先用同一客户端发够 120 次 `POST /api/speech-token` 耗尽额度，再点“开始”，得到真实的 429；远程：`page.route` 按契约回 429 `{"error":"rate_limited"}` 并带 `Retry-After`。远程不真正耗尽额度，以免影响同时运行的其他用例 | 提示为“请求过于频繁，请稍候再点击“开始”。” | FR-012、LF-004、R4 |
| SF-6 | “正在启动…”期间点“停止”（令牌请求不回复） | 状态为“已停止”，`#notice` 隐藏，音轨全部 `ended`；再等 31 秒，状态仍是“已停止”，没有出错提示 | FR-013 |
| SF-7 | 恢复后重新开始：先按 SF-2 不回复，到“出错”后 `page.unroute`，再点“开始” | `#notice` 隐藏，状态依次为“正在启动…”“正在听”，90 秒内出现中文定稿字幕；页面没有刷新，服务端没有重启 | AC-6、FR-015、LF-005 |
| SF-8 | 迟到的结果不改写状态：SF-2 到“出错”后，让挂起的请求以真实服务端的响应完成（`route.continue()` 改成延迟放行） | 之后 10 秒内状态一直是“出错”，`getUserMedia` 调用次数没有增加，音轨仍为 `ended` | FR-014 |
| SF-9 | 系统声音：选“系统声音”，按现有做法用播放标签页共享，令牌请求不回复 | 小于等于 31 秒内出错；共享音轨与视频轨都为 `ended`（`displayTracks`） | FR-016 |

远程模式下，SF-1、SF-5 用 `page.route` 按契约回放服务端的错误响应（测试环境不能改服务端的环境，也不能耗尽共用的额度）；用例标注 `injected-response`。服务端“取不到令牌就回 502”这一部分由 IT-2 用真实服务端证明。

### 7.4 负载验收 `tests/e2e/meetingLoad.load.ts`（ML-1，真实 `chat-model`、`speech`，可能还有 `glossary-store`）

ML-1 要证明的是连接数不随会议数和时长增长（AC-1），以及 20 场同时进行时不拒绝、不排队（AC-2、AC-3），不需要高吞吐（编码计划退回意见）。所以保持 20 场同时进行，但把每场的发句频率降到总负载明显低于测试 `chat-model` 实例配额的程度。

**配额与负载预算**（依据：`infra/chat-model/main.tf` 中 `deployment_sku = "GlobalStandard"`、`capacity = 50`；`docs/dependencies.json` 中 `chat-model` 的建议为沿用现有的 50K TPM 实例；本计划不改依赖容量）：

| 项 | 数值 | 依据 |
| --- | --- | --- |
| 配额 TPM | 50,000 | `capacity = 50`（单位为千 TPM） |
| 配额 RPM | 300 | Azure OpenAI 标准部署按每 1,000 TPM 配 6 RPM 换算（假设 H5） |
| 每个请求实际消耗 | 按 400 token 估算 | 系统提示词约 300 token，`<source>` 一句原文约 40 token，中文译文约 40 token；与 `infra/chat-model/main.tf` 注释中“每次 150～300 token”相比取偏大的值 |
| 每个请求的限流预估（最坏情况） | 按 850 token 估算 | Azure 在限流时可能按“提示词 token 加 `max_completion_tokens`（512）”预估；`max_completion_tokens` 沿用现值，不改 |

模拟会议的节奏（下文“模拟会议”）是：每场每 60 秒 1 句，每句 1 个定稿请求；每 4 句中有 1 句先发 1 个临时请求，然后中途中止。平均每场每分钟 1.25 个请求。

| 阶段 | RPM（占配额） | 实际 TPM（占配额） | 最坏限流预估 TPM（占配额） |
| --- | --- | --- | --- |
| 基准（1 场，每 5 秒 1 句，4 分钟） | 15（5%） | 6,000（12%） | 12,750（26%） |
| 负载（20 场，10 分钟） | 25（8%） | 10,000（20%） | 21,250（43%） |
| 负载期间再加步骤 3 的真实浏览器会议（最多 2 分钟） | 浏览器页面每秒 1～3 个请求，约 60～180；合计不超过 205（68%） | 一个页面约 25,000（`main.tf` 注释：1～2 个页面 30～50K TPM）；合计约 35,000（70%） | — |

除了与步骤 3 重叠的最多 2 分钟以外，负载期间留出了 80% 的实际 TPM 和 92% 的 RPM，给测试环境中同时运行的其他用例（R6）。重叠的 2 分钟里还留有约 30%。浏览器会议的请求频率由现有字幕管线决定，不属于本次范围，不改。

**模拟会议**（TD-1411）：每场用一个独立的 Playwright `APIRequestContext`，带同源头 `Origin`、`Sec-Fetch-Site: same-origin`。

1. `POST /api/speech-token` 得到 200（视为进入“正在听”，AC-2 的“没有会议被拒绝开始”），每 240 秒按 `refreshAfterSeconds` 刷新一次。
2. 句子节奏：第 i 场（i = 0～19）在负载开始后 `i × 3` 秒说第一句，之后每 60 秒说 1 句，使 20 场的请求在每分钟内均匀错开，不会同时到达。句子循环取英、日、韩测试句库，每句 15～25 个词。
3. 每场的第 4、8、12……句（每 4 句 1 句）先发临时请求，原文取这句的前一半，收到第一个 `delta` 行后中止它，模拟整句说完时临时请求还在进行。服务端按 TD-1405 在后台读完上游响应，让连接回池（假设 H3 的验证路径）。10 分钟内共约 50 次，基准中约 12 次。
4. 每句随后发定稿请求（全句原文）。定稿失败时按现有规则重试一次（可重试错误等 1 秒或 `Retry-After`）。
5. 每个定稿记录：成功（以 `done` 结束且有 `delta`）、失败（`error` 行的 `code`，或 HTTP 非 200、网络错误），以及完成时刻。`upstream_throttled`（上游 429）单独计数。

**流程**：

1. 基准：1 场模拟会议，每 5 秒 1 句，跑 4 分钟（约 48 个定稿），统计定稿失败数 / 定稿总数（意图假设 2）。基准只有 1 场，所以加快发句来得到足够的样本，请求频率仍只有约 15 RPM。
2. 负载：20 场模拟会议按上面的节奏错开开始，持续 10 分钟（约 200 个定稿）。
3. 负载开始后第 5 分钟：用 `harness` 浏览器（素材 `multi`、麦克风）点“开始”，状态到“正在听”，90 秒内出现中文定稿字幕，然后立即停止（AC-3“负载期间”）。
4. 负载结束后：同样再开一场（AC-3“结束后”）。
5. 全程每 10 秒请求一次 `/healthz`，都要 200。

**断言**：

| 断言 | 判定 | 指回 |
| --- | --- | --- |
| A1 没有会议被拒绝 | 20 场的首次令牌请求都是 200 | AC-2、FR-004 |
| A2 持续出定稿字幕 | 从每场的第一句起，把负载切成 5 个 2 分钟窗口（每个窗口 2 句）；每场在每个窗口内都至少有 1 个成功定稿。原来是“每分钟至少 1 个”，那时每分钟有约 10 句；现在每分钟只有 1 句，如果仍按每分钟判，一次偶发失败就会判 A2 不通过，而这类偶发失败本应由 A3 按比例判断。窗口内的句数（2 句）和“至少 1 个”的要求，对持续出字幕的判定强度与原来相当 | AC-2 |
| A3 失败比例不增加 | 负载期间的定稿失败比例与基准比较，单侧 Fisher 精确检验 p 不小于 0.05（不能显著地认为负载时更高）；定稿超时（`timeout`）单独做同样的比较 | AC-2、意图假设 2；见 §9 R4 |
| A4 不等连接（本机） | 每 1 秒采样被测服务端子进程（`server.pid`）到各外部服务 IP:443 的连接数，全程都**小于** 128。undici `Pool` 只在连接全部占用时才让请求排队，所以全程没到上限就说明没有请求等过连接 | AC-2“没有……因等待连接而排队”、FR-004 |
| A5 不超过上限（本机） | 上述采样与服务端日志 `upstream_connections` 中各外部服务的值都小于等于 128 | AC-1、FR-002 |
| A6 不随时长增长（本机） | 对每个外部服务，负载后半段 5 分钟的连接数最大值（`/proc` 采样与日志各算一次）不大于前半段 5 分钟的最大值 | AC-1、FR-003 |
| A7 每分钟都有记录（本机） | 负载的 10 分钟内，日志中每个外部服务至少有 9 条 `upstream_connections`（首条在启动后 60 秒，允许边界少 1 条）；`identity` 只在使用托管身份时出现 | FR-020、A-5 |
| A8 新开会议正常、机器连接没有被用光 | 步骤 3、4 都成功；所有模拟请求都得到了 HTTP 响应，没有连接错误；`/healthz` 全部 200 | AC-3、FR-006 |

断言的判定标准与原计划相同，只有 A2 的窗口随发句频率调整（见上表）。负载降低后，A3 能检出的差异由基准的样本数（约 48 个定稿）决定：基准没有失败时，负载失败比例达到约 7% 就会判为“显著更高”。原计划的基准是 3 分钟、约每 9.5 秒 1 句，约 19 个定稿；新基准的样本更多，检出能力不低于原计划，没有放宽。

**遇到 429**：如果 `upstream_throttled` 计数不为 0，用例照常判定（A3 中按失败计），不放宽任何断言。附件写明 429 出现的时刻和次数。实现会话或核验步骤按 §9 R2 以 `asks`（`decide`，`technical`）提出，附上这些证据。

远程模式（测试环境）：A1～A3、A8 照常判定。A4～A7 需要服务端进程和日志，用例写入标注 `server-log-unavailable`，在报告中写明不判定，不算通过。测试环境中“连接数不超过上限”由 `upstream-connections-over-cap` 规则在平台侧自动发现（TD-1413）。“不随时长增长”与“不等连接”在测试环境只能由本机运行和日志证明，这一点写进 §9 R3。

用例在 `test-results` 附件中输出一份统计 JSON：每分钟的请求数（临时、定稿分开）、成功和失败数（按 `code` 分）、`upstream_throttled` 次数、各个连接数，只有数字，不含原文或译文。实现报告据此写出实测的 RPM，与上面的预算对照。

### 7.5 验收标准覆盖

| 验收标准 | 证据 |
| --- | --- |
| AC-1 | ML-1 A5～A7（本机：`/proc` 加日志）；测试环境的 `upstream-connections-over-cap` 规则；IT-1；UT-1～UT-8 |
| AC-2 | ML-1 A1～A4（A4 只在本机） |
| AC-3 | ML-1 步骤 3、4，A8 |
| AC-4 | SF-1（本机为真实服务端、远程为回放契约响应），IT-2；LF-001/LF-002 在每个 SF 中 |
| AC-5 | SF-2、SF-3、SF-4、SF-8、SF-9 |
| AC-6 | SF-7；FR-007 由 IT-1 第 4 步和 UT-4 证明 |
| AC-7 | IT-1 与 SF-2 在修改前失败、修改后通过（步骤 1 和步骤 6 两次运行的记录） |
| LF-003 | SF-2（“正在启动…”期间没有提示） |
| LF-004 | SF-5 |
| LF-005 | SF-7 |
| LF-006 | ML-1 步骤 3：页面与平时相同，没有任何提示（`#notice` 隐藏） |
| LF-007 | 沿用现有的失败句显示（`failedCaption.spec.ts` 已覆盖）；超出上限这种情形，按 FR-005 走现有的超时路径，不另写用例（20 场以内不会触发，见 §9 R5） |

## 8. 宪章对照

| 条款 | 本计划 |
| --- | --- |
| 保持已批准的意图与范围 | 只改连接方式与开始阶段的失败处理；限流、时限、重试、运行中的出错处理（FR-017、FR-018）都不变；浏览器到语音识别服务的连接不动 |
| 最简单的架构 | 只用连接池与 agent 的现成能力，不加队列、熔断或新服务；上限是常量 |
| 记录重大决策 | §2 TD-1401～TD-1415，加上没有采用的 HTTP/2 |
| 凭据留在服务端，支持时用托管身份 | 认证方式不变；身份认证服务的 agent 只改连接，不碰凭据 |
| 不记录 secret 或客户内容 | 新日志只有服务名和数字，走白名单（UT-7、UT-11）；负载统计附件只有数字 |
| 每项用户可见能力有可独立执行的验收场景 | SF-1～SF-9 各自独立；ML-1 独立运行 |
| 外部集成用真实测试服务，Mock 不能代替 | IT-1、IT-2、SF、ML-1 都用真实依赖；回环假上游只用于单元测试；远程模式下回放的错误响应只代表“服务端回了错误”这一环，服务端那一环由 IT-2 用真实服务端证明 |

## 9. 风险、待验证假设与规格问题

### 9.1 待验证假设（实现中验证；附验证失败时的后备做法）

- **H1**：生产环境中 `DefaultAzureCredential` 的所有身份请求都走传入的 `agent`（E2 只在工作负载身份下验证过）。验证：实现时在 `platform-identity` 模式下跑 IT-1，看 `counts()` 中 `identity` 不为 0，`/proc` 中到身份端点的连接数与它一致。后备：如果有走不到 agent 的路径，那部分连接本来就只有个位数（令牌有缓存），在实现报告中写明，不另做处理。
- **H2**：Azure 端在 60 秒内不会关闭空闲的 keep-alive 连接；即使提前关闭，undici 也会在下一个请求时换新连接，不报错。验证：IT-1 第 4 步、ML-1 A8。后备：把 `keepAliveTimeout` 降到对端 `Keep-Alive` 提示的值（undici 本身就取两者中较小的）。
- **H3**：TD-1405 在后台读完被中止的临时请求，每次多花的上游输出约 30～60 个 token，不会明显影响配额。验证：ML-1 负载中约 50 次中止的临时请求（§7.4 模拟会议第 3 点）之后 A3 不变差，在实现报告中写出实测结果。后备：只对还没收到响应头的请求保持原行为（直接中止），已在读流的照旧读完。
- **H4**：真实浏览器中 Speech SDK 1.53 的 `sessionStarted` 在每次成功建立时都会触发（E4 是读源码得到的结论）。验证：现有的麦克风、系统声音端到端用例（`microphone`、`system`、`captionFlow` 等）全部通过。后备：再接受 `Connection.fromRecognizer(recognizer).connected` 事件作为“已建立”的信号。
- **H5**：测试 `chat-model` 部署（GlobalStandard，`capacity = 50`）的 RPM 配额按 Azure 标准换算为 300（每 1,000 TPM 配 6 RPM）。本会话看不到实例的实际配额（没有注入 `AIDH_DEP_*`，也不执行云命令）。佐证：现有浏览器用例的单个页面每秒发 1～3 个请求（`infra/chat-model/main.tf` 注释），能在该实例上稳定通过，说明 RPM 配额远高于 60。如果实际只有 50 RPM（每 1,000 TPM 配 1 RPM 的换算），ML-1 负载期间的 25 RPM 仍只占一半，但与步骤 3 的浏览器会议重叠时会超出。验证：实现时看 ML-1 附件中的 `upstream_throttled` 计数。后备：按 R2 以 `asks` 提出，不改节奏和断言。

### 9.2 风险

- **R1 新依赖**：`undici` 7 引入了第二套 HTTP 客户端。它的大版本不随 Node 自动升级，以后升级 Node 时需要留意它的 `engines`。
- **R2 `chat-model` 容量**：ML-1 按配额定节奏（§7.4 的预算表）：负载期间模拟会议约 25 RPM、实际约 1 万 TPM，分别占配额 300 RPM、50K TPM 的 8% 和 20%；按最坏限流预估约 21K TPM（43%）；与步骤 3 的真实浏览器会议重叠的最多 2 分钟里，合计约 35K TPM（70%）。依赖容量不改（编码计划退回意见）。如果仍出现 429（`upstream_throttled` 计数不为 0，例如测试环境中同时运行的其他用例占用了配额，见 R6），按依赖规则以 `asks`（`decide`，`technical`）提出，写明依赖名、环境、429 的时刻与次数、当时的请求频率，由技术负责人决定。不降低会议规模（20 场，人的第 2 条消息 Q1），也不放宽断言。
- **R3 测试环境的证据**：测试环境的服务端日志与进程对核验会话不可见，所以 AC-1 的“不随时长增长”与 AC-2 的“不等连接”在测试环境只能间接证明（平台规则加本机运行）。第 9 步核验可能把这两部分判为 `unverifiable`（`test-gap`），由产品负责人在验收时决定是否接受。本计划不为此新增对外端点（spec 已把运维视图列为范围外）。
- **R4 “不增加”的判定方式**：AC-2 说“比例不增加”，本计划判为“统计上不能认为负载时更高”（单侧 Fisher p 不小于 0.05）。如果严格按点估计比较，一次偶发失败就会误判。在 §7.4 写明，由技术负责人在批准时确认。
- **R5 超出 20 场的情形（FR-005、LF-007）**：没有在真实服务上专门测。在 20 场以内不会触发；真实服务在 128 个以上的并发下多半先限流。机制由 UT-1、UT-3 证明（排队、在原时限内超时），超时后的显示沿用现有的 `failedCaption` 用例。
- **R6 测试环境中的并发干扰**：ML-1 与全量端到端命令、冒烟会同时在测试环境运行（`runtime/candidate.md`）。ML-1 自身只占 `chat-model` 配额的约 20%（R2），但与其他用例的浏览器页面同时运行时，合计仍可能接近配额，让其他用例的翻译变慢或出现 429；其他用例也会抬高 ML-1 的失败基准。基准与负载在同一次运行中、同一环境下测得，所以两者受到的干扰相近。如果测试环境因此不稳定，技术负责人可以在批准时决定把 ML-1 移出 `functionalTests`，只作为第 9 步的核验命令。
- **R7 运行成本**：ML-1 每次约 19 分钟，只在本交付的 `functionalTests` 中运行，不进入以后每次都跑的全量命令（TD-1414）。翻译调用总量约 15 × 4 + 25 × 10 + 浏览器两场，约 500 次，按 400 token 计约 20 万 token。

### 9.3 规格中需要技术负责人知悉的问题（不阻断，按下列做法实现）

- FR-020 选择用服务端日志作为 AC-1 的核验依据，但核验环境读不到日志（见 R3）。本计划在部署声明中加了平台规则（TD-1413）作为补充，没有改动规格。
- A-1 把 403（同源校验不通过）也算作“连不上服务”。这种情况只在被嵌入或跨站时出现，正常页面不会遇到，按 A-1 实现。

## 10. 拆分建议

不拆分。服务端（步骤 1～3）与浏览器（步骤 4～6）相互独立，各约 300～500 行改动（含测试），负载用例（步骤 7）约 400 行，一次实现可以完成。如果实现会话耗时超出预期，可以按步骤顺序提交；提交只按验收标准分组，不跨交付。
