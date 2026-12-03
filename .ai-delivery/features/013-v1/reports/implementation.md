# 实现报告：“只显示中文”类测试遇到翻译偶发失败时误报（Feature 013-v1）

依据：已批准的编码计划 `plan.md`。本次只改测试，`src/**`、`docs/deployment.json`、`docs/dependencies.json`、IaC、脚本、Playwright / Vitest 配置均未改。

## 进度

- 已完成：
  - 第 1 次会话：步骤 1～8 全部完成（复现、`captionVerdict.ts` 与单元测试、`captionRows.ts`、4 个文件改造与 TOL-1～TOL-6、README），见下方运行记录。
  - 第 2 次会话（测试环境退回）：分析退回原因，当时依据本机压测推断“测试环境 `chat-model` 被压到限流”，以 `replan` 交回。该推断已被第 3 版计划否定（见“测试环境退回的判断”末尾的更正）。
  - 第 3 次会话（编码计划第 3 版）：确认 `docs/deployment.json` 与本 Feature 的 `runtime/deployment.json` 已还原为第 1 版内容，与提交 `3f758eb` 时相同（`git diff 3f758eb HEAD` 对两文件为空）；更正本报告的结论；lint / typecheck / build、单元测试（含 `tests/unit/e2eCommands.test.ts`）、集成测试全部通过（见“第 3 次会话运行记录”）。
  - 第 4 次会话（ai-review 退回）：streaming `runMeeting` 与 non-chinese `runRetranslate` 的“interim captions left”断言恢复为对全部临时 / 待定条目计数（见“ai-review 退回的修复（第 4 次会话）”）。
  - 第 5 次会话（验收退回，自定事项 2）：失败句时限在找不到已标明失败事件或句末时刻时不再静默跳过，改报 `failed-untimed`（见“验收退回的修复（第 5 次会话）”）。
- 正在做：无。
- 剩余：无代码工作。验证交给测试环境重跑第 8 步。
- 关键决定：按第 3 版计划保持第 1 版编排（全量 4 条、`functionalTests` TOL-1～TOL-6）；不放宽断言、不加重跑。
- 下一步：测试环境重跑第 8 步。若测试环境日志中出现 `upstream_throttled`，按 H3 的后备做法以 `replan` 提出并附测试环境日志计数；若仍是 `upstream_unavailable` / `timeout` 等连接类错误，属于平台网络问题，向平台报告。

## 测试运行记录（本机，本地模式：自起服务，连接真实 dev `speech` 与 `chat-model`）

| 命令 / 范围 | 结果 | 用时 |
| --- | --- | --- |
| `npm run lint`、`npm run typecheck`、`npm run build` | 通过 | 约 20 秒 |
| `npm test` | 29 个文件、453 个用例全部通过（含新增 26 个） | 约 6 秒 |
| chinese-only `-g "TOL-"`（TOL-1、TOL-2） | 2 通过 | 1.6 分钟 |
| streaming + captionFlow `-g "IQA-002|TOL-"`（IQA-002/004/005、TOL-3、TOL-4、TOL-5） | 4 通过 | 3.2 分钟 |
| non-chinese 全部（IQA-303、IQA-304、TOL-6、IQA-305/307、IQA-306 ×2、IQA-312） | 7 通过 | 4.3 分钟 |
| chinese-only + captionFlow `-g "IQA-30|FIN-"`（IQA-301 ×3、IQA-302 ×3、FIN-1～FIN-4） | 10 通过 | 10.1 分钟 |
| `npm run test:integration` | 9 个文件、33 个用例全部通过 | 1.5 分钟 |

4 个文件的 23 个用例（17 个现有 + TOL-1～TOL-6）在本机都已通过一次，没有真实服务偶发失败发生。未运行：`functionalTests` 命令本身（经 `scripts/e2e-run.sh` 的远程模式，需已部署的地址；本机以本地模式运行了同一批用例）、其他文件的既有端到端用例（按会话规则不运行）。没有在测试环境验证过。

## 与计划的非实质偏离

