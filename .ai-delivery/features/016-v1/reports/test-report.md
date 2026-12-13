# 测试报告：语音转文字和对话模型服务改为用托管身份访问（Feature 016-v1）

- 步骤：verify（第 9 步独立核验），第 1 轮。`recheck.basis` 为空，`verificationScope` 为 `full`，验全部条目。
- 被测环境：服务 `web`，https://cand-b40ac76b8e96.eastus2.cloudapp.azure.com，候选 `2f4811f6dda52d9b3656954204f69de8607a7aca`，单实例 `web-5c8557b8fc-x7cl9`，健康状态 healthy。
- 依据：意图第 3 版（含 Q1 的人的答案）、`spec.md`（AC-1～AC-8、FR-001～FR-020）、技术负责人对 D-1 的回答（speech 角色改为 Cognitive Services User）、编码计划 §3、§6，以及系统现状 §5、§6、§8、§9。
- 方法：用 Playwright 驱动 Chromium，亲手操作测试环境。假麦克风播放合成素材，素材由核验 Pod 的托管身份合成，没有用密钥。截图都打开看过。复现步骤见 `evidence/steps.md`。
- 运行标记：`qa87883c`。本轮只造了一条术语，已经通过界面删除。

## 进度

- 已验：AC-1、AC-2、AC-3、AC-4、AC-5、AC-6、AC-7（本步不判定，已记录）、AC-8。
- 剩余：无。
- 下一步：无，提交结果信封。

## 要判定的条目

| 编号 | 考什么 | 风险 | 预期结果（先写） |
| --- | --- | --- | --- |
| AC-1 | 没有两个 `_KEY` 的环境中服务启动、健康 | 高（核心流程） | `/healthz` 返回 200 `{"status":"ok"}`；日志中没有 `config_invalid`；`upstream_connections` 中有 `identity` 一项（FR-009） |
| AC-2 | 同源取语音令牌，字段不变；页面“开始”后进入“正在听”并出现中文定稿字幕 | 高 | 200，字段恰好为 `token`、`sttEndpoint`、`candidateLanguages`、`segmentationSilenceMs`、`refreshAfterSeconds`（240）；`token` 的签发方不是 Entra；跨源仍返回 403；桌面与手机宽度都能“正在听”并出中文定稿 |
| AC-3 | 全量端到端通过；素材不用密钥合成 | 高 | 全量命令通过；不用密钥能合成素材；术语表、导出、小窗的行为与改动前相同 |
| AC-4 | 日志与接口响应中没有 Entra 令牌或密钥；浏览器只拿到 STS 短时令牌 | 高（数据安全） | 页面收到的所有响应中，JWT 只出现在 `/api/speech-token`，签发方为 `urn:ms.cognitiveservices`；浏览器存储中没有令牌；服务日志中没有 JWT、Bearer 或密钥形态的字符串 |
| AC-5 | IaC、依赖声明、探测脚本都不用密钥 | 中 | 需要静态文件与平台探测结果 |
| AC-6 | 托管身份失败时：502 `upstream_unavailable`；页面 30 秒内转为“出错”并提示“连不上服务……”；翻译失败按现有定稿失败处理；日志不含令牌 | 高 | 页面 ≤30 秒转为“出错”，提示原文为“连不上服务，暂时无法开始翻译。请稍后再点击“开始”重试。”，“开始”可再点；定稿失败的句子保留原文并显示“这句没能翻译”，连续失败后提示“翻译已中断，请稍后重新开始。” |
| AC-7 | 发布后检查 | — | 按意图原文，第 9 步不判定 |
| AC-8 | 认证方式为 `credential` 时拒绝启动 | 中 | 退出码 1，`config_invalid` 只列变量名 |

观感检查点：规格写明“本次没有界面改动，不新增观感检查点”，也没有原型（`materials` 为空）。本轮没有观感检查点要判，界面只按功能看是否影响使用。

## 逐条结论

### AC-1 服务在没有两个密钥的环境中正常启动 —— 达标（met）

