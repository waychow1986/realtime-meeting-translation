# 编码计划：语音转文字和对话模型服务改为用托管身份访问（Feature 016-v1）

> 依据：意图第 3 版（已接受，Q1 已有答案：去掉密钥方式）、`spec.md`（FR-001～FR-020、AC-1～AC-8、A-1～A-5）、系统现状 `.ai-delivery/system-current.md`（下称“现状”）与仓库代码。现状中已有的约定沿用：模块划分、`AIDH_DEP_<依赖>_<字段>` 变量、`sharedDefaultCredential`、连接池、日志白名单、测试与命令。本计划只写本次改什么。

> **第 2 版修订（准备依赖退回）**：技术负责人在第 6 步反馈 speech 探测两次都是 401，要求核实 Entra 身份下取得语音令牌的正确方式，并先在 dev 实例上证明。本版在 dev 实例上做了实验（§1）：H-1 被证伪，原因已查明。**speech 的方案需要技术负责人在 D-1 中做出决定（§9.0）**，本步骤以 `needs-answer` 结束。与 D-1 无关、已在 dev 上证明的改动已经写入本版：探测脚本增加诊断（TD-1612），测试语音合成改为经自定义子域用 Entra 令牌认证，并删除 `TTS_HOST`（TD-1609、TD-1613）。chat-model 不受影响。

> **第 3 版修订（D-1 已由技术负责人回答：选 A）**：`docs/dependencies.json` 中 speech 的 `identityAccess.role` 已改为 “Cognitive Services User”，`resource` 仍为 `resourceId`，范围只限这一个语音账户（TD-1614）。`recommendation.reason` 同步改写。探测脚本成功时的说明里写出“STS issueToken 返回 200”，第 6 步的探测结果因此可以直接证明 ①（TD-1615）。按回答 ②，§9.0 说明了为什么没有选更窄的语音角色。按回答 ③，§9.3 记录对意图假设 1 的修订。其余设计、假设与验收标准都不变。本版重新对 dev 运行了探测：仍然是 `401 (PermissionDenied)`。这符合预期，因为新角色要在第 6 步由平台授权后才生效。

> **第 4 版修订（处理计划评审的观察项，不改设计）**：
> 1. 改正说明文档步骤（§4 步骤 7）和 §6.6 中测试素材合成的写法，与 TD-1609 一致：用托管身份取得的 Entra 令牌直接调用自定义子域的语音合成，不经 STS。
> 2. 更新 H-4 中过时的角色说法。
> 3. §9.0 补充为什么不用自定义角色。
> 4. §7.3 写明测试环境上 AC-6 页面部分的证据性质，并要求实现报告照写。
>
> 本版对 dev 再运行两个探测：speech 仍是 `401 (PermissionDenied)`，诊断握手为 101，说明新角色还没有授权；chat-model 为 `authenticated: true`。代码设计、依赖声明、探测脚本和验收标准都不变。

回退方式：回退合并提交。本次不改数据结构，不写业务数据。依赖绑定的认证方式保持 `platform-identity`，回退后的旧代码同样支持这种方式，所以回退不需要改绑定。有一处撤不回：如果在第 6 步按新的 IaC **新建**了 speech 或 chat-model 实例，这些实例关闭了密钥认证，也没有 `key` 输出。回退后，旧依赖声明里的 `KEY` 映射在这些实例上取不到值。回退后仍要用 `platform-identity` 绑定，不能改回 `credential`。这是组织策略本身的结果，与回退无关。第 2 版补充：回退后，旧的 `tests/support/tts.ts` 会读取 `AIDH_DEP_SPEECH_TTS_HOST`，而这个字段已从声明中删除。这只影响测试素材的合成，不影响服务。回退时，旧代码的测试需要旧版依赖声明重新绑定这个字段。

## 0. 结论摘要

- **服务端**：`speech` 和 `chat-model` 的认证配置只接受 `platform-identity`，不再读取 `AIDH_DEP_SPEECH_KEY`、`AIDH_DEP_CHAT_MODEL_KEY`。取值为 `credential` 或其他值时，服务记一条 `config_invalid`，只列变量名，然后以退出码 1 结束（FR-002、AC-8）。删除按密钥生成鉴权头的代码路径（`staticHeaderAuth`）。`glossary-store` 的两种认证方式不变（FR-004）。
- **托管身份访问本身不用新写**。现有的 `identityAuth()` 已经用进程内唯一的 `DefaultAzureCredential` 取 Entra 令牌，并以 `Authorization: Bearer` 调用 STS 和模型（现状 §5.3、§12）。取令牌失败时会抛错，这个错误落在令牌服务和翻译器已有的 `try` 中，按现有的 502 和 `upstream_unavailable` 处理（AC-6 的行为现在已经成立，本次只补证明）。
- **测试与运维**：
  - 两个探测脚本默认走托管身份，并删除密钥分支（FR-015、FR-016）。
  - 两份 Terraform 改为 `local_auth_enabled = false`，删除 `key` 输出（FR-018）。
  - `docs/dependencies.json` 删除两项依赖的 `KEY` 接入字段和映射（FR-019）。
  - `README.md` 同步改写（FR-020）。
  - 测试中的泄露扫描辅助 `SecretScanner` 原来只认 `_KEY` 变量的值。环境里没有这两个密钥时，它会直接报错，因此改为同时按签发方识别 Entra 访问令牌（AC-4）。
- **证明**：
  - 单元测试覆盖配置、鉴权头、失败映射、日志不含令牌、探测脚本（用假的 `curl`）和声明文件的静态检查。
  - 新增集成测试，用 dev 真实实例和真实托管身份证明 AC-2、AC-4 和 AC-6 的服务端部分，其中“没有权限”用受众不对的真实 Entra 令牌产生真实的 401。
  - 新增一个端到端用例：本地模式下，服务的托管身份取不到令牌时，页面按“开始失败”处理。
  - 全量端到端用例在关闭密钥认证的测试实例上全部通过（AC-3）。
- **D-1（第 2 版提出，第 3 版已决定：A）**：在 dev 实例上，“Cognitive Services Speech User” 的 Entra 令牌可以直接用于实时识别（WebSocket 101）和语音合成（200），但 STS `issueToken` 以 `401 PermissionDenied` 拒绝把它换成短时语音令牌（§1 E-1～E-6）。微软文档给的两种 Entra 用法都会让浏览器拿到 Entra 令牌本身，违反意图“不做的事”第 3 条和 AC-4。技术负责人选 A：speech 的 `identityAccess` 改为 “Cognitive Services User”，范围只限这个语音账户；STS 路线和其余设计不变。第 6 步平台授权后，探测中 STS `issueToken` 返回 200 即证明可用（H-6）。
- 不需要拆分。计划不比规格窄。第 6 步准备依赖时，技术负责人**必须**为两个依赖的 dev 和 test 都选 `platform-identity`（§5.1），这是配置要求，不是待决问题。

## 1. 一次性实验

第 1 版没有做实验，因为当时没有注入 `AIDH_DEP_*`。第 2 版的会话注入了 dev 绑定（`platform-identity`）和本项目的 workload identity，所以在 dev 的 speech 实例上做了下面的实验。实验脚本放在仓库外的临时目录，结束前已删除；不打印令牌，只记录 HTTP 状态和错误码。Entra 令牌的作用域为 `https://cognitiveservices.azure.com/.default`，令牌声明为 `aud=https://cognitiveservices.azure.com`，`iss=https://sts.windows.net/<租户>/`，`idtyp=app`。

| 编号 | 请求 | 结果 | 结论 |
| --- | --- | --- | --- |
| E-1 | `POST https://<自定义子域>/sts/v1.0/issueToken`，`Authorization: Bearer <Entra>`（应用和探测脚本现在的做法） | **401** `{"error":{"code":"PermissionDenied","message":"Principal does not have access to API/Operation."}}` | 复现了第 6 步的结果。错误是“主体无权执行该操作”（授权），不是“令牌无效”（认证），见 E-5 对照 |
| E-2 | `GET https://<自定义子域>/tts/cognitiveservices/voices/list` 和 `GET https://<自定义子域>/speechtotext/v3.2/models/base?top=1`，Bearer Entra | 都是 **200** | 身份对这个资源有数据面权限，角色已经生效 |
| E-3 | `POST https://<自定义子域>/tts/cognitiveservices/v1`（SSML，`riff-16khz-16bit-mono-pcm`），Bearer Entra | **200**，`audio/x-wav` | 测试素材可以不经 STS，直接用 Entra 令牌合成（TD-1609） |
| E-4 | `wss://<区域>.stt.speech.microsoft.com/speech/universal/v2?Ocp-Apim-Custom-Domain-Name=<自定义子域>`，Bearer Entra | **101** | 实时识别和语言识别端点接受这个身份的 Entra 令牌，这就是文档中 Speech SDK 用 `TokenCredential` 加自定义域名端点的做法：`wss://<自定义子域>/stt/speech/universal/v2` 返回 301，重定向到这个地址，并把 Entra 令牌放在查询串里。去掉 `Ocp-Apim-Custom-Domain-Name` 时返回 401；对区域合成主机直接用 Entra 令牌也返回 401 |
| E-5 | STS 与区域 WebSocket，`Authorization: Bearer aad#<资源 ID>#<Entra>`，资源 ID 由订阅、猜测的资源组和账户名拼成 | STS 返回 **401** “invalid subscription key or wrong API endpoint”；WebSocket 返回 **401** | 资源 ID 不对时，错误文字和 E-1 不同，说明 E-1 中的 Entra 令牌已经通过认证。真实资源 ID 要读 ARM 才能拿到（本会话不执行云命令），所以 `aad#` 用法**没有验证**。不过这种用法交给浏览器的同样是 Entra 令牌，见 §9.0 选项 C |
| E-6 | 修订后的探测脚本 `infra/probes/speech.sh`，用 dev 的注入变量运行 | 退出码 0，`reachable: true`，`authenticated: false`，两条约束 `unsatisfied`，说明为 `STS issueToken returned HTTP 401 (PermissionDenied); diagnostic: universal/v2 with the Entra token sent directly returned HTTP 101 -> the identity can use real-time STT but STS refuses to exchange its Entra token (role lacks the STS token operation)`；结果文件中没有令牌 | 探测脚本如实反映应用路线走不通，并给出可以区分原因的证据（TD-1612） |