- `failSentence`、`overriddenSentences`、`failedSentences` 三个小辅助放在 `tests/e2e/captionRows.ts`（4 个文件共用），计划 §3.3 未列出；`captionVerdict.ts` 多导出一个 `judgeMeaning(slots, check)`（计划 §3.2 写“由 streaming / captionFlow 用同一记录形态写出”，抽成函数以便单元测试）。接口其余部分与计划一致。
- streaming 与 captionFlow 调用 `judgeCaptions` 时传 `isChineseFinal: () => true`：两者原来以汉字比例（≥ 0.7）判中文，不用 `isChineseTranslation`；汉字比例照旧在 `judgeMeaning` 中对中文定稿判，避免新增原来没有的判定（FR-005）。
- IQA-312 在中途停止，落定条目数不等于句数，所以只取判定中的原文痕迹、失败句上限两部分，另以“第 1 条曾进入已标明失败状态”判考点（停止时第 1 句仍是 `finalizing`，不在落定序列中，不能按位置判）。
- `judgePip` 对小窗中同一行号、同一状态的原文痕迹只报一次（逐次采样会重复出现同一行）。

## 实现中自定的事项

- 判定“已标明的失败句”：主页面行要求 `data-status="failed"`、`.caption-failed-label` 文字恰为“⚠ 这句没能翻译”且行文字以它开头；时间线事件与小窗采样只有 `textContent`，要求状态为 `failed` 且文字以该标签开头（TD-1303）。
- 失败句时限：从句末到首次出现已标明失败状态 ≤ 30 000 毫秒（与中文定稿相同的 30 秒，FR-014）；只在 captionFlow 与 streaming 中检查（TD-1310）。
- captionFlow 中“没有字幕在素材结束后开始”的断言改为只报条数，导出格式断言的失败信息改为行号（TD-1313）；证据附件中失败句事件不写原文，写 `failed: true` 与原文字符数（TD-1314）。
- 冒烟用例更新：无需更新。SMK-007（`captionFlow.spec.ts -g "FIN-1"`）的标题与命令不变，新用例标题不含“FIN-”。可选候选：TOL-1（`bash scripts/e2e-run.sh 191 tests/e2e/chinese-only.spec.ts -g "TOL-1 "`，约 3.5 分钟含安装）。

## 测试环境退回的判断（第 2 次会话）

**退回内容**：准备测试环境时，4 条 `fullEndToEndCommands`、`functionalTests[0]`、SMK-006、SMK-007 重跑一次后仍失败。其中 E2E-3（`131`）有 14 个用例失败：除本次改过的 streaming / non-chinese 用例外，还有本次没动的 `exportCaptions`（EXP-2、EXP-3）和 `glossary.translate`（GL-08、GL-08b、GL-09）；E2E-1（`111`，`stall.spec.ts`，本次没动）有 4 个用例失败；SMK-006（GL-08，只调用公开翻译接口）也失败了。失败的表现是翻译迟迟不来或句子没能翻译，例如 streaming 第 1 句在句末前没有出现临时译文，等了 120 秒只落定 3 / 6 条。

**判断（第 2 次会话，已在第 3 次会话更正，见本节末尾）：环境问题（当时推断为 `chat-model` 被同时运行的命令压到限流），不是产品错，也不是用例错。**

1. 本次没有改 `src/**`，与上一版已通过的产品相同；退回中有多个本次没动的用例失败（stall、export、glossary、SMK-006），这些与本次的判定改动无关。
2. 本机单独运行（本地模式，连接真实 dev 服务）失败的用例全部通过：GL-08、GL-08b（12 秒）；IQA-002/004/005、TOL-3、TOL-4、IQA-303、TOL-6（5 个通过，3.5 分钟）。单个页面约每分钟 65 次翻译请求（227 次 / 3.5 分钟），没有出现 `upstream_error`。
3. **并发压测复现**：在本机起一个服务（远程模式，与平台相同：`scripts/e2e-run.sh` 指向同一地址），每隔 20 秒启动一条，共 5 条同时运行（每条跑 IQA-002、TOL-3、TOL-4、IQA-303、GL-08、GL-08b）。服务日志按分钟统计的翻译完成数 / 上游限流数：13:44 为 164 / 0，13:45 为 320 / 0，13:46 为 239 / **120**，13:47 为 125 / 11；共 131 次 `upstream_throttled`。5 条中有 3 条失败，都是 TOL-3 或 TOL-4 中“标明失败的句子”不止注入的那 1 句（限流使其他句子也重试失败），也就是 AC-4 规定的“2 句以上不通过”。用时约 3 分钟。
4. 测试环境同时运行的是 4 条全量命令、`functionalTests` 与整组冒烟（冒烟中 SMK-007 FIN-1、SMK-008 FAIL-1、SMK-009 PIPN-1 都要持续翻译），最多 6 个页面同时翻译，约每分钟 390 次请求，超过上面实测的约每分钟 300 次上限（与 50K TPM 部署的 RPM 配额相符）。012 测试环境通过时，冒烟里还没有 SMK-008、SMK-009（是 012 之后才登记的），同时翻译的页面少一个；本次又在 E2E-2、E2E-3 中加入 TOL，延长了高并发的时间。计划 H3（“同时执行不触发 `chat-model` 限流”）不成立。

