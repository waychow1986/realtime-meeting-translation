# 实现报告：“只显示中文”类测试遇到翻译偶发失败时误报（Feature 013-v1）

依据：已批准的编码计划 `plan.md`。本次只改测试，`src/**`、`docs/deployment.json`、`docs/dependencies.json`、IaC、脚本、Playwright / Vitest 配置均未改。

## 进度

- 已完成：
  - 复现（plan §7.3 末段）：在旧判定上运行 TOL-1、TOL-3 的雏形（只加失败注入，判定不变）。TOL-1：等待“第 6 条中文定稿”120 秒超时（只有 5 条），用时 2.0 分钟；TOL-3：等待期间循环播放的第 1 句被当成第 6 条定稿，锚点检查报“第 1 句出现在第 1、6 条”，用时 51 秒。两条都判不通过，即误报得到复现。
  - 步骤 1～2：`tests/unit/captionVerdict.test.ts`（U-1～U-15，26 个用例）先写，模块不存在时运行失败；`tests/e2e/captionVerdict.ts` 实现后全部通过。
  - 步骤 3：`tests/e2e/captionRows.ts`（`mainRows`、`pipRows`、`failedSourceTexts`、`waitForSettledCaptions`，另加 `failSentence`、`overriddenSentences`、`failedSentences`）；`fixtures.ts` 时间线事件加 `id`。
  - 步骤 4：chinese-only（`runDrama`）+ TOL-1、TOL-2，真实服务通过。
  - 步骤 5：streaming（`runMeeting`）+ TOL-3、TOL-4，真实服务通过；IQA-002/004/005 通过。
  - 步骤 6：captionFlow（`runFlow` 加 `rules`、返回行与导出）+ TOL-5，真实服务通过。
  - 步骤 7：non-chinese（`onlyChinese`、`runRetranslate`）+ TOL-6。
  - 步骤 8：README 补充说明。
- 正在做：无。
- 剩余：无代码工作。
- 关键决定：见“实现中自定的事项”。
- 下一步：无。平台准备测试环境时执行 `functionalTests` 与全量端到端命令。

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