**结论**：微软文档没有写 STS 接受 Entra 令牌，dev 实例上实测也不接受（在 “Cognitive Services Speech User” 角色下）。文档给的两种 Entra 用法（E-4 和 E-5）都把 Entra 令牌交给识别端点；在本应用中，连接识别端点的是浏览器，所以这两种用法都会让浏览器拿到 Entra 令牌。H-1 不成立。H-2 不再相关，因为还没有拿到 STS 令牌。其余待验证假设见 §9.1。

E-1 的错误是授权失败。这说明 STS 换取令牌需要一个 “Cognitive Services Speech User” 不包含的数据操作。“Cognitive Services User” 的数据操作是 `Microsoft.CognitiveServices/*`，应当包含它。但本会话不能授予角色（`execution/cloud.md` S-3），这一点只能在第 6 步按新声明授权后，由平台探测证明。因此写成待验证假设 H-6，并配合 D-1。

第 3 版（D-1 选 A 之后）用修订后的探测脚本对 dev 再运行一次：退出码 0，说明仍是 `STS issueToken returned HTTP 401 (PermissionDenied); diagnostic: … returned HTTP 101 -> …`。新声明还没有经平台授权，所以这个结果符合预期，不改变结论。另用假的 `curl` 在本机离线运行成功路径：两条约束为 `satisfied`，说明以 `STS issueToken returned HTTP 200 for the managed identity's Entra token` 开头，结果文件中没有假令牌（TD-1615）。

## 2. 技术决定

| 编号 | 决定 | 理由 / 指回 |
| --- | --- | --- |
| TD-1601 | `src/server/config.ts`：新增类型 `IdentityAuthConfig = { mode: 'platform-identity' }`。`AppConfig.speech.auth`、`AppConfig.chat.auth` 的类型改为它，`glossary.auth` 仍是原来的 `AuthConfig` 联合类型。新增内部函数 `identityOnlyAuth(prefix)`：`<prefix>_AUTH_MODE` 沿用 `required()`，缺失或为空时记变量名（A-1）；有值但不等于 `platform-identity` 时，也只记 `<prefix>_AUTH_MODE` 这个变量名（FR-002）。这个函数**不读取** `<prefix>_KEY`（A-2：设置了也不使用、不记录，也不因此拒绝启动）。`glossary-store` 继续用原来的 `auth()` | FR-002、FR-003、FR-004、FR-005、AC-1、AC-8；人的答案 Q1 |
| TD-1602 | `src/server/auth/azureAuth.ts`：删除 `staticHeaderAuth`，`AuthProvider.mode` 的类型收窄为 `'platform-identity'`。`speechAuth(_config: IdentityAuthConfig)`、`chatAuth(_config: IdentityAuthConfig)` 都返回 `identityAuth()`。保留参数是为了在类型上保证调用方传入的配置只能是托管身份，同时调用点不用改（`services.ts`、`tests/support/tts.ts`、两个集成测试）。`identityAuth()`、`sharedDefaultCredential()`、作用域 `https://cognitiveservices.azure.com/.default` 都不变 | FR-001、FR-013；生产代码里不再有按密钥生成鉴权头的代码，不会被配错（Q1 的理由） |
| TD-1603 | 托管身份失败时，不新增任何处理：<br>• 令牌服务 `issueOnce` 在 `try` 内 `await options.auth.headers()`。取令牌时抛错，或 `getToken` 返回 `null` 时 `identityAuth` 抛出 `Error('managed identity token unavailable')`，都转成 `UpstreamError('speech-sts')`，按现有规则重试 1 次（A-5）。之后 `/api/speech-token` 返回 502 `upstream_unavailable`，并记 `speech_token_failed`，其中 `authMode: platform-identity`，`errorClass` 只有错误名。<br>• STS 以 401/403 拒绝时，按现有 `!response.ok` 处理，日志里只有 `upstreamStatus`。<br>• 翻译器在 `try` 内取鉴权头，失败时返回 `upstream_unavailable`；模型以 401/403 拒绝时，按现有 `mapHttpStatus` 处理（A-4）。<br>单元测试和集成测试会把这些钉住（§7） | FR-010、FR-011、FR-012、AC-6；改动最少，错误码不变 |
| TD-1604 | 日志：`authMode` 白名单的取值集合 `['credential','platform-identity']` 不变（FR-009 要求取值集合不变）；speech 与 chat 相关日志的 `authMode` 现在恒为 `platform-identity`。`services.ts` 的 `identityInUse` 表达式不改，结果恒为 true，`upstream_connections` 中因此始终有 `identity` 一项（意图假设 3） | FR-009 |
| TD-1605 | 探测脚本 `infra/probes/speech.sh`、`infra/probes/chat-model.sh`：<br>• `AUTH_MODE` 缺省值从 `credential` 改为 `platform-identity`。<br>• 删除 `credential` 分支。脚本不再引用 `AIDH_DEP_*_KEY`，也不再生成 `Ocp-Apim-Subscription-Key` / `api-key` 头。<br>• `platform-identity` 以外的任何取值（含 `credential`）：不发任何网络请求，写入 `reachable: false`、`authenticated: false`，每条约束的说明固定为 `auth mode not supported: only platform-identity is accepted`（不回显取值），以 0 退出。<br>• 取 Entra 令牌（先 workload identity，再 IMDS）、取不到令牌时的处理、STS / WebSocket / Chat Completions 的约束判定都不改 | FR-015、FR-016、FR-017、A-3、AC-5 |
| TD-1606 | Terraform `infra/speech/main.tf`、`infra/chat-model/main.tf`：`local_auth_enabled = false`，同时把注释改为“组织策略已关闭密钥认证，只用 Microsoft Entra（platform-identity）”；删除 `output "key"`。资源种类、SKU、自定义子域（Entra 换取 STS 令牌必需）、公网访问、模型部署与容量、其余输出都不变。`infra/glossary-store` 不改 | FR-018、AC-5；意图“不做的事”第 1、4 条 |
| TD-1607 | `docs/dependencies.json`：删除 `speech`、`chat-model` 两项中 `access.fields` 的 `KEY`，以及 `cloud.connection.KEY`。`recommendation.reason` 中“认证推荐 platform-identity，credential 同样支持”改为“认证只用 platform-identity：组织策略已关闭这两个资源的密钥认证，应用配置为 credential 时拒绝启动”。`identityAccess` 角色（speech 的角色在第 3 版另按 D-1 改，见 TD-1614）、约束、`realInstance`、`probe.path`、`sharing` 和 `glossary-store` 整项都不变 | FR-019、AC-5 |
| TD-1608 | 测试泄露扫描 `tests/support/secretScan.ts`：<br>• 新增模式规则 `entra-access-token`：在文本中找 JWT（`eyJ…​.eyJ…​.…`），把载荷按 base64url 解码。`iss` 以 `https://sts.windows.net/` 或 `https://login.microsoftonline.com/` 开头的，判为 Entra 访问令牌。命中记录只含规则名与位置，不含令牌。<br>• 去掉“没有 `_KEY` 值就抛错”的构造检查。`_KEY` 变量的值仍作为查找目标（`glossary-store` 用 `credential` 时还会有）；模式规则始终生效，所以扫描不会落空。<br>远程模式（测试环境）下，服务的 Entra 令牌由服务身份取得，测试进程拿不到它的值，只能按签发方识别 | AC-4、FR-012；现有 `captions`、`pip`、`system` 端到端用例和 `translation.int` 集成测试里的扫描，在没有这两个密钥时仍能运行（AC-3） |
| TD-1609 | （第 2 版改）`tests/support/tts.ts`：不再向 STS 换取令牌。合成改为调用 `POST https://<AIDH_DEP_SPEECH_ENDPOINT>/tts/cognitiveservices/v1`，请求头取 `speechAuth(config.speech.auth).headers()`，也就是 `Authorization: Bearer <Entra 令牌>`。SSML、输出格式、`User-Agent`、60 秒时限和重试规则都不变。删除 `createSpeechTokenService` 的导入和模块级 `tokenService`，并改写注释 | FR-013、AC-3；E-3 已在 dev 上证明。合成素材因此不受 D-1 影响，第 1 版的 H-4 风险也随之消除 |
| TD-1612 | （第 2 版新增，本计划已改）`infra/probes/speech.sh`：判定标准仍是应用的路线，即 Entra → STS → 短时令牌 → WebSocket 101。STS 不返回 200 时：<br>• 说明中写 HTTP 状态和响应体里的 `error.code`，只保留字母、数字、`_`、`-`，最长 40 个字符，不复制整个响应体。<br>• 再做一次诊断握手：Entra 令牌直接发往区域主机的 `/speech/universal/v2?Ocp-Apim-Custom-Domain-Name=<自定义子域>`，把诊断的状态写进说明；返回 101 时，补充一句“身份可用于实时识别，但 STS 拒绝换取令牌”。诊断**不会**让约束判为 `satisfied`。<br>• 两个握手共用新函数 `ws_handshake_with <头文件> <路径>`，只取状态码，丢弃响应体（重定向响应中会带令牌）。 | AC-5、FR-015、FR-017；第 6 步的反馈要求“据此修订探测脚本”；E-6 |
| TD-1613 | （第 2 版新增，本计划已改）删除不再使用的接入字段 `TTS_HOST`：从 `docs/dependencies.json` 的 `speech.access.fields` 和 `cloud.connection` 中删除，同时删除 `infra/speech/main.tf` 的 `output "ttsHost"`。`ENDPOINT` 的用途说明补上“测试以 Entra 令牌调用其语音合成”。平台只放行目标字段，所以少一个对外地址 | TD-1609 之后没有代码再读取 `AIDH_DEP_SPEECH_TTS_HOST`；最简单做法 |
| TD-1614 | （第 3 版新增，本计划已改）`docs/dependencies.json` 中 speech 的 `cloud.identityAccess` 改为 `[{ "role": "Cognitive Services User", "resource": "resourceId" }]`，授权范围只限 `infra/speech` 输出的这一个语音账户。`recommendation.reason` 写明角色和理由，并说明第 6 步要为 dev 和 test 的探测身份与服务身份按此授权。chat-model 仍为 “Cognitive Services OpenAI User”，`glossary-store` 不变。IaC 不创建角色分配（S-3、T-8），授权由平台按声明执行 | 技术负责人对 D-1 的回答（选 A）；E-1～E-6；AC-2、AC-5 |
| TD-1615 | （第 3 版新增，本计划已改）`infra/probes/speech.sh`：STS 返回 200 之后，两条约束的说明都以 `STS issueToken returned HTTP 200 for the managed identity's Entra token; ` 开头，后接 WebSocket 握手结果。判定规则、失败路径和诊断都不改 | 技术负责人回答 ①：在第 6 步探测里确认 `issueToken` 返回 200 |
| TD-1610 | `docs/deployment.json` 不改：其中没有任何关于认证方式的说明（服务描述只写到“身份认证服务的连接复用”，现在仍然成立）；全量端到端命令也不变，本次新增的端到端用例写在已列入命令 `141` 的 `startFailure.spec.ts` 中，`e2eCommands.test.ts` 的覆盖规则不受影响 | FR-020（没有需要改的说明）；最简单做法 |
| TD-1611 | 不新增依赖、npm 包、日志事件、接口或产品配置项。仓库已有的持续集成、`Dockerfile`、部署脚本不改 | 范围控制；宪章“最简单架构” |