- 证据：`evidence/ac1/healthz.txt`、`evidence/ac1/injected-dep-variable-names.txt`、`evidence/common/service-log-scan.txt`、`evidence/common/service-log-status.json`、`evidence/common/service-log-excerpt.jsonl`。
- 看到的：
  - `GET /healthz` 返回 `HTTP/2 200`，正文 `{"status":"ok"}`。
  - 服务日志读取状态为 `ok`，`gaps` 为空，覆盖 22:13:28–22:23:34，共 931 行，来自同一个实例。其中 `config_invalid` 为 0 条，warn/error 为 0 条。`upstream_connections` 中 `speech-sts`、`chat-model`、`glossary-store`、`identity` 各 10 条，`identity` 每分钟都出现（FR-009）。
  - 与测试环境同一 test 实例注入的依赖变量中，speech 与 chat-model 只有 `ENDPOINT`、`STT_HOST`、`REGION`、`DEPLOYMENT`、`RESOURCE_ID`、`KIND`、`AUTH_MODE`，没有 `_KEY`，`AUTH_MODE` 都为 `platform-identity`。
  - 服务在这一环境中持续为取令牌和翻译提供 200 响应（见 AC-2）。
- 说明：平台能读到的日志从 22:13:28 开始，不含实例启动时那一行 `server_started`。这个实例在整个窗口内健康，且只有一个实例。按现状 §5.2，配置不合法时进程以退出码 1 结束、起不来。据此判定没有 `config_invalid`。

### AC-2 同源取语音令牌、页面出中文定稿字幕 —— 达标（met）

- 证据：`evidence/ac2/api-speech-token.txt`、`evidence/ac2/ac2-desktop.json`、`evidence/ac2/ac2-desktop-1-listening.png`、`evidence/ac2/ac2-desktop-2-captions.png`、`evidence/ac2/ac2-mobile.json`、`evidence/ac2/ac2-mobile-1-listening.png`、`evidence/ac2/ac2-mobile-2-captions.png`、`evidence/ac2/page-initial-1440.png`、`evidence/ac2/page-initial-390.png`。
- 看到的：
  - 同源 `POST /api/speech-token`：带请求体 `{}` 和不带请求体都返回 200。字段恰好为 `token`、`sttEndpoint`（`wss://eastus2.stt.speech.microsoft.com/speech/universal/v2`）、`candidateLanguages`（`en-US, zh-CN, ja-JP, ko-KR`）、`segmentationSilenceMs`（800）、`refreshAfterSeconds`（240）。`token` 是 JWT，签发方为 `urn:ms.cognitiveservices`，即 STS 短时令牌。跨源 Origin 返回 403 `forbidden_origin`，同源校验不变。
  - 桌面 1440：点“开始”后约 0.26 秒显示“正在启动…”，约 1.26 秒显示“正在听”。浏览器用返回的令牌连接 `eastus2.stt.speech.microsoft.com/speech/universal/v2`。英语素材出现中文定稿字幕“大家早上好。”和“今天我们将回顾本季度的销售结果，并讨论明年的预算。”
  - 手机 390：约 1.24 秒显示“正在听”。日语素材出现“早上好。”和“今天我们来讨论新项目的进度安排。”
  - 两种宽度都没有横向滚动（scrollWidth 等于视口宽），按钮都可见、可点，控制台没有报错。

### AC-3 全量端到端通过，素材不用密钥合成 —— 无法验证（unverifiable，测试缺口 test-gap）

- 证据：`evidence/test-gaps/public-entry-limits.md`、`evidence/steps.md`（“素材”一节）、`evidence/ac3/gl.json`、`evidence/ac3/gldel.json`、`evidence/ac3/gl-2-saved.png`、`evidence/ac3/gl-4-deleted.png`、`evidence/ac3/exp.json`、`evidence/ac3/export.txt`、`evidence/ac3/pip.png`。
- 无法验证的原因：AC-3 的判据是“`docs/deployment.json` 的全量端到端用例全部通过”，这是测试运行的结果。用例代码与运行脚本都不在核验工作区，本步也拿不到平台的运行记录。按规则 2，归为测试缺口，交人确认。参考：平台说明第 9 步开始前已在测试环境执行过全量端到端与 `functionalTests`，并且都已通过。
- 本轮亲手做的回归抽查，都与现状描述一致，没有发现不同：
  - 素材：核验 Pod 中没有两个 `_KEY`。用托管身份的 Entra 令牌直接调用 test 语音资源自定义子域的语音合成（TTS），英语、日语两段都返回 200，并在 AC-2 中被识别、翻译。这证明后半句“在不提供密钥的情况下合成”在 test 实例上可行。
  - 术语表：经界面新增 `Zorvexqa87883c → 佐维星qa87883c`，出现保存提示，列表显示 1 条。保存前同一句翻译为“Zorvexqa87883c 项目从今天开始启动。”，保存后为“佐维星qa87883c项目今天启动。”。经界面删除后列表为 0 条，`GET /api/glossary` 返回 `terms: []`，翻译恢复保留原文。
  - 字幕小窗：按钮可用，小窗中显示“正在听”与最新中文字幕。
  - 导出：文件名为 `字幕-20261213-222343.txt`。每句带时间与【日语】，与页面上的定稿一致。

