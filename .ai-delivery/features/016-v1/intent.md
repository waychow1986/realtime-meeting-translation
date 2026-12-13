# 意图（第 3 版，已接受）

> 本文件由平台根据意图的权威记录生成，是只读副本：任何会话修改它都会被拒收。意图以会话提示中 [交付输入] 的 intent 为准。

## 要解决的问题

组织的安全策略已经关闭语音转文字服务（speech）和对话模型服务（chat-model）的密钥认证（需求原文）。现在仓库里仍有一些地方依赖这两个服务的密钥：两份 Terraform 开启了密钥认证并输出密钥；依赖声明把密钥映射为接入字段；两个探测脚本未指定认证方式时默认用密钥；应用也支持按密钥访问（出处：system-current §3.4、§5.1、§5.2，`infra/speech/main.tf`、`infra/chat-model/main.tf`、`infra/probes/speech.sh`、`infra/probes/chat-model.sh`、`src/server/auth/azureAuth.ts`）。在已经关闭密钥认证的资源上，这些依赖密钥的路径要么用不了，要么与策略冲突。需要让两个服务统一改为用托管身份访问，同时保持用户看到的行为不变（需求原文：“请改为用托管身份访问，行为不变”）。

## 范围

涉及的用户与系统：参会者使用的浏览器页面（行为不变），服务 web 的服务端（换取语音令牌、调用模型翻译），依赖 speech 与 chat-model 的云资源及其 IaC、依赖声明、探测脚本，测试中用 speech 合成语音素材的辅助。

范围：
1. 服务端访问 speech（向 STS 换取短时语音令牌）和访问 chat-model（流式翻译）时，用服务的托管身份（Microsoft Entra 令牌）认证，不使用密钥（出处：需求原文“改为用托管身份访问”；现状：`src/server/auth/azureAuth.ts` 已有 platform-identity 模式）。是否同时去掉 credential（密钥）方式，见 Q1。
2. 测试与运维中访问这两个服务的路径也改为托管身份，不依赖密钥：测试素材的 TTS 合成、集成测试和端到端测试，以及依赖探测脚本 `infra/probes/speech.sh` 和 `infra/probes/chat-model.sh`（出处：需求原文“组织的安全策略已关闭这两类服务的密钥认证”——在关闭密钥认证的资源上，依赖密钥的路径用不了）。
3. 两个依赖的 IaC（`infra/speech`、`infra/chat-model`）和依赖声明（`docs/dependencies.json`）与组织策略保持一致：资源上的密钥认证为关闭状态，不再输出或映射密钥；托管身份沿用现有角色，speech 为 “Cognitive Services Speech User”，chat-model 为 “Cognitive Services OpenAI User”（出处：需求原文“组织的安全策略已关闭这两类服务的密钥认证”；现状 system-current §5.1）。
4. 说明文档（`README.md`、部署声明 `docs/deployment.json` 中涉及认证方式的说明）与新的认证方式一致（出处：需求原文“改为用托管身份访问”）。
5. 行为不变：页面、接口（`/api/speech-token`、`/api/translations`、术语表接口）、字幕识别与翻译、术语表、导出、日志字段与告警规则，对外表现都与改动前相同（出处：需求原文“行为不变”）。发布后另做一次检查，由人确认（AC-7，出处：人的第 2 条消息）。

约束：
- 组织安全策略已关闭 speech 和 chat-model 的密钥认证（需求原文）。
- 宪章“安全与隐私”：凭据保留在服务端，支持时使用 managed identity；不记录 secret 或客户内容。
- 宪章“测试与质量”：外部集成必须针对真实测试服务执行 contract、integration 和 end-to-end 测试，Mock 不能替代功能验收证据。

界面：本次没有界面改动（需求原文“行为不变”）。

## 不做的事

- 不改术语表存储（glossary-store）的认证方式：需求只点名了 speech 和 chat-model 两类服务，glossary-store 仍按现有配置（credential 或 platform-identity）工作。
- 不改页面、文案、交互，也不改接口的请求与响应格式。
- 不改浏览器连接语音识别服务的方式：浏览器仍使用服务端签发的短时语音令牌，不直接持有 Entra 令牌。
- 不更换两个服务的资源、区域、模型部署或调用参数，也不新增功能。

## 验收标准