**为什么不在本次修**：只改用例无法降低请求速率，放宽断言或加重跑又违反规格（FR-009、FR-012）和编码规则；真正的修法是减少同时翻译的命令数（修改 `docs/deployment.json` 的 `fullEndToEndCommands` 编排，以及 `functionalTests` 与全量命令的重复部分），或者提高测试实例的配额（依赖决定）。两者都属于部署 / 依赖声明的实质变化，而且平台按计划批准时的快照部署，所以以 `replan` 交回。计划 H3 原本写的后备做法（把 TOL 挪进 E2E-4）不减少并发，解决不了这个问题。

**本次实际运行的测试**：`npm ci`、`npm run build`；本地模式 GL-08 两条（通过，12 秒）；本地模式 streaming + non-chinese 5 条（通过，3.5 分钟）；远程模式 5 条并发压测（2 条全部通过，3 条有 1～2 个用例失败，用时约 3 分钟，131 次上游限流）。没有运行：lint / typecheck / 单元 / 集成测试（本次没改代码）、其他端到端用例。没有在测试环境验证。

## 实现中自定的事项（第 2 次会话）

无（本次没有改代码和用例）。

## 测试环境退回的判断：更正（第 3 次会话）

第 2 次会话“测试环境 `chat-model` 被同时运行的命令压到限流”的结论不成立，现按编码计划第 3 版更正如下：

- 技术负责人提供的测试环境事实：web（`cand-6d35a536c2e0`）近 3 小时服务端日志中 `upstream_throttled` 为 0 次、429 为 0 次；`upstream_unavailable` 531 次（`chat-model` 512、`speech-sts` 19），`timeout` 24 次。第 8 步两次失败的原因是集群出网 SNAT 端口用满，导致连不上上游服务，平台已为出网扩容。
- 上文第 3 点的并发压测中出现的 131 次 `upstream_throttled` 来自本机连接的 dev 实例，只作为本机观察保留，不代表测试环境，也不作为测试环境的结论。上文第 4 点按 dev 实例速率推算测试环境限流，同样不成立。
- 仍然成立的部分：退回不是产品错，也不是用例判定错（本次没有改 `src/**`，本次没改的用例同样失败，单独运行全部通过）。
- 处理：不改代码、用例与部署声明，按第 1 版编排由测试环境重跑第 8 步验证（计划 H3）。

### 第 3 次会话运行记录（本机）

| 命令 | 结果 | 用时 |
| --- | --- | --- |
| `npm ci` | 通过 | 约 5 秒 |
| `npm run lint`、`npm run typecheck`、`npm run build` | 通过 | 约 6 秒 |
| `npm test` | 29 个文件、453 个用例全部通过（含 `tests/unit/e2eCommands.test.ts`，确认还原后的声明与其一致） | 约 6 秒 |
| `npm run test:integration` | 9 个文件、33 个用例全部通过 | 1.6 分钟 |

未运行：端到端用例（本次没有改代码和用例，按会话规则不运行既有用例）。没有在测试环境验证。

## 实现中自定的事项（第 3 次会话）

无（本次没有改代码、用例与声明）。

## ai-review 退回的修复（第 4 次会话）

**问题**：`tests/e2e/streaming.spec.ts` 的 `runMeeting`（IQA-002/004/005、TOL-3、TOL-4）和 `tests/e2e/non-chinese.spec.ts` 的 `runRetranslate`（IQA-303/304、TOL-6）中，“interim captions left”断言在改动前是 `expect(pending).toEqual([])`，改动后变成只数有文字的临时 / 待定条目。没有文字的临时条目（产品在一句开头先插入、等第一条临时译文到达才有文字）因此被忽略，放宽了没有失败句的运行的判定（违反 FR-005 / AC-9），计划 TD-1313 也没有这样要求。

**根因**：第 1 次会话把文字数组断言改成计数断言（TD-1313）时，照搬了 `chinese-only.spec.ts` 中原来就有的 `filter((text) => text.trim())`。这个过滤只在 chinese-only 中是原有判定，另外两个文件原来没有。