### AC-4 日志与接口响应中没有 Entra 令牌或密钥 —— 达标（met）

- 证据：`evidence/ac2/ac2-desktop.json`、`evidence/ac2/ac2-mobile.json`（`jwtFindings`、`keyLike`、`ws`）、`evidence/ac2/api-speech-token.txt`、`evidence/ac4/browser-storage-scan.json`、`evidence/common/service-log-scan.txt`、`evidence/ac6/ac6-final-error-desktop.json`。
- 看到的：
  - 两次完整的字幕运行中，扫描了页面收到的全部响应正文，包括页面、脚本、`/api/glossary`、`/api/speech-token` 和全部 `/api/translations`。JWT 只出现在 `/api/speech-token`，签发方为 `urn:ms.cognitiveservices`，受众为 `urn:ms.speech` 等，不是 Entra（`sts.windows.net` / `login.microsoftonline.com`）。没有 32 位十六进制形态的密钥。
  - `/api/speech-token` 的响应只有 5 个字段，令牌只有一个。浏览器连接识别服务时，用的就是这个令牌，放在 URL 的 `Authorization` 参数中，不是另外的凭据。
  - 浏览器存储：`localStorage` 只有 `rtmt.guideSeen`，`sessionStorage` 为空，没有 cookie。存储与 DOM 中都没有 JWT。
  - 服务日志：读取状态为 `ok`，范围 22:13:28–22:23:34，931 行，包含本轮全部操作（20 次 200、2 次 403、1 次 400 的取令牌请求，以及全部翻译与术语表请求）。按 JWT（附签发方）、`Bearer …`、32 位十六进制、84 位密钥形态、`Ocp-Apim-Subscription-Key`、`api-key`、`AccountKey=` 扫描，命中 0 条。

### AC-5 IaC、依赖声明与探测脚本不用密钥 —— 无法验证（unverifiable，测试缺口 test-gap）

- 证据：`evidence/test-gaps/public-entry-limits.md`。
- 原因：AC-5 判定的对象有三类：`infra/speech`、`infra/chat-model` 的内容与创建结果，`docs/dependencies.json` 的接入映射，探测脚本的退出码。它们都不经测试环境的公开入口暴露，核验工作区里也没有这些文件。核验身份不执行云命令，也没有云资源读取权限。能证明本条的是编码计划的 DEC-1～3、PRB-1～4，以及第 6 步平台以托管身份执行探测的结果，交人确认。
- 旁证（不作判定依据）：AC-2 中，test 语音资源经托管身份换取 STS 令牌成功。按 D-1 的决定，这需要 Cognitive Services User 角色已授权。翻译也一直成功。

### AC-6 托管身份失败时按现有失败处理 —— 无法验证（unverifiable，测试缺口 test-gap）