## 3. 接口契约与数据模型

### 3.1 对外接口：不变

`GET /healthz`、`POST /api/speech-token`、`POST /api/translations`、`/api/glossary*` 的路径、请求与响应字段、错误码都与现状 §6 相同。下面列出本次涉及的部分，作为核对依据：

| 接口 | 成功 | 托管身份取不到令牌 / 上游拒绝该身份时 |
| --- | --- | --- |
| `POST /api/speech-token` | 200 `{ token, sttEndpoint, candidateLanguages, segmentationSilenceMs, refreshAfterSeconds: 240 }`；`token` 是 STS 签发的短时语音令牌（JWT，签发方不是 Entra） | 502 `{"error":"upstream_unavailable"}`；日志 `speech_token_failed`（`upstream: speech-sts`、`errorCode: upstream_unavailable`、`authMode: platform-identity`、可选 `upstreamStatus`、`errorClass`） |
| `POST /api/translations` | 200 NDJSON `delta`… `done` | 取不到令牌：NDJSON `{"type":"error","code":"upstream_unavailable"}`；401/403：按现有 `mapHttpStatus` 给出的错误码（不新增错误码，A-4）；日志 `upstream_error`，与现状相同 |

### 3.2 服务端到上游（服务之间）的契约

| 上游 | 请求 | 认证头（本次之后唯一的方式） |
| --- | --- | --- |
| speech STS | `POST https://<AIDH_DEP_SPEECH_ENDPOINT>/sts/v1.0/issueToken`，空请求体 | `Authorization: Bearer <Entra 令牌，作用域 https://cognitiveservices.azure.com/.default>`。按 D-1 的决定（A），身份在这个语音账户上具有 “Cognitive Services User” 角色（TD-1614）；只有 “Speech User” 时，dev 实测返回 401 `PermissionDenied`（E-1） |
| chat-model | `POST https://<AIDH_DEP_CHAT_MODEL_ENDPOINT>/openai/v1/chat/completions`（流式，请求体不变） | `Authorization: Bearer <Entra 令牌>`（同上作用域） |
| speech TTS（仅测试，第 2 版改） | `POST https://<AIDH_DEP_SPEECH_ENDPOINT>/tts/cognitiveservices/v1` | `Authorization: Bearer <Entra 令牌>`，不经 STS（E-3：200） |
| speech STT（浏览器直连） | `wss://<STT_HOST>/speech/universal/v2` | STS 短时语音令牌（不变） |

不再出现的请求头：`Ocp-Apim-Subscription-Key`、`api-key`。

### 3.3 运行时配置（只列变化，其余见现状 §5.2）

| 变量 | 改动后的规则 | 不合要求时 |
| --- | --- | --- |
| `AIDH_DEP_SPEECH_AUTH_MODE` | 必填，只接受 `platform-identity` | 缺失、为空、`credential` 或其他值：`config_invalid`，`configKeys` 含 `AIDH_DEP_SPEECH_AUTH_MODE`，退出码 1 |
| `AIDH_DEP_CHAT_MODEL_AUTH_MODE` | 同上 | 同上，变量名为 `AIDH_DEP_CHAT_MODEL_AUTH_MODE` |
| `AIDH_DEP_SPEECH_KEY`、`AIDH_DEP_CHAT_MODEL_KEY` | 不再读取；设置了也不使用、不记录、不影响启动（A-2） | — |
| `AIDH_DEP_GLOSSARY_STORE_AUTH_MODE`、`AIDH_DEP_GLOSSARY_STORE_KEY` | 不变：`credential`（需要 `KEY`）或 `platform-identity` | 不变 |

托管身份由运行环境提供，`DefaultAzureCredential` 读取平台注入的 `AZURE_CLIENT_ID`、`AZURE_TENANT_ID`、`AZURE_FEDERATED_TOKEN_FILE`、`AZURE_AUTHORITY_HOST`（workload identity）或 IMDS。应用不声明、也不读取其他身份配置（与现状相同）。

### 3.4 代码内的类型（`src/server/config.ts`、`src/server/auth/azureAuth.ts`）

```ts
export type IdentityAuthConfig = { mode: 'platform-identity' };
export type AuthConfig = { mode: 'credential'; key: string } | IdentityAuthConfig; // 只剩 glossary 使用 credential
// AppConfig.speech.auth: IdentityAuthConfig; AppConfig.chat.auth: IdentityAuthConfig; AppConfig.glossary.auth: AuthConfig

export interface AuthProvider { readonly mode: 'platform-identity'; headers(): Promise<Record<string, string>>; }
export function identityAuth(credential?: TokenCredentialLike): AuthProvider; // 不变
export function speechAuth(_config: IdentityAuthConfig): AuthProvider;        // = identityAuth()
export function chatAuth(_config: IdentityAuthConfig): AuthProvider;          // = identityAuth()
// 删除：staticHeaderAuth
```

### 3.5 探测结果（`$AIDH_PROBE_RESULT`，格式不变）