**修改**：两处改为 `expect(pending.length, 'interim captions left').toBe(0)`，对全部临时与待定条目计数，判定与改动前相同，失败信息仍只有计数。`chinese-only.spec.ts` 原来就过滤空文字，保持不变。

**复现测试**：没有补。症状要求读取的那一刻页面上正好留着一个没有文字的临时条目，在真实语音与翻译服务下时机无法控制，确定地复现不了；而用 DOM 注入或 mock 造出这种状态，又会改动被测用例或违反宪章（不用 mock 代替功能验收）。按修改前的 `toEqual([])` 对照，这个修复就是把判定原样恢复。修改前后都在本机跑了相关用例（无失败句），全部通过，但这只说明修复没有破坏这些用例，不能证明复现了缺陷。

### 第 4 次会话运行记录（本机，本地模式，连接真实 dev `speech` 与 `chat-model`）

| 命令 | 结果 | 用时 |
| --- | --- | --- |
| `npm ci` | 通过 | 约 5 秒 |
| `npm run lint`、`npm run typecheck`、`npm run build` | 通过 | 约 6 秒 |
| `npm test` | 29 个文件、453 个用例全部通过 | 约 6 秒 |
| `npm run test:integration` | 9 个文件、33 个用例全部通过 | 1.6 分钟 |
| streaming + non-chinese `-g "IQA-002\|IQA-303\|IQA-304\|TOL-3\|TOL-4\|TOL-6"` | 6 个通过 | 4.1 分钟 |

未运行：`functionalTests` 命令本身（远程模式，需要已部署的地址）、其他既有端到端用例（按会话规则）。没有在测试环境验证。

## 实现中自定的事项（第 4 次会话）

无（只把判定恢复为改动前的样子）。

## 验收退回的修复（第 5 次会话）

**退回内容**：自定事项 2（失败句时限，TD-1310）。`tests/e2e/captionVerdict.ts` 的时限检查中，`if (!first || endedAt === undefined) continue;` 在时间线里找不到失败句的已标明失败事件、或拿不到该句的句末时刻时静默跳过，等于这一句的时限检查静默通过。

**根因**：时限检查把“无法核对”当成“不用核对”处理，缺数据时直接 `continue`，没有记录任何违规。

**修改**：`judgeCaptions` 的时限部分对这两种情况各报一条新违规 `{ rule: 'failed-untimed', sentence, reason: 'no-failed-event' | 'no-sentence-end' }`，只含句序号和原因，不含文字（AC-10）；调用方原有的 `expect(violations).toEqual([])` 因此判定不通过。其他判定、用例、编排都不变，没有放宽断言，也没有加重跑。`plan.md` 的 `Violation` 联合类型、规则细节和单元用例表（U-12b）在同一提交中同步更新。

**复现测试**：`tests/unit/captionVerdict.test.ts` 新增 U-12b，包含两个反例：(1) 第 3 句的行已标明失败，但时间线里删掉它的已标明失败事件 → 期望 `no-failed-event`；(2) `sentenceEndsAt` 只给到第 2 句 → 期望 `no-sentence-end`。两条违规记录也进入 U-10 的“不含文字”检查。修改前运行：U-12b 失败（实际 `[]`），27 个用例中 26 个通过；修改后 27 个全部通过。

### 第 5 次会话运行记录（本机，端到端为本地模式，连接真实 dev `speech` 与 `chat-model`）

| 命令 | 结果 | 用时 |
| --- | --- | --- |
| `npm ci` | 通过 | 约 10 秒 |
| `npx vitest run tests/unit/captionVerdict.test.ts`（修改前） | U-12b 失败，26 / 27 通过 | 约 1 秒 |
| `npm run lint`、`npm run typecheck`、`npm run build` | 通过 | 约 20 秒 |
| `npm test` | 29 个文件、454 个用例全部通过 | 5.4 秒 |
| `npm run test:integration` | 9 个文件、33 个用例全部通过 | 1.7 分钟 |
| streaming + captionFlow `-g "TOL-"`（TOL-3、TOL-4、TOL-5，用到时限检查） | 3 个通过 | 2.6 分钟 |

未运行：`functionalTests` 命令本身（远程模式，需要已部署的地址）、其他既有端到端用例（按会话规则不运行）。没有在测试环境验证。

## 实现中自定的事项（第 5 次会话）

- 失败句时限无法核对时（时间线中没有该失败句的已标明失败事件，或没有该句的句末时刻），计为违规 `failed-untimed`，用例判定不通过（按验收退回意见补充自定事项 2）。
