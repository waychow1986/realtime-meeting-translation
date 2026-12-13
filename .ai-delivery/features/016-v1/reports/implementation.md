# 实现报告：语音转文字和对话模型服务改为用托管身份访问（Feature 016-v1）

## 进度

- 已完成：计划步骤 1～7 全部完成；最终验证。
  - 步骤 1：H-6、H-2 在 dev 上验证。授予 “Cognitive Services User” 后，两个探测脚本以托管身份运行，退出码 0。speech 两条约束为 `satisfied`，说明以 `STS issueToken returned HTTP 200 for the managed identity's Entra token` 开头；chat-model 为 `authenticated: true`。MI-1、MI-2 在旧代码上通过。
  - 步骤 2：单元测试先行。在旧代码 / 旧脚本上，CFG-2、CFG-3、SCN-1～SCN-3 失败；PRB 在 016 之前的探测脚本上 7/8 失败。TOK-1、TRN-1、APP-1、APP-2 在旧代码上就能通过，这符合计划 TD-1603：行为已经存在，本次只是用测试钉住。
  - 步骤 3：`config.ts`、`azureAuth.ts`。
  - 步骤 4：`secretScan.ts`、`tts.ts`、`realApp.ts`。
  - 步骤 5：探测脚本、IaC、依赖声明由编码计划写入，本次没有改。
  - 步骤 6：E2E-1。
  - 步骤 7：README。
- 正在做：无。
- 剩余：无。
- 关键决定：
  - 按 TD-1601～TD-1615 实现，生产代码没有偏离计划。
  - 有两处非实质偏离，已写入 `plan.md` 步骤 6：
    - 失败身份的注入放在 `tests/support/realApp.ts` 的选项里。
    - 会话中只运行新写的端到端用例 E2E-1。
- 下一步：无，交给测试环境准备。

## 改了什么

| 文件 | 目的 |
| --- | --- |
| `src/server/config.ts` | 新增 `IdentityAuthConfig`。speech 与 chat-model 的 `AUTH_MODE` 只接受 `platform-identity`：缺失、为空、`credential` 或其他值时，只报该变量名；不读取两个 `_KEY`。glossary-store 不变（TD-1601）。 |
| `src/server/auth/azureAuth.ts` | 删除 `staticHeaderAuth`。`AuthProvider.mode` 收窄为 `platform-identity`。`speechAuth`、`chatAuth` 恒返回 `identityAuth()`（TD-1602）。 |
| `tests/support/secretScan.ts` | 新增 `entra-access-token` 规则：按 JWT 签发方识别 Entra 令牌。去掉“没有 `_KEY` 就抛错”的检查（TD-1608）。 |
| `tests/support/tts.ts` | 用托管身份的 Entra 令牌直接调用自定义子域的 `/tts/cognitiveservices/v1`，不经 STS，不读取 `TTS_HOST`（TD-1609）。 |
| `tests/support/realApp.ts` | 新增 `speechAuth`、`chatAuth` 选项，可以换入真实的失败身份（MI-3～MI-5）。 |
| `tests/unit/*`（config、tokenService、translator、app、glossaryApi） | 基准配置改为 `platform-identity`，改用 `identityAuth(假凭据)`。新增 CFG-1～5、TOK-1、TRN-1、APP-1、APP-2。 |
| `tests/unit/probes.test.ts`（新） | PRB-1～4：在 PATH 前放一个假的 `curl`，离线运行两个探测脚本。 |
| `tests/unit/keylessDeclarations.test.ts`（新） | DEC-1～3：静态检查 IaC、依赖声明和探测脚本。 |
| `tests/unit/secretScan.test.ts`（新） | SCN-1～3。 |
| `tests/integration/managedIdentity.int.test.ts`（新） | MI-1～MI-7：真实 dev 实例，真实托管身份。 |
| `tests/e2e/startFailure.spec.ts` | 新增 E2E-1，标题为 `AC-6 服务的托管身份取不到令牌：点“开始”后 30 秒内转为出错并提示连不上服务`。 |
| `README.md` | 配置表与认证说明：两项服务只用托管身份；TTS 鉴权方式；`identity` 连接行始终出现；待确认事项中的认证方式改为已决定。 |

## 怎么证明