| 情况 | `reachable` | `authenticated` | 每条约束 `status` / `evidence` |
| --- | --- | --- | --- |
| 认证方式未设置或为 `platform-identity`，取到令牌并通过 | 按实际 | `true` | 与现状判定方法相同 |
| 认证方式为其他值（含 `credential`） | `false` | `false` | `unsatisfied` / `auth mode not supported: only platform-identity is accepted` |
| 取不到托管身份令牌 | 按 STS / 模型主机是否应答 | `false` | `unsatisfied` / 现有文字 `auth mode platform-identity but no identity token could be obtained in the probe environment` |

### 3.6 持久数据

本次没有改动：没有新的业务数据，术语表文档、浏览器本地存储与字幕记录都不受影响。

## 4. 改动的文件与顺序

每一步结束时，`npm run lint`、`npm run typecheck`、`npm test` 通过后，按验收标准在本地提交。

### 步骤 1：验证假设 H-1、H-2（dev 实例，真实托管身份）

- 第 2 版说明：H-1 在只有 “Speech User” 时已被证伪（§1）。第 3 版：D-1 已选 A。进入实现的前提是第 6 步平台已按 “Cognitive Services User” 授权，并且探测通过，说明中写有 `STS issueToken returned HTTP 200`（H-6）。
- 先写新集成测试 `tests/integration/managedIdentity.int.test.ts` 中的 MI-1、MI-2（§7.2），在**旧代码**上对 dev 实例运行。旧代码在 `platform-identity` 下已能运行；第 6 步要求 dev 绑定为 `platform-identity`。
- 预期：两项都通过。H-6：授予 D-1 中选定的角色后，STS 接受 Entra 令牌，识别主机接受换来的短时令牌。H-2：STS 令牌的签发方不是 Entra。如果 MI-1 仍然返回 401，说明 D-1 的前提不成立：停止实现，提交已做的改动，以 `replan` 结束，附上状态码与错误码。
- 这一步只运行不依赖 `entra-access-token` 规则的断言：字段、101 握手、令牌值比较、`iss` 解码。`SecretScanner` 的断言在步骤 4 之后补跑。

### 步骤 2：单元测试先行（在旧代码上运行，确认失败）

- `tests/unit/config.test.ts`：基准环境改为两项依赖都用 `platform-identity`、不设 `_KEY`。新增 CFG-1～CFG-5（§7.1），其中 CFG-2、CFG-3 在旧代码上会失败。
- `tests/unit/tokenService.test.ts`、`tests/unit/translator.test.ts`：把 `staticHeaderAuth(...)` 换成 `identityAuth(假凭据)`，断言发出的是 `Authorization: Bearer unit-entra-token`、不带 `Ocp-Apim-Subscription-Key` / `api-key`。新增取令牌失败的用例 TOK-1、TRN-1。
- `tests/unit/app.test.ts`、`tests/unit/glossaryApi.test.ts`：测试配置中，speech、chat 改为 `platform-identity`、去掉两个 `_KEY`；`glossary-store` 的取值保持原样。新增 APP-1、APP-2。
- 新增 `tests/unit/probes.test.ts`（PRB-1～PRB-4）、`tests/unit/keylessDeclarations.test.ts`（DEC-1～DEC-3）、`tests/unit/secretScan.test.ts`（SCN-1～SCN-3）。

### 步骤 3：服务端实现

1. `src/server/config.ts`（TD-1601）。
2. `src/server/auth/azureAuth.ts`（TD-1602）。
3. `src/server/services.ts`、`src/server/http/app.ts`、`src/server/main.ts`：预期不用改（类型兼容）。typecheck 报错时只做类型上的调整。

### 步骤 4：测试辅助

1. `tests/support/secretScan.ts`（TD-1608）。
2. `tests/support/tts.ts`：改为经自定义子域、用 Entra 令牌合成（TD-1609）。完成后在 dev 上运行 `speechRecognition` 集成测试，确认素材能合成。
3. 先 `npm run build`，再跑 `npm run test:integration`：现有集成测试与 MI-1～MI-7 全部通过。MI-6、MI-7 运行构建产物。

### 步骤 5：探测脚本、IaC 与依赖声明（本计划已完成，实现不改）

1. `infra/probes/speech.sh`、`infra/probes/chat-model.sh`（TD-1605）：本计划已改。第 1 版会话已在没有网络请求的情况下，以 `credential` 运行两者，结果符合 §3.5 第 2 行，退出码 0。`speech.sh` 的诊断（TD-1612）已在第 2 版中对 dev 实例运行过，结果见 E-6。
2. `infra/speech/main.tf`、`infra/chat-model/main.tf`（TD-1606、TD-1613）：本计划已改。
3. `docs/dependencies.json`（TD-1607、TD-1613）：本计划已写入。speech 的 `identityAccess.role` 已按 D-1 的回答（A）在第 3 版改为 “Cognitive Services User”（TD-1614），实现不改。`infra/probes/speech.sh` 成功说明的改动（TD-1615）同样已在第 3 版完成。

这些文件属于编码计划（见 `runtime/dependency-declaration.md`）。实现时如发现需要再改，属于实质变化，提交已做的改动后以 `replan` 结束。实现只为它们补单元测试 PRB-1～PRB-4、DEC-1～DEC-3。

### 步骤 6：端到端用例

- `tests/e2e/startFailure.spec.ts` 新增 E2E-1（§7.3）。
- 本地跑 `startFailure.spec.ts`、`captions.spec.ts`、`microphone.spec.ts`、`pip.spec.ts`。用 `e2e-run.sh` 对本地构建运行全量端到端，需要先设置 `AIDH_SERVICE_WEB_URL`，所以改为用 `npm run test:e2e` 抽跑全量。
- 实现说明（非实质偏离）：按平台规则，会话中只运行本次新写的端到端用例 E2E-1（本地模式，以及经 `e2e-run.sh` 的远程模式）；`captions`、`microphone`、`pip` 等既有用例与全量端到端由平台准备测试环境时执行（AC-3）。MI-3～MI-5 换入失败身份的方式放在 `tests/support/realApp.ts` 的 `speechAuth`、`chatAuth` 选项中。

### 步骤 7：说明文档

- `README.md`：
  - 配置表第 31～32 行：两项依赖只列 `..._AUTH_MODE`，写明只接受 `platform-identity`，配置为 `credential` 或其他值时启动报 `config_invalid`；不再列两个 `_KEY` 变量。
  - 第 33 行 glossary-store 的“同上”改写为完整说明，内容不变。
  - 第 40 行：“密钥只在服务端使用”改为“语音与模型服务只用托管身份；术语表存储的密钥或托管身份只在服务端使用；浏览器只拿到短时语音令牌”。
  - 第 73 行 TTS 鉴权（第 4 版改正）：原文是“TTS 鉴权与应用相同，按 `AIDH_DEP_SPEECH_AUTH_MODE` 签发短时令牌后以 `Authorization: Bearer` 调用”，改为“TTS 用托管身份取得的 Entra 令牌，以 `Authorization: Bearer` 直接调用语音资源自定义子域（`AIDH_DEP_SPEECH_ENDPOINT`）的 `/tts/cognitiveservices/v1`，不经 STS，不需要密钥”。这与 TD-1609、FR-013 一致。
  - 依赖说明中提到 credential 的地方同步改写。
- `system-current.md` 不改，由第 12 步更新。

### 不改的文件

`src/web/**`、`src/shared/**`、`src/server/http/**`、`src/server/glossary/**`、`src/server/speech/tokenService.ts`、`src/server/translation/translator.ts`、`src/server/upstream/**`、`src/server/logger.ts`、`infra/glossary-store/**`、`infra/probes/glossary-store.sh`、`docs/deployment.json`、`Dockerfile`、`scripts/**`、`.github/**`、其余端到端用例与集成测试。

## 5. 依赖与部署声明

### 5.1 依赖（`docs/dependencies.json`，本计划已写入）

- 仍是 `speech`、`chat-model`、`glossary-store` 三项；`realInstance` dev 与 test 都为 true；形态都是 `cloud`；`secrets` 为空。本次没有新的外部服务。
- `speech`：
  - `access.fields` 删除 `KEY` 和 `TTS_HOST`（TD-1613），余下 `ENDPOINT`、`STT_HOST`、`REGION`；`cloud.connection` 同样删除这两项。
  - `identityAccess` 为 “Cognitive Services User” → `resourceId`（第 3 版，D-1 选 A，TD-1614），因为 dev 实测 “Speech User” 不能经 STS 换取令牌（E-1）。
  - `recommendation.reason` 改为只用 platform-identity，并写明角色、理由和第 6 步的授权要求（TD-1607、TD-1614）。
