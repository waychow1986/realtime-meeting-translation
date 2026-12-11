# 实现报告：导出字幕时附上原文语言（Feature 015-v1）

## 进度

- 已完成：步骤 1～5 全部完成：步骤 1（H-1 验证，真实 dev `speech`）；步骤 2（单元测试先行，旧代码上 50 个失败）；步骤 3（浏览器实现）；步骤 4（端到端：`exportLines.ts`、`translationOverride.ts` 记录 `sourceLanguage`、新增 `exportLanguage.spec.ts`，改 4 个现有用例）；步骤 5（README；`docs/deployment.json`、`docs/dependencies.json` 已由编码计划写入，本次未再改）；最终验证。
- 正在做：无。
- 剩余：无。
- 关键决定：按计划 TD-1501～TD-1508 实现，生产代码没有偏离；测试素材按 §9.1 后备做法 1 与 R3 调整（见下），已在 `plan.md` 步骤 1 记录。
- 下一步：无（交测试环境准备）。

## H-1 验证（步骤 1）与素材调整

- 新素材 `tests/fixtures/sentences.mix.json` 句组 `languages`（`mix-languages`）：英、日、韩、中各 1 句，每句用该语言的声音合成。
- 首版素材（句间 2 秒）：集成测试 3 次通过，但浏览器端到端中日语句在“、”处被拆成两段；去掉逗号后，集成测试中韩语句开头“비가”在语言切换处被识别成日语（“気が”）并单独成段。两种情况每段的语言都与该段定稿翻译请求的语言一致，产品行为符合规格；拆句只影响用例“每句一条”的前提（R3）。
- 按后备做法 1 只改素材：句间 3 秒；4 句改为更长、不含逗号停顿的句子，韩语句改为“오늘 저녁에…”；另加按句组的开头静音 `leadingSilenceMs` 3 秒（`tts.ts` 新增可选字段）。原因：LANG-1 有一次（首次运行）英语第一句完全没有产生定稿，页面先采集声音、再取令牌并连接识别，连接慢时开头 1 秒静音不够。
- 调整后：集成测试 `-t "015 H-1"` 连续 4 次通过（语言依次 `en-US`、`ja-JP`、`ko-KR`、`zh-CN`，每次约 15 秒）；`exportLanguage.spec.ts` 本机连续 3 次整文件运行全部通过（每次约 1.4 分钟），另外调整开头静音前单独运行 LANG-1 2 次、整文件 2 次也都通过。

## 复现记录（修改前，tdd）

- 单元：`npx vitest run --config vitest.config.ts tests/unit/exportText.test.ts tests/unit/captionTranscript.test.ts tests/unit/captionPipeline.test.ts`：修改前 50 个失败；修改后全部通过。
- 端到端：把 4 个生产文件临时换回修改前版本并重新构建，`exportLanguage.spec.ts` 两个用例都失败（`export line 3 is \`HH:MM:SS 【语言】text\``）；换回新代码后两个用例通过。

## 最终验证（本会话实际运行）

| 命令 | 结果 | 用时 |
| --- | --- | --- |
| `npm run lint`、`npm run typecheck` | 通过 | 约 30 秒 |
| `npm run build` | 通过 | 数秒 |
| `npm test` | 33 个文件、518 个用例全部通过 | 6 秒 |
| `npm run test:integration` | 10 个文件、36 个用例全部通过（含新增 H-1 混合语言用例） | 114 秒 |
| `npx playwright test tests/e2e/exportLanguage.spec.ts`（本机模式） | LANG-1、LANG-2 通过（素材定稿后连续 3 次） | 每次约 1.4 分钟 |
| `npx playwright test tests/e2e/exportCaptions.spec.ts tests/e2e/failedCaption.spec.ts tests/e2e/captionFlow.spec.ts tests/e2e/glossary.translate.spec.ts`（本机模式，本次改动的现有用例） | 20/20 通过（EXP-1～5、FAIL-1～5、FIN-1～4、TOL-5、GL-08、GL-08b、GL-09、GL-10、GL-12） | 14.4 分钟 |
| `AIDH_SERVICE_WEB_URL=http://localhost:8099 bash scripts/e2e-run.sh 201 tests/e2e/exportLanguage.spec.ts tests/e2e/exportCaptions.spec.ts`（`functionalTests` 第 1 条，远程模式，对本机启动的服务端） | 7/7 通过 | 3.2 分钟（含 `npm ci`） |
| `AIDH_SERVICE_WEB_URL=http://localhost:8099 bash scripts/e2e-run.sh 211 tests/e2e/failedCaption.spec.ts`（`functionalTests` 第 2 条，远程模式） | 5/5 通过 | 5.4 分钟（含 `npm ci`） |

说明：
- `tests/unit/glossaryMatcher.test.ts` 的“500 条术语 5 毫秒内匹配”在与端到端并行、机器负载高时有两次偶发超时；单独运行、在修改前的代码上运行、以及空闲时的全量 `npm test` 都通过。本次没有改动它涉及的代码，未处理。
- `tests/unit/e2eCommands.test.ts` 在 `exportLanguage.spec.ts` 创建前失败（计划 §5.2 已预见），创建后通过。
- 没有运行：其余既有端到端用例（由平台准备测试环境时执行全量端到端命令与冒烟集）。没有在测试环境验证过任何用例。

## 实现中自定的事项

- 业务规则：无新增。语言名称表、地区变体不区分、其他语言写代码、“语言未识别”的写法均来自意图 Q2、Q3 的答案与计划 TD-1503；导出前按 `LANGUAGE_CODE_PATTERN` 再校验一次、不合格时写“语言未识别”，来自计划 TD-1503。
- 测试素材（不影响产品行为）：混合语言句组用句间 3 秒、开头静音 3 秒和不含逗号停顿的句子，`tts.ts` 增加可选字段 `speakers`（计划内）和 `leadingSilenceMs`（计划外，原因见“H-1 验证与素材调整”，已记入 `plan.md`）。
- 冒烟用例更新：无需更新。SMK-007（FIN-1）与 SMK-008（FAIL-1）在被测提交的检出上使用已更新的导出解析，本次在本机模式下通过；冒烟集本身未改。建议（按计划步骤 5）：把 LANG-1 登记为冒烟用例，命令为 `bash scripts/e2e-run.sh 221 tests/e2e/exportLanguage.spec.ts -g "LANG-1 "`（约 1 分钟）。