- 证据：`evidence/test-gaps/public-entry-limits.md`、`evidence/ac6/ac6-token502-desktop.json`、`evidence/ac6/ac6-token502-desktop-error.png`、`evidence/ac6/ac6-token502-mobile.json`、`evidence/ac6/ac6-token502-mobile-error.png`、`evidence/ac6/ac6-final-error-desktop.json`、`evidence/ac6/ac6-final-error-desktop-final.png`。
- 无法验证的原因：前提是“服务的托管身份取不到令牌或没有权限”。在测试环境上，从公开入口造不出这个状态：不能改服务的身份配置，也不能撤销角色。服务端会不会返回 502、日志会不会不含令牌，只能由开发者测试证明，即编码计划的 MI-3～MI-5、APP-1、TOK-1、TRN-1，以及本地模式的 E2E-1。按规则 2，归为测试缺口。
- 本轮亲手验证了页面部分。方法是在浏览器侧按契约重放上游的失败响应，与编码计划 §6.3 远程模式的做法相同；这只证明页面怎么处理失败，不证明服务端身份失败的路径。结果都与规格一致：
  - `/api/speech-token` 返回 502 `{"error":"upstream_unavailable"}`。桌面 1440 和手机 390 下，点“开始”后都在约 1.0 秒内转为“出错”，在 30 秒以内。提示为“连不上服务，暂时无法开始翻译。请稍后再点击“开始”重试。”，“开始”可以再点，没有自动重试。手机宽度下提示完整可见。
  - 定稿翻译返回 NDJSON 错误行 `upstream_unavailable`，临时翻译照常走真实服务。失败的句子保留在原位置，显示“这句没能翻译”和英文原文。连续失败后，状态转为“出错”，提示“翻译已中断，请稍后重新开始。”

### AC-7 发布后检查 —— 本步不判定（unverifiable，测试缺口 test-gap）

- 证据：`evidence/ac7/not-judged.md`。
- 原因：意图原文写明“第 9 步不判定这一条，发布后由人确认”。本条按平台要求写成无法验证，交发布后由人确认。

### AC-8 认证方式为 credential 时拒绝启动 —— 无法验证（unverifiable，测试缺口 test-gap）

- 证据：`evidence/test-gaps/public-entry-limits.md`。
- 原因：要观察的是进程的退出码和启动日志，前提是把部署后的服务改成 `credential` 再重新启动。经公开入口做不到。能证明本条的是编码计划的 CFG-2、CFG-3、MI-6（开发者测试），交人确认。

## 未申报的自定事项

无。本轮操作中没有看到意图、规格与实现报告都没写的行为。页面、接口字段与错误码都与系统现状一致。

## 观察（不判定）

- 平台能读到的服务日志从 22:13:28 开始，看不到实例启动时的 `server_started` 及其 `authMode`。所以本轮没有直接看到启动日志中 `authMode` 为 `platform-identity`（FR-009 / 计划 §6.5）。`translation_completed` 不带 `authMode`，这与系统现状 §9.2 一致。
- 同源 `POST /api/speech-token` 带 `Content-Type: application/json` 但请求体为空时，返回 400 `invalid_request`（`evidence/common/service-log-scan.txt` 中 400 的那一次，来自 curl 调用）。浏览器发的请求带 `{}`，不受影响；也不在本次范围内。

## 冒烟的挑选与确认

- 候选：本轮不挑新的候选。本次的主路径是取语音令牌、“正在听”、出中文定稿，现有冒烟 SMK-012（SF-7，`startFailure.spec.ts`，进入“正在听”并出中文定稿）与 SMK-011（SF-1）已经覆盖。`functionalTests` 中新增的 E2E-1（`AC-6 …`）在测试环境上是浏览器侧重放，不覆盖主路径。`captions.spec.ts` 中的用例标题，核验工作区里看不到，没法写出确定能单独执行的 `-g` 过滤条件。
- 更新与去掉：实现报告写明“冒烟用例更新：无”，本轮没有确认的更新，也没有要去掉的用例。

## 汇总

| 编号 | 结论 | 归类 |
| --- | --- | --- |
| AC-1 | 达标 | — |
| AC-2 | 达标 | — |
| AC-3 | 无法验证 | 测试缺口（全量端到端是测试运行结果；回归抽查都一致） |
| AC-4 | 达标 | — |
| AC-5 | 无法验证 | 测试缺口（静态文件与第 6 步平台探测） |
| AC-6 | 无法验证 | 测试缺口（服务端身份失败造不出来；页面部分重放后都与规格一致） |
| AC-7 | 本步不判定 | 测试缺口（发布后由人确认） |
| AC-8 | 无法验证 | 测试缺口（需要重新配置服务进程） |

本轮没有发现产品缺陷。