- `chat-model`：`access.fields` 删除 `KEY`，余下 `ENDPOINT`、`DEPLOYMENT`；`cloud.connection` 删除 `KEY`；`identityAccess` 仍为 “Cognitive Services OpenAI User” → `resourceId`；`recommendation.reason` 同上。
- `glossary-store`：不变（意图“不做的事”第 1 条）。
- 推荐来源仍是“沿用”第 1 版已绑定的实例。IaC（`infra/speech`、`infra/chat-model`，本计划已改，TD-1606）只在人决定新建实例时执行，形态 `terraform`，只新增资源，满足 `execution/cloud.md` T-1～T-11。
- 探测脚本（`infra/probes/speech.sh`、`infra/probes/chat-model.sh`，本计划已改，TD-1605）只用托管身份。
- **第 6 步的要求**：技术负责人为 `speech`、`chat-model` 的 dev 与 test 选择认证方式时，必须选 `platform-identity`。选 `credential` 时，服务按 AC-8 拒绝启动；而且这两项已不再声明 `KEY` 字段，也给不出密钥。平台按声明为本项目的身份授予 speech 的 “Cognitive Services User”（第 3 版）和 chat-model 的 “Cognitive Services OpenAI User”，然后用实际会使用它的身份探测。speech 的两条约束说明都应以 `STS issueToken returned HTTP 200` 开头，这就是技术负责人要求的“issueToken 返回 200”的证据（D-1 ①）。探测通过即为 AC-5 中“探测脚本在没有密钥时通过托管身份完成探测并以成功退出”的平台证据。`glossary-store` 的认证方式按现有绑定，不受影响。

### 5.2 部署声明（`docs/deployment.json`）：不变

- `services`（`web`，端口 8080，`/healthz`，对外）、`fullEndToEndCommands`（`111`/`121`/`131`/`141` 四条）、`operations.errorLogRules`（四条规则）都不变。新增的 E2E-1 写在已列入 `141` 的 `startFailure.spec.ts` 中，新增的日志事件为零，现有规则照常适用：`speech_token_failed` 为 `error` 级，由 `app-error-or-fatal` 识别，与现有 STS 失败相同。
- 没有关于认证方式的说明需要改（TD-1610）。
- `testIdentities`：不需要。应用没有账号；测试进程访问 TTS 与术语表存储，用的是平台注入的运行环境托管身份，不是机密（见 H-4）。
- `testEnvironmentSetupCommands`、`externalDomains`：不新增。

### 5.3 开发者命令（`.ai-delivery/features/016-v1/runtime/deployment.json`，本计划已写出）

| 类别 | 命令 | 全量一次的大致用时 |
| --- | --- | --- |
| `developerSetupCommands` | `npm ci` | 约 1 分钟 |
| `staticAnalysis` | `npm run lint`、`npm run typecheck` | 约 1 分钟 |
| `build` | `npm run build` | 小于 1 分钟 |
| `developerTests` | `npm test` | 约 1～2 分钟（新增的探测脚本测试启动 bash，约增加 5 秒） |
| `integrationTests` | `npm run test:integration` | 约 10～12 分钟（现有约 9～11 分钟，新增 MI-1～MI-7 约 1 分钟） |
| `functionalTests` | `bash scripts/e2e-run.sh 201 tests/e2e/startFailure.spec.ts tests/e2e/captions.spec.ts` | 约 10 分钟（含 `npm ci` 与素材合成） |
| `functionalTests` | `bash scripts/e2e-run.sh 211 tests/e2e/microphone.spec.ts tests/e2e/pip.spec.ts` | 约 8 分钟（含 `npm ci`） |

`functionalTests` 由平台在测试环境部署后执行（`AIDH_SERVICE_WEB_URL` 指向测试环境），见 `runtime/candidate.md`。其余用例的回归由全量端到端命令覆盖（AC-3）。

## 6. 可测性约定

### 6.1 接口契约的位置

- 前后端共用的接口类型：`src/shared/contracts.ts`，不变。
- 运行时配置规则：`src/server/config.ts`，以及本计划 §3.3。
- 服务端到上游的认证：`src/server/auth/azureAuth.ts`，以及本计划 §3.2。
- 探测结果的写法：两个探测脚本的文件头注释，以及本计划 §3.5。

### 6.2 关键控件的无障碍角色与可见名称（沿用，不新增）

`button`“开始”、`button`“停止”、状态 `role="status"`（“正在听”“出错”等），出错提示文字“连不上服务，暂时无法开始翻译……”，均沿用现状与 `tests/e2e/fixtures.ts` 中的 `startButton`、`statusText`。

### 6.3 造数与清理

- 本次的用例都不造业务数据。字幕由假麦克风播放 TTS 素材，经真实服务产生，刷新即清空；E2E-1 另起的本地服务在用例结束时停止。所以不需要运行标记，也不需要清理。现有术语表用例的造数与清理不变。
- 托管身份失败的状态不靠测试端点制造：
  - 本地与集成测试：给另起的服务进程或被测对象一个取不到令牌的身份（`AZURE_FEDERATED_TOKEN_FILE` 指向不存在的文件，`AZURE_AUTHORITY_HOST` 指向不可达地址），或一个受众不对的真实 Entra 令牌。
  - 远程模式：沿用 SF-1 的做法，在浏览器侧按契约重放 502，并以注解说明，服务端部分由 MI-3、MI-4 证明。
- 不为测试增加产品能力或专用端点。

### 6.4 测试身份

无。部署声明不写 `testIdentities`。

### 6.5 公开观察点（产品有意改变行为的状态）

- 有意改变的只有启动时的配置校验（AC-8）。观察点是进程退出码（1）和标准输出中的 `config_invalid` 行：`configKeys` 为出问题的变量名，用逗号分隔，取值如 `AIDH_DEP_SPEECH_AUTH_MODE`、`AIDH_DEP_CHAT_MODEL_AUTH_MODE`。
- 运行中的认证方式：`server_started`、`speech_token_failed`、`translation_completed` 等日志的 `authMode`，取值恒为 `platform-identity`；`upstream_connections` 中 `upstream` 有 `identity`（FR-009）。

### 6.6 端到端用例怎么运行

- 本地：`npm run build && xvfb-run -a --server-args="-screen 0 1920x1080x24" npx playwright test tests/e2e/startFailure.spec.ts`（约 4 分钟）。需要 dev 依赖变量和 dev 实例的 `platform-identity` 绑定。
- 对已部署环境：设置 `AIDH_SERVICE_WEB_URL` 后运行 `bash scripts/e2e-run.sh <编号> <用例文件…>`。全量用 `docs/deployment.json` 的四条命令。素材由 `tests/support/tts.ts` 合成：用托管身份取得的 Entra 令牌直接调用自定义子域的语音合成，不经 STS（TD-1609，第 4 版改正）。

## 7. 怎么证明做对

### 7.1 单元测试（`npm test`）