- **AC-1**：环境条件：speech 和 chat-model 两个资源都已关闭密钥认证，服务运行时没有设置 AIDH_DEP_SPEECH_KEY 和 AIDH_DEP_CHAT_MODEL_KEY。在这样的环境中，服务能正常启动，日志中没有 config_invalid，GET /healthz 返回 200 {"status":"ok"}。（出处：需求原文“已关闭这两类服务的密钥认证，请改为用托管身份访问”）
- **AC-2**：在 AC-1 的环境中，同源 POST /api/speech-token 返回 200，响应带短时语音令牌和识别端点，字段与改动前相同。用户选择麦克风并点“开始”后，播放外语发言，页面进入“正在听”，并出现中文定稿字幕。（出处：需求原文“改为用托管身份访问，行为不变”）
- **AC-3**：在 AC-1 的环境中，部署声明 docs/deployment.json 的 fullEndToEndCommands 列出的全量端到端用例全部通过；这些用例需要的测试语音素材也在不提供密钥的情况下合成。（出处：需求原文“行为不变”；宪章“测试与质量”）
- **AC-4**：在 AC-1 的环境中，服务日志和接口响应里都不出现 Entra 访问令牌或任何密钥值；/api/speech-token 返回给浏览器的只有 STS 签发的短时语音令牌，与改动前相同。（出处：宪章“安全与隐私”；需求原文“行为不变”）
- **AC-5**：按 infra/speech、infra/chat-model 创建或更新的资源，密钥认证为关闭状态，IaC 输出中没有密钥；docs/dependencies.json 中 speech 和 chat-model 的接入映射不含 KEY。依赖探测脚本 infra/probes/speech.sh、infra/probes/chat-model.sh 在没有提供密钥时通过托管身份完成探测，并以成功退出。（出处：需求原文“组织的安全策略已关闭这两类服务的密钥认证”）
- **AC-6**：服务的托管身份取不到令牌，或没有访问 speech 的权限时，POST /api/speech-token 返回 502 {"error":"upstream_unavailable"}，页面按现有“开始失败”处理，在 30 秒内转为“出错”并提示“连不上服务……”。翻译时托管身份取不到令牌，或没有访问 chat-model 的权限时，按现有的定稿翻译失败处理。两种情况的日志都不含令牌或密钥。（出处：需求原文“行为不变”；现状 system-current §6、§8.1、§8.2）
- **AC-7**：发布后检查（第 9 步不判定这一条，发布后由人确认）：发布后，模拟运行环境部署成功；对该环境同源 POST /api/speech-token 返回 200；翻译能出结果。（出处：人的第 2 条消息）

## 假设

- 服务的托管身份已有（或部署时会授予）两个资源上的现有角色：speech 为 “Cognitive Services Speech User”，chat-model 为 “Cognitive Services OpenAI User”，不需要新增角色（出处：docs/dependencies.json identityAccess）。
- 继续用语音资源的自定义子域 STS 换取短时语音令牌；区域识别主机（STT）与测试用的合成主机（TTS）接受该令牌，这在关闭密钥认证后不变（出处：infra/speech/main.tf 注释、tests/support/tts.ts）。
- 两个服务都改用托管身份后，每分钟的连接数日志 upstream_connections 中始终会有 identity 一项。这是 platform-identity 模式下的现有行为，不视为行为变化（出处：system-current §5.3）。

## 待澄清问题与答案

### Q1：对 speech 和 chat-model，应用、测试辅助和探测脚本中的密钥认证方式（AUTH_MODE=credential，配合 _KEY 变量）是去掉，还是保留为可选项？这会改变服务接受的配置：去掉后，配置成 credential 时服务启动失败。

- 出处：需求原文“组织的安全策略已关闭这两类服务的密钥认证，请改为用托管身份访问”；现状 src/server/config.ts、src/server/auth/azureAuth.ts 支持两种方式
- 推荐答案：去掉：这两个服务只接受 platform-identity；配置成 credential 时，服务启动报 config_invalid 并以退出码 1 结束，错误中只列出变量名。理由是组织策略已经关闭密钥认证，留着这条路只会让人配错。
- 备选答案：保留 credential 与 platform-identity 两种方式，部署和测试环境固定使用 platform-identity。
- 答案：去掉：这两个服务只接受 platform-identity；配置成 credential 时，服务启动报 config_invalid 并以退出码 1 结束，错误中只列出变量名。理由是组织策略已经关闭密钥认证，留着这条路只会让人配错。