| 验收标准 | 测试 | 本会话结果 |
| --- | --- | --- |
| AC-1 | CFG-1；MI-7（构建产物不带密钥启动，`/healthz` 返回 200 `{"status":"ok"}`，没有 `config_invalid`，`authMode` 为 `platform-identity`） | 通过 |
| AC-2 | APP-2；MI-1（同源 `/api/speech-token` 返回 200，恰好 5 个字段；用返回的令牌与识别端点握手，返回 101） | 通过。页面“正在听”与中文字幕由全量端到端 `captions`/`microphone`/`system` 证明，平台执行 |
| AC-3 | SCN-3。素材合成不需要密钥：`speechRecognition.int` 先清空缓存，再用新的 `tts.ts` 合成，通过；`e2e-run.sh` 远程模式的 globalSetup 在全新副本中合成，通过 | 全量端到端由平台在测试环境执行，本会话没有运行 |
| AC-4 | APP-1、APP-2、SCN-1、SCN-2；MI-1（响应和日志中没有本进程的 Entra 令牌，扫描无命中）；MI-2（STS 令牌的签发方不是 Entra，并用真实令牌校准了扫描规则） | 通过 |
| AC-5 | DEC-1～3、PRB-1～4；在 dev 上以托管身份运行两个真实探测脚本：退出码 0，约束全部 `satisfied`，speech 的说明中写有 issueToken 返回 200 | 通过。第 6 步的平台探测是平台证据 |
| AC-6 | TOK-1、TRN-1、APP-1；MI-3（取不到令牌，返回 502，不到 10 秒）；MI-4（受众不对的真实令牌，STS 返回 401/403，接口返回 502）；MI-5（翻译两种失败都返回 `upstream_unavailable`）；E2E-1 | 通过 |
| AC-7 | — | 发布后由人确认，本次不判定 |
| AC-8 | CFG-2、CFG-3；MI-6（进程退出码 1，恰好一行 `config_invalid`，`configKeys` 为变量名，输出中没有哨兵密钥） | 通过 |

AC-6 页面部分的证据性质（计划 §7.3）：
- 在测试环境（远程模式）中，E2E-1 是**浏览器侧重放 502** 的证据，带注解 `injected-response`。
- 托管身份真实失败的证据来自两处：
  - 本地模式运行 E2E-1：另起的服务设 `AZURE_FEDERATED_TOKEN_FILE=/nonexistent/...`、`AZURE_AUTHORITY_HOST=https://127.0.0.1:1/`，真实取不到令牌。结果通过：约 2 秒转为“出错”，提示为“连不上服务……”，`/api/speech-token` 收到 `[502]`。日志中的 `speech_token_failed` 带 `authMode: platform-identity`，没有 `upstreamStatus`，说明没有走到 STS；扫描无命中。
  - dev 上的 MI-3～MI-5。

## 最终验证（本会话实际运行）

| 命令 | 结果 | 用时 |
| --- | --- | --- |
| `npm run lint`、`npm run typecheck` | 通过 | 约 10 秒 |
| `npm run build` | 通过 | 数秒 |
| `npm test` | 36 个文件、554 个用例全部通过 | 6 秒 |
| `npm run test:integration`（dev 真实实例） | 11 个文件、45 个用例全部通过（含 MI-1～MI-7） | 120 秒 |
| `xvfb-run … npx playwright test tests/e2e/startFailure.spec.ts -g "AC-6"`（本地模式） | 2 个通过：E2E-1，以及标题中含 “AC-6” 的既有 SF-7 | 45 秒 |
| `AIDH_SERVICE_WEB_URL=http://localhost:8099 bash scripts/e2e-run.sh 201 tests/e2e/startFailure.spec.ts -g "AC-6"`（远程模式，对本机启动的服务） | Playwright 2/2 通过，退出码 0；脚本整体退出码 1，原因见下面的观察项 | 48 秒 |

说明：
- 第一次全量集成测试与本地端到端同时运行时，`translationChinese.int` 有 1 次收到模型的 `error` 行。原因是两边同时请求 dev 模型。随后单独运行两次都通过，空闲时的全量集成测试也全部通过。本次没有改动它涉及的代码。
- 没有运行的：其余既有端到端用例和全量端到端命令。它们由平台准备测试环境时执行。没有在测试环境验证过任何用例。
- 观察项（不在范围内，没有修改）：本 Pod 中 `.ai-delivery/smoke/` 由平台以只读挂载（目录 `dr-xr-sr-x`）。`scripts/e2e-run.sh` 结束时清理临时副本，删不掉副本中的这个文件，所以脚本以 1 退出，而 Playwright 本身以 0 退出。平台在提交的全新检出上执行时，文件权限来自 git，预计不受影响；如果测试环境中的 `functionalTests` 因此失败，应按这个原因判断。

## 实现中自定的事项

- 无新的业务规则或数值。
- 测试辅助 `realApp.ts` 新增替换认证的选项，只用于测试。
- E2E-1 的 30 秒判定沿用现有常量 `DEADLINE_WITH_MARGIN_MS`（30 秒加 1 秒判定余量）。
- 没有界面改动，不涉及原型偏离，也不需要截图。
- 冒烟用例更新：无。