| 编号 | 文件 | 内容 | 指回 |
| --- | --- | --- | --- |
| CFG-1 | `tests/unit/config.test.ts` | 两项依赖为 `platform-identity`、不设两个 `_KEY` 时，配置加载成功，`speech.auth`、`chat.auth` 等于 `{ mode: 'platform-identity' }` | AC-1、FR-003 |
| CFG-2 | 同上 | `AIDH_DEP_SPEECH_AUTH_MODE=credential` 且提供 `AIDH_DEP_SPEECH_KEY=<哨兵值>` 时抛出 `ConfigError`，`problems` 恰好为 `['AIDH_DEP_SPEECH_AUTH_MODE']`，错误消息不含哨兵值；不提供 `_KEY` 时结果相同 | AC-8、FR-002 |
| CFG-3 | 同上 | 与 CFG-2 相同，变量换成 `AIDH_DEP_CHAT_MODEL_AUTH_MODE` | AC-8、FR-002 |
| CFG-4 | 同上 | `platform-identity` 时仍设置两个 `_KEY`：加载成功，`JSON.stringify(config)` 不含其值 | A-2 |
| CFG-5 | 同上 | 两个认证方式变量缺失、为空、为 `anonymous` 时都报该变量名；`glossary-store` 的 `credential`（需要 `KEY`）与 `platform-identity` 照常可用（保留现有用例） | A-1、FR-004、FR-005 |
| TOK-1 | `tests/unit/tokenService.test.ts` | 用 `identityAuth(假凭据)`：请求头为 `Authorization: Bearer unit-entra-token`，没有 `Ocp-Apim-Subscription-Key`。假凭据返回 `null` 或抛错时，`getToken` 重试 1 次后抛 `UpstreamError`，不调用 `fetch` | FR-001、FR-010、A-5 |
| TRN-1 | `tests/unit/translator.test.ts` | 请求头为 `Authorization: Bearer unit-entra-token`，没有 `api-key`。凭据抛错时，结果为 `upstream_unavailable`，不调用 `fetch`。上游返回 401 / 403 时，错误码与现有映射相同 | FR-001、FR-011、A-4 |
| APP-1 | `tests/unit/app.test.ts` | 令牌服务使用 `identityAuth(假凭据)`，假凭据返回带哨兵的 Entra 样式令牌。(a) 假凭据抛错，或 (b) 假 STS 返回 401 时，`/api/speech-token` 返回 502 `{"error":"upstream_unavailable"}`；日志 `speech_token_failed` 的 `authMode` 为 `platform-identity`；响应与全部日志都不含哨兵 | AC-6、AC-4、FR-012 |
| APP-2 | 同上 | 假 STS 返回 `sts-short-token` 时，200 响应恰好有 5 个字段，`token` 为 `sts-short-token`，不含 Entra 哨兵 | AC-2、AC-4、FR-006 |
| PRB-1 | `tests/unit/probes.test.ts` | 对两个探测脚本，在临时目录中运行 `bash`。`PATH` 前置一个假的 `curl`，它把参数记到文件。环境只保留 `PATH`、`AIDH_PROBE_RESULT` 与本例变量。认证方式为 `credential` 且 `_KEY` 为哨兵值时：结果为 `authenticated: false`，每条约束的说明为 §3.5 的“不受支持”文字；假 `curl` 没有被调用；结果文件不含哨兵；退出码 0 | FR-016、FR-017 |
| PRB-2 | 同上 | 认证方式未设置、没有 `AZURE_*` 时，走托管身份分支：说明为“取不到身份令牌”的现有文字；假 `curl` 的参数中没有 `Ocp-Apim-Subscription-Key`、`api-key` 和哨兵 | FR-015、A-3 |
| PRB-3 | 同上 | 认证方式未设置时，假 `curl` 模拟成功：IMDS 返回令牌，STS 返回 200 与令牌，WebSocket 握手返回 101，Chat Completions 返回 200 且 `reasoning_tokens: 0`。结果为 `reachable: true`、`authenticated: true`，各约束 `satisfied`，退出码 0；speech 两条约束的说明以 `STS issueToken returned HTTP 200` 开头（TD-1615）；结果文件不含假令牌 | AC-5、FR-015、FR-017 |
| PRB-4 | 同上 | 认证方式为 `platform-identity` 时，结果与 PRB-3 相同 | FR-015 |
| DEC-1 | `tests/unit/keylessDeclarations.test.ts` | `infra/speech/main.tf`、`infra/chat-model/main.tf` 含 `local_auth_enabled = false`，不含 `local_auth_enabled = true`、`primary_access_key`、`output "key"` | AC-5、FR-018 |
| DEC-2 | 同上 | `docs/dependencies.json` 中 `speech`、`chat-model` 的 `access.fields[].name` 与 `cloud.connection` 的键不含 `KEY`；`identityAccess` 角色分别为 “Cognitive Services User”（第 3 版，D-1 选 A）、“Cognitive Services OpenAI User”，`resource` 都是 `resourceId`。`glossary-store` 仍有 `KEY`（证明不在范围内的项没有被改）。第 2 版补充：speech 不再有 `TTS_HOST`，`infra/speech/main.tf` 中没有 `ttsHost` 输出 | AC-5、FR-019、FR-004、TD-1613 |
| DEC-3 | 同上 | 两个探测脚本不含 `_KEY`、`Ocp-Apim-Subscription-Key`、`api-key`；`AUTH_MODE` 的缺省值为 `platform-identity` | AC-5、FR-015 |
| SCN-1 | `tests/unit/secretScan.test.ts` | 自造 JWT，`iss` 为 `https://sts.windows.net/<租户>/` 或 `https://login.microsoftonline.com/<租户>/v2.0`，以 `Bearer …` 出现在文本中时命中 `entra-access-token`；命中记录不含令牌 | AC-4 |
| SCN-2 | 同上 | `iss` 为其他值（如 `urn:ms.cognitiveservices`）的 JWT、非 JWT 文本不命中 | AC-4（不把 STS 短时令牌误判） |
| SCN-3 | 同上 | 环境中没有任何 `_KEY` 时，构造 `SecretScanner` 不抛错 | AC-3（现有扫描在无密钥环境中可运行） |

### 7.2 集成测试（`npm run test:integration`，dev 真实实例，真实托管身份）

新文件 `tests/integration/managedIdentity.int.test.ts`：

| 编号 | 内容 | 指回 |
| --- | --- | --- |
| MI-1 | 用 `buildRealApp()` 装配真实服务，同源 `POST /api/speech-token` 返回 200，字段恰好为 5 个。用返回的令牌对 `sttEndpoint` 做 WebSocket 握手，得到 101。用 `sharedDefaultCredential()` 取本进程的 Entra 令牌：响应与日志不含该值，`SecretScanner` 对响应与日志没有命中 | AC-2、AC-4、H-1 |
| MI-2 | 解码 STS 令牌的载荷，`iss` 不是 Entra 签发方，`SecretScanner` 扫描 `Bearer <STS 令牌>` 不命中；扫描 `Bearer <真实 Entra 令牌>` 命中 `entra-access-token`。这一项同时用真实令牌校准规则 | AC-4、H-2 |
| MI-3 | 令牌服务换用 `identityAuth(取不到令牌的真实凭据)`：`@azure/identity` 的 `WorkloadIdentityCredential`，`tokenFilePath` 指向不存在的文件。`/api/speech-token` 返回 502 `upstream_unavailable`，并在 STS 单次时限内结束；日志 `speech_token_failed` 的 `authMode` 为 `platform-identity`；扫描没有命中 | AC-6、FR-010、FR-012 |
| MI-4 | 令牌服务换用 `identityAuth(受众不对的真实凭据)`：包装 `sharedDefaultCredential()`，改取 `https://storage.azure.com/.default` 的令牌，speech 会真实地拒绝这个身份。返回 502 `upstream_unavailable`，日志 `upstreamStatus` 为 401 或 403，不含令牌 | AC-6（没有权限）、FR-010、FR-012 |
| MI-5 | 翻译器分别换用 MI-3、MI-4 的认证，定稿请求：取不到令牌时返回 NDJSON 错误行 `upstream_unavailable`；被拒绝时返回现有映射的错误码；日志不含令牌 | AC-6、FR-011、FR-012 |
| MI-6 | 子进程运行 `node dist/server/main.js`（`build` 先于 `integrationTests`），`AIDH_DEP_SPEECH_AUTH_MODE=credential`，同时设 `AIDH_DEP_SPEECH_KEY=<哨兵值>`。断言进程以退出码 1 结束，输出恰好有一行 `config_invalid`，`configKeys` 为 `AIDH_DEP_SPEECH_AUTH_MODE`，输出不含哨兵。再把变量换成 `AIDH_DEP_CHAT_MODEL_AUTH_MODE` 做一次 | AC-8 |
| MI-7 | 子进程以 dev 注入的变量启动服务，删去两个 `_KEY`，端口取空闲端口。`GET /healthz` 返回 200 `{"status":"ok"}`，输出中没有 `config_invalid`，`server_started` 的 `authMode` 为 `platform-identity`；之后停止进程 | AC-1、FR-009 |

现有集成测试不改，全部照常通过：`speechToken`、`speechRecognition`（TTS 合成经托管身份）、`speechPhraseList`、`translation`、`glossaryStore`、`connectionReuse`（含 IT-2）。

### 7.3 端到端用例

- **E2E-1**（新增，`tests/e2e/startFailure.spec.ts`），标题为 `AC-6 服务的托管身份取不到令牌：点“开始”后 30 秒内转为出错并提示连不上服务`。
  - 本地模式：用 `launchLocalServer` 另起一个服务，环境设 `AZURE_FEDERATED_TOKEN_FILE=/nonexistent/aidh-016-token`、`AZURE_AUTHORITY_HOST=https://127.0.0.1:1/`。断言：`/api/speech-token` 收到 `[502]`；30 秒内状态为“出错”，提示为 `START_UNREACHABLE`；该服务日志中有 `speech_token_failed`，`SecretScanner` 对日志没有命中。
  - 远程模式：已部署的服务不能重新配置，沿用 SF-1 的做法，以注解说明后重放 502；服务端部分由 MI-3、MI-4 证明。
  - 证据性质（第 4 版补充，宪章“测试与质量”）：在测试环境，AC-6 的页面部分是**浏览器侧重放 502** 的证据。托管身份真实失败的证据来自两处：本地模式下运行 E2E-1（服务真实取不到令牌），以及 dev 上的 MI-3～MI-5（真实身份、真实上游拒绝）。实现报告要照此写明，并附本地运行 E2E-1 的结果，供第 9 步判断。
- **全量端到端**（AC-3）：`docs/deployment.json` 的四条命令。在测试环境中，两个依赖绑定为 `platform-identity`，没有两个 `_KEY`。其中：
  - `captions`（IQA-001/003/007/008：打开即用、出中文字幕、浏览器无长期凭据；IQA-009：日志无客户内容和凭据）、`microphone`、`system`、`pip` 覆盖 AC-2、AC-4，扫描已能识别 Entra 令牌；
  - `startFailure`（SF-1～SF-9，加 E2E-1）覆盖 AC-6 的页面部分；
  - `failedCaption` 覆盖“定稿翻译失败”的现有处理（AC-6 中翻译部分的页面表现）；
  - 素材在没有密钥的环境中合成（AC-3 后半句）。

### 7.4 验收标准覆盖

| 验收标准 | 证明 |
| --- | --- |
| AC-1 | CFG-1、MI-7；测试环境部署健康检查（平台证据） |
| AC-2 | APP-2、MI-1；端到端 `captions`、`microphone`、`system` |
| AC-3 | 全量端到端四条命令在测试环境通过；SCN-3 |
| AC-4 | APP-1、APP-2、SCN-1、SCN-2、MI-1、MI-2；端到端 `captions` IQA-001/009、`system`、`pip` 的扫描 |
| AC-5 | DEC-1～DEC-3、PRB-1～PRB-4；第 6 步平台以托管身份执行探测并通过，speech 的说明中写有 STS `issueToken` 返回 200（平台证据）；如新建实例，平台对 IaC 的预览清单 |
| AC-6 | TOK-1、TRN-1、APP-1、MI-3～MI-5、E2E-1、SF-1、`failedCaption` |
| AC-7 | 发布后由人确认，本次不判定 |
| AC-8 | CFG-2、CFG-3、MI-6 |
| FR-020 | 评审时对照 `README.md`、`docs/dependencies.json` 的文字 |

## 8. 宪章对照

- 产品与架构：不改业务意图与范围，沿用现有的 `identityAuth`，不新增组件（TD-1602、TD-1611）。
- 安全与隐私：两个服务只用 managed identity，凭据只留在服务端；Entra 令牌不进日志、不进响应（TD-1603、TD-1608，AC-4）；chat-model 沿用现有角色。speech 按技术负责人对 D-1 的决定换为 “Cognitive Services User”，因为 “Speech User” 没有 STS 换取令牌的权限（E-1～E-6）。新角色比原角色宽，这是对最小权限的有理由的例外：授权范围只限这一个语音账户；该账户已关闭密钥认证，角色附带的 `listKeys` 取到的密钥不能用来访问；没有选更窄语音角色的原因见 §9.0。
- 测试与质量：AC-2、AC-4、AC-6 都有针对真实 dev 实例的集成测试；AC-3 由真实 test 实例上的全量端到端证明；Mock 只用于真实服务无法产生的分支，并另有真实服务的对应用例。

## 9. 风险、待验证假设与规格问题

### 9.0 D-1：在 Entra 身份下，浏览器拿到语音令牌的方式（第 2 版提出，第 3 版已决定：A）

**决定**（技术负责人的回答）：选 A。speech 的 `identityAccess` 角色改为 “Cognitive Services User”，范围只限这个语音账户。① 平台授权后，在第 6 步的探测里确认 `issueToken` 返回 200（TD-1615 让探测说明直接写出这一点）。② 如果有比它更窄、又能调用 `issueToken` 的语音角色，要说明为什么没选，见下面的“为什么没选更窄的语音角色”。③ 意图假设 1 按这个决定修订，见 §9.3。下面的选项表保留作为决定的依据。

**前提**：浏览器直接连接识别端点（意图“不做的事”第 3 条）。AC-4 要求 `/api/speech-token` 只把 STS 签发的短时语音令牌交给浏览器。§1 证明在 “Speech User” 角色下，STS 不为 Entra 身份签发令牌。

| 选项 | 做法 | 对已确认行为的影响 | 已有的证据 | 代价与风险 |
| --- | --- | --- | --- | --- |
| **A（推荐）** | 把 `docs/dependencies.json` 中 speech 的 `identityAccess.role` 改为 “Cognitive Services User”，代码设计与第 1 版相同（Entra → STS → 短时令牌） | 无：接口、浏览器连接方式、AC-4 都不变 | E-1 返回的是授权失败，不是认证失败，E-5 做了对照。“Cognitive Services User” 的数据操作是 `Microsoft.CognitiveServices/*`。**还没有实测**（H-6），要在第 6 步按新声明授权后由平台探测证明 | 意图假设 1（“不需要新增角色”）要随之改变。这个角色比 “Speech User” 宽：可以执行该语音账户上的全部数据操作，管理面还包括 `listKeys`，但该资源已关闭密钥认证，取到的密钥用不了。范围只限于这一个账户。如果第 6 步探测仍然返回 401，转为 B 或 C |
| B | 服务端中转识别连接：浏览器的 Speech SDK 改为连接本服务的 WebSocket，本服务用 Entra 令牌连接区域端点（E-4 的做法），音频与结果都经过本服务 | 改变浏览器连接方式（意图“不做的事”第 3 条）；`/api/speech-token` 的 `token`、`sttEndpoint` 含义改变，违反 AC-2 中“字段与改动前相同”和 AC-4 | E-4 证明服务端用 Entra 令牌能连上（101） | 新增组件和长连接中转，音频流经服务，涉及负载、延迟、伸缩和部署；属于范围变更，需要退回意图或规格。工作量大，建议单独交付 |
| C | 把 Entra 令牌交给浏览器：可以是 `aad#<资源 ID>#<令牌>`，也可以是 E-4 的做法 | 违反意图“不做的事”第 3 条、AC-4 和宪章“凭据保留在服务端” | E-4 已证实；`aad#` 形式未证实（E-5） | Entra 令牌的有效期约 1 小时，受众是所有 Cognitive Services 资源：拿到它的浏览器还能用同一身份直接调用 chat-model（Cognitive Services OpenAI User）。**不推荐** |

第 3 版已按 A 修改 `docs/dependencies.json` 中 speech 的 `identityAccess.role` 和 `recommendation.reason`（TD-1614），并修订意图假设 1 的说明（§9.3）。第 6 步再次探测通过（H-6），就是“在 dev 实例上证明可用”的证据。

**为什么没选更窄的语音角色（回答 ②）**

Azure 内置角色中，能用于语音账户数据面的只有三个：“Cognitive Services Speech User”、“Cognitive Services Speech Contributor” 和 “Cognitive Services User”。前两个是语音专用角色。

| 角色 | 数据操作（按内置角色定义） | 能否调用 `issueToken` | 结论 |
| --- | --- | --- | --- |
| Cognitive Services Speech User | 语音服务的读取、实时识别（`frontend`）与转写等，只是 `SpeechServices/*` 中的一部分 | **不能**：dev 实测 401 `PermissionDenied`（E-1） | 不可用 |
| Cognitive Services Speech Contributor | `SpeechServices/*`、`CustomVoice/*` 等语音数据操作的全部，含自定义模型、端点、数据集的写入与删除；管理面只有读取 | **未知**：微软文档没有写 `issueToken` 对应哪个数据操作，不能断言它在 `SpeechServices/*` 之内。本会话不能授予角色（S-3），无法实测 | 理论上比 Cognitive Services User 窄，但能否满足需求没有证据 |
| Cognitive Services User | `Microsoft.CognitiveServices/*`，即该账户上的全部数据操作；管理面另有 `listKeys` | 预期能：E-1 是授权失败，全部数据操作应当包含所需的操作。由第 6 步探测证明（H-6） | 已选（D-1 A） |

没有选 “Speech Contributor” 的理由：

1. **没有证据表明它能调用 `issueToken`**。如果按它声明，而第 6 步探测仍然是 401，就要再退回一次编码计划。技术负责人已经明确要求用 “Cognitive Services User”。
2. **在这个账户上，权限收窄的收益很小**。授权范围只是一个仅有语音能力的账户。在这个账户上，两者的数据面差别只在 Speech Contributor 没有列入的那些操作，而 `issueToken` 所需的操作可能正好在其中。Speech Contributor 同样能写入和删除该账户上的全部语音数据。管理面多出的 `listKeys` 取到的密钥不能用，因为该账户已关闭密钥认证。
3. **应用只用到其中很少的操作**：只换取令牌，测试另外合成语音。应用不创建也不保存任何数据（见 `sharing` 说明），所以选哪个角色都不影响数据完整性。

**为什么不用自定义角色（第 4 版补充）**：理论上，最窄的做法是自定义角色，只包含 `issueToken` 所需的那一个数据操作。本计划不采用，原因如下：

1. 微软文档没有写 `issueToken` 对应哪个数据操作。E-1 的 401 只说“没有权限”，没有说缺哪个操作，所以写不出这个角色的定义。
2. 平台只为本项目的身份授予声明的角色（`runtime/dependency-declaration.md`）。IaC 和本会话都不能创建角色定义或分配角色（`execution/cloud.md` S-3、T-8）。自定义角色要由组织在平台之外另行创建，这超出本次范围。
3. 即使能创建，也要反复授权、探测，才能试出所需的操作。

如果组织以后提供了这样的自定义角色，只需改 `identityAccess.role` 和 DEC-2 的期望值，代码不用改。

如果技术负责人仍希望改用更窄的角色，可以在第 6 步按 “Speech Contributor” 授权后用同一个探测脚本验证。验证通过时，只需改 `identityAccess.role` 和 DEC-2 中的期望值，代码不用改。本计划不把它作为待决问题。

### 9.1 待验证假设（实现中验证，附验证失败时的后备做法）

| 编号 | 假设 | 何时、怎么验证 | 验证失败时 |
| --- | --- | --- | --- |
| H-6（第 2 版新增） | 授予 “Cognitive Services User” 后，STS 接受该身份的 Entra 令牌并签发短时语音令牌，区域识别主机接受这个令牌 | 第 6 步：平台按新声明授权，再运行 `infra/probes/speech.sh`；两条约束都为 `satisfied`，说明以 `STS issueToken returned HTTP 200` 开头，即证明。实现第 1 步再用 MI-1 确认一次 | 探测说明仍是 `401 (PermissionDenied)` 时：先确认授权已超过生效时间、授给的是探测身份和服务身份。仍失败说明 A 不可行，由技术负责人在第 6 步退回编码计划，在 D-1 的 B 和 C 中重新选择；B 和 C 都会改变已确认的意图，要先退回意图或规格 |
| ~~H-1~~（第 2 版：已证伪） | 在已关闭密钥认证的 speech 资源上，用 Entra 令牌经自定义子域 `/sts/v1.0/issueToken` 能换到短时语音令牌，区域识别主机与合成主机接受这个令牌（意图假设 2）。**在 “Speech User” 角色下不成立（E-1）**，后续见 D-1 和 H-6；合成已改为直接用 Entra 令牌（E-3） | 实现第 1 步，MI-1 加现有 `speechToken`、`speechRecognition` 集成测试，在 dev 实例上运行 | 如果 STS 拒绝 Entra 令牌，唯一的替代做法是让浏览器直接持有 Entra 令牌，这违反意图“不做的事”第 3 条和宪章“凭据保留在服务端”。此时停止实现，提交已做的改动，以 `asks`（`decide`，`business` + `technical`）附证据提出。如果只是合成主机不接受，只改测试辅助 `tts.ts`，改为直接用 Entra 令牌调用 TTS，不影响产品 |
| H-2 | STS 签发的短时语音令牌，其 `iss` 不是 Entra 签发方（`sts.windows.net` / `login.microsoftonline.com`） | 实现第 1 步，MI-2 | `entra-access-token` 规则改为按 `aud` 识别：`aud` 为 `https://cognitiveservices.azure.com` 即判为 Entra 令牌；本地模式另外按本进程取得的 Entra 令牌值精确查找。只改测试辅助 |
| H-3 | 平台的探测环境能取得托管身份令牌（workload identity 或 IMDS），并能到达身份认证服务。现有的 `platform-identity` 分支就依赖这一点 | 第 6 步平台探测 | 这是平台条件，与代码无关。在第 6 步按平台反馈，以 `asks`（`decide`，`technical`）附探测证据提出；不退回密钥（组织策略已关闭） |
| H-4 | 测试环境中执行端到端命令的身份能取得 Entra 令牌，并在 test 的 speech 实例上有 speech 的声明角色，用于合成测试素材。第 2 版起，合成直接用 Entra 令牌，不经 STS。E-3 在 dev 上证明，只有 “Speech User” 时合成已经可以成功。第 3 版起，声明的角色为 “Cognitive Services User”，它包含合成所需的权限。按 §5.1，第 6 步要为测试环境中运行端到端的身份按这个角色授权 | 第 8 步准备测试环境（全量端到端） | 后备做法：在 dev（Agent 身份，用托管身份）预先合成全部素材，把 WAV 与时间轴提交到 `tests/fixtures/audio/`。`tts.ts` 先读取已提交的素材，没有时才合成。素材同样是在不提供密钥的情况下合成的（AC-3），只改测试。仍不可行时以 `asks`（`technical`）请技术负责人为该身份授予现有角色 |
| H-5 | E2E-1 中，`AZURE_FEDERATED_TOKEN_FILE` 指向不存在的文件、`AZURE_AUTHORITY_HOST` 指向不可达地址时，`DefaultAzureCredential` 在 STS 两次尝试的时限内失败，页面 30 秒内出错 | 实现第 6 步本地运行 | 另把 `AZURE_CLIENT_ID` 设为随机 GUID，并设 `AZURE_POD_IDENTITY_AUTHORITY_HOST` / `IDENTITY_ENDPOINT` 指向 `127.0.0.1:1`，让 IMDS 也立即失败；只改用例的环境 |

### 9.2 风险

- **R-1 绑定方式**：如果第 6 步沿用的实例原来绑定为 `credential`，需要改为 `platform-identity`；否则服务按 AC-8 拒绝启动，部署健康检查失败。已在 §5.1 写明。
- **R-2 首个请求的延迟**：改用托管身份后，首个请求先向身份认证服务取令牌（一次网络往返），`DefaultAzureCredential` 会缓存令牌。这一时间计入 STS 单次 10 秒和开始阶段 30 秒的时限，与现状中 `platform-identity` 的表现相同。负载验收 ML-1 不在本次要求中。
- **R-3 删除 `staticHeaderAuth`**：生产代码中只有 `speechAuth`、`chatAuth` 调用它；测试中的调用已列入 §11。typecheck 会发现遗漏。

### 9.3 规格中需要技术负责人知悉的问题（不自行改规格）

- **AC-5 中的“更新”**：平台规则 S-4、T-7 只允许 IaC 新增资源，不能用 IaC 更新已有实例。推荐沿用的已有实例，其密钥认证状态由组织策略决定，不由本仓库的 IaC 决定。因此 AC-5 的“按 IaC 创建或更新的资源”只能这样证明：IaC 静态内容（DEC-1），加上新建时平台的预览清单。对沿用实例，证据是第 6 步探测在没有密钥时通过，以及 MI-1 在 dev 实例上通过。
- **AC-6 中的“没有权限”**：Agent 与 IaC 都不能修改角色分配（S-3）。真实环境中，用受众不对的真实 Entra 令牌制造 speech 和 chat-model 的真实拒绝（MI-4、MI-5），以此代替“身份缺少角色”。两者在上游表现为同类的 401 / 403，服务端处理路径相同。
- **speech 的角色（第 3 版，D-1 选 A）**：技术负责人的决定改变了几处文字，涉及意图和规格：
  - 意图假设 1 原为“不需要新增角色，speech 为 Cognitive Services Speech User”。按回答 ③，本计划将它理解为：speech 换为更宽的 “Cognitive Services User”，范围只限这个语音账户，原因是 Speech User 没有 `issueToken` 的权限（E-1～E-6 已实测）；chat-model 仍为 “Cognitive Services OpenAI User”，不新增角色。
  - 意图范围第 3 条（“沿用现有角色，speech 为 Speech User”）、规格的参与者表（第 17 行）、FR-019 中“角色仍为 Cognitive Services Speech User”以及规格“最小权限”一条（第 138 行）都写着旧角色，与这个决定不一致。本计划按人的决定实施（TD-1614、DEC-2），不自行改意图和规格。是否退回规格同步文字，由技术负责人在批准时决定。
  - 其余假设和全部验收标准都不变。AC-5 不涉及角色名，不受影响。
- **FR-020 中的 `docs/deployment.json`**：现有部署声明里没有关于认证方式的说明，所以不用改（TD-1610）。

## 10. 拆分建议

不需要拆分。改动集中在 2 个生产文件，另有 2 个探测脚本、2 份 IaC、1 份依赖声明、1 个测试辅助和说明文档，一次实现可以完成。

## 11. 计划修改的已有测试文件及理由

| 文件 | 理由 |
| --- | --- |
| `tests/unit/config.test.ts` | 基准环境用的是 `credential` 加两个 `_KEY`，改动后这样的配置不再合法（AC-8）。基准改为 `platform-identity`，新增 CFG-1～CFG-5。断言 `speech.auth` 等于 `credential` 的旧用例改为断言 `platform-identity`；`glossary-store` 的用例保留 |
| `tests/unit/app.test.ts` | 测试配置中 speech、chat 用的是 `credential`，改动后无法加载。改为 `platform-identity`；新增 APP-1、APP-2 |
| `tests/unit/glossaryApi.test.ts` | 同上，测试配置中 speech、chat 用的是 `credential`。只改这两项，术语表相关的断言不变 |
| `tests/unit/tokenService.test.ts` | 原来用 `staticHeaderAuth` 和 `Ocp-Apim-Subscription-Key`，这个函数已删除。改用 `identityAuth(假凭据)`，并新增 TOK-1 |
| `tests/unit/translator.test.ts` | 原来用 `staticHeaderAuth` 和 `api-key`，这个函数已删除。改用 `identityAuth(假凭据)`，并新增 TRN-1 |
| `tests/support/secretScan.ts` | 没有 `_KEY` 时构造即抛错，会让现有扫描在 AC-1 环境中失败。新增 Entra 令牌识别（TD-1608） |
| `tests/support/tts.ts` | 第 2 版：STS 不为 “Speech User” 签发令牌（E-1），而直接用 Entra 令牌调用自定义子域的合成接口可以成功（E-3）。合成改为后者，不再读取 `TTS_HOST`（TD-1609、TD-1613） |
| `tests/e2e/startFailure.spec.ts` | 新增 E2E-1（AC-6），现有用例不变 |
