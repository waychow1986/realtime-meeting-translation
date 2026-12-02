# 实现报告：团队术语表（Feature 010-v1）

> 按已批准的编码计划 `plan.md` 实现。交付 DLV-20261201-7880493464A6，步骤 implement。

## 进度

- 已完成：计划 §4 步骤 1～8 全部完成。
  - 步骤 1 共用规则：`src/shared/glossary.ts`、`contracts.ts` 错误码。
  - 步骤 2 命中与提示词：`src/server/glossary/matcher.ts`、`translator.ts`（`glossary` 参数、`isChineseSource`、`glossaryMissed`）。
  - 步骤 3 存储与业务服务：`config.ts`、`azureAuth.ts`（`sharedDefaultCredential`）、`glossary/store.ts`、`glossary/service.ts`、`logger.ts`；依赖 `@azure/storage-blob@^12.34.0`。
  - 步骤 4 接口：`http/glossaryRoutes.ts`、`app.ts`（四个接口、`/api/translations` 翻译前读取术语表）、`main.ts`、`tests/support/realApp.ts`。
  - 步骤 5 识别提示词：`recognition.ts`（`PhraseListGrammar`）、`glossaryClient.ts`、`main.ts` 开始流程。
  - 步骤 6 界面：`index.html`、`messages.ts`、`glossaryModel.ts`、`glossaryPanel.ts`、`styles.css`、`main.ts`；`topbar.spec.ts` 纳入新按钮。
  - 步骤 7 端到端：`glossary.panel.spec.ts`、`glossary.sync.spec.ts`、`glossary.translate.spec.ts`、`glossaryHelpers.ts`、`fixtures.ts`（远程模式）、`globalSetup.ts`、`playwright.functional.config.ts`、`npm run test:functional`、测试素材 `glossary` / `glossary-short`。
  - 步骤 8 收尾：README、本报告、观感检查点截图。
- 核验反馈修复（第 2 次 implement，2026-12-02）：已完成。AC4 / FR-025——拉丁字母原文紧接日文或韩文字符（“Apolloの”“はApolloを”“Apollo는”）时不按术语表翻。详见文末“核验反馈修复：拉丁原文紧接日文 / 韩文”。
- 正在做：无。
- 剩余：无（测试环境部署、核验由后续步骤进行）。
- 关键决定：见下文“与计划的差异”“实现中自定的事项”。
- 下一步：平台部署到测试环境后执行 `functionalTests` 与冒烟集。

## 与计划的差异（均为非实质，已在 `plan.md` 同一提交中注明）

| 计划位置 | 调整 | 理由 |
| --- | --- | --- |
| TD-1007 | 命中由“一个按长度排序的大正则”改为代码点前缀树上的“最左最长”扫描；规则（拉丁字母整词、不区分大小写、长者优先、汉字/假名/谚文按连续文字）不变 | 实测 500 条术语时 V8 首次执行带逐条前后断言的正则约 0.5 秒（每次术语表变化后的第一句翻译都要付出）；前缀树编译加匹配 < 5 ms（单元测试断言） |
| TD-1004 | 条件写冲突重试之间加 20～100 ms×次数的随机退避 | 集成测试中两个实例各并发新增 20 条时，不退避常有请求 3 次都冲突；最多 3 次、仍冲突返回 502 的规则不变 |
| §4 步骤 5 | `phrasesForStart` 放在 `glossaryClient.ts`（`main.ts` 调用） | 便于单元测试超时与失败路径 |
| §4 步骤 7 | 端到端辅助函数放在新文件 `tests/e2e/glossaryHelpers.ts`；`fixtures.ts` 只加远程模式 | 文件拆分 |
| §7.3 GL-11 | LF-011（按术语翻译的字幕无标记）的断言放在 GL-09 | GL-09 才有按术语翻译的真实字幕 |
| §4 步骤 4 | `RateLimits` 新增的 `glossaryReadPerMinute`、`glossaryWritePerMinute` 写成可选（缺省 600 / 1200） | 现有单元测试中构造的限流对象不需要改动；取值与计划相同 |

现有测试只做了“补齐新增必填配置”的夹具改动：`tests/unit/app.test.ts` 与 `tests/unit/config.test.ts` 的配置夹具加入 `AIDH_DEP_GLOSSARY_STORE_*` 五个变量，`app.test.ts` 的 `buildApp` 夹具加入内存版术语表服务；没有修改、删除或放宽任何断言。

## 待验证假设（计划 §9.1）的结果

| 编号 | 结果 | 证据 |
| --- | --- | --- |
| H1 模型原样写出译法 | 成立 | `tests/integration/translationGlossary.int.test.ts`：真实 `gpt-5.1`，12 句（英 6、日 3、韩 3）全部原样含译法（含英文译法 `Kubernetes`）；同句两次出现两处都是译法；`Helixa` 句不含 `Helix` 的译法；删除后不再出现；中文句不套用；日志中 `glossaryMissed` 全为 0。后备做法（占位替换）未启用 |
| H2 短语列表在 universal/v2 + 连续语言识别下可用 | 成立 | `tests/integration/speechPhraseList.int.test.ts`：带短语列表识别 `glossary` 素材 6 句，无取消，6 句均有定稿结果 |
| H3 短语列表随 `speech.context` 发送 | 成立 | 路径为 `speech.context` 消息 JSON 的 `dgi.groups[type="Generic"].items[].text`（另有 `dgi.bias: 1`）；提取函数 `tests/support/phraseList.ts`，GL-01 / GL-09 用它断言 |
| H4 测试环境出站放行存储 | 未验证（属测试环境部署） | 本会话用 dev 实例（`platform-identity` 方式）读写正常 |
| H5 azurerm 版本 | 不属本会话（IaC 未改动） | — |

## 测试运行记录（本会话）

| 类别 | 命令 | 结果 | 用时 |
| --- | --- | --- | --- |
| 静态检查 | `npm run lint`、`npm run typecheck` | 通过 | 约 6 秒 |
| 构建 | `npm run build` | 通过 | 约 1 秒 |
| 单元 | `npm test` | 27 个文件、402 个用例全部通过（新增 `glossaryRules`、`glossaryMatcher`、`glossaryService`、`glossaryApi`、`glossaryClient`、`glossaryModel`，扩充 `translator`、`config`、`logger`、`recognition`） | 约 5 秒 |
| 集成（真实 dev 实例） | `npm run test:integration` | 9 个文件、32 个用例全部通过（新增 `glossaryStore`、`translationGlossary`、`speechPhraseList`） | 约 122 秒 |
| 端到端（本次新写） | `AIDH_SERVICE_WEB_URL=http://localhost:8099 npm run test:functional`（对本机启动的构建产物，走远程模式） | 15 个：14 通过，GL-12 按设计在远程模式跳过 | 约 100 秒 |
| 端到端（本次新写，本地模式） | `xvfb-run … npx playwright test tests/e2e/glossary*.spec.ts`（按文件分批） | 全部通过，含 GL-12（服务日志不含术语） | 合计约 2 分钟 |
| 端到端（本次改动的既有用例） | `xvfb-run … npx playwright test tests/e2e/topbar.spec.ts` | 3 个全部通过 | 约 7 秒 |

未在本会话运行：其余既有端到端用例（按约定由平台在准备测试环境时运行）、冒烟集、对测试环境的 `functionalTests`。没有声称已在测试环境验证。

远程模式运行后检查了被测服务的全部日志（1263 行）：`Apollo`、`日神号`、`日神计划`、`Helix`、`盘龙`、`Zephyr`、`和风`、`Kubernetes`、`GLTEST` 出现 0 次，无 `error` / `fatal` 行。

## 观感检查点截图

`reports/screenshots/`，桌面 1366×900（LF-007 为手机宽 390×844）：

| 文件 | 检查点 | 画面 |
| --- | --- | --- |
| `LF-001.png` | LF-001 | 顶栏中的“术语表”按钮（与“字幕显示”“弹出字幕小窗”“使用引导”同一行） |
| `LF-002.png` | LF-002 | 正在听时打开面板：面板在右侧，左侧字幕区可见并继续出字幕 |
| `LF-003-LF-005.png` | LF-003～LF-005 | 面板头部说明、刷新与关闭、查找（“找到 N 条，共 12 条（最多 500 条）”）、表格三列与“原文 ↑” |
| `LF-006.png` | LF-006 | 行内新增：重复原文与空译法的就地错误、字数“x / 100”、保存与取消 |
| `LF-007.png` | LF-007 | 空状态（手机宽）：“术语表还没有术语”、用途说明、“新增第一条术语” |
| `LF-008.png` | LF-008 | 读取失败与“重试” |
| `LF-009.png` | LF-009 | 删除确认框 |
| `LF-010.png` | LF-010 | 放弃确认框 |
| `LF-011.png` | LF-011 | 真实识别与翻译：“Apollo → 日神号”生效的定稿字幕，无任何标记 |

与原型的对照：逐屏对照原型第 2 轮（`index.html`、`proto.js`、`proto.css`）的入口、面板、列表、编辑行、空 / 读取失败状态、两个确认框与提示条。第一轮截图发现新增 / 修改行为空（编辑行未挂到表格行上），修复后重新截图。与原型不同之处见“实现中自定的事项”第 8 条。

## 实现中自定的事项

需求、规格与编码计划之外由实现定下的辅助显示与操作（按这类产品的惯例做，规格“辅助显示”要求列出）。没有新增会影响结果的业务规则或数值：限额、超时与限流都取自计划（500 条、100 个字符、翻译前读取 1.5 秒、接口读写 5 秒、开始时读取 3 秒、读 600 / 写 1200 次每分钟）。

1. 焦点位置：打开面板时焦点先在“关闭术语表”，读取完成后移到查找框（术语表为空时移到“新增第一条术语”）；开始新增 / 修改时焦点在“外语原文”；保存成功或取消后回到该行的“修改”（新增时为新行），删除后回到“新增术语”；关闭面板后回到顶栏“术语表”按钮；就地错误出现时焦点移到第一个有错误的输入框。
2. 键盘：编辑行的输入框内按 Enter 即保存；面板内按 Esc 与点“关闭”相同（有未保存输入时先询问，计划 GL-07）；查找框有内容时，第一次 Esc 由浏览器清空查找框，不关闭面板。
3. 加载中显示：打开面板到读取完成前，面板主体显示“正在读取术语表…”，此时“刷新”不可用，查找与新增区域不显示。
4. 提示条：屏幕底部居中的深色提示条，首行前带绿色“✓”，正在听时第二行为“识别提示词从下次点击“开始”起按最新术语表设置。”；5 秒后自动隐藏（原型同为 5 秒）。
5. 刚保存的行以浅绿色背景淡出 2 秒（原型同样做法）。
6. 保存请求进行中，编辑行的两个输入框与“保存”“取消”不可用，防止重复提交。
7. 原型没有覆盖、按惯例补的情况与文字：
   - 列表显示中点“刷新”而读取失败：保留当前列表（正在编辑时保留编辑内容），只提示“术语表仍然读取失败，请稍后重试。”（读取失败画面中点“重试”失败时同样提示）。
   - 新增时服务端返回“已达 500 条”（别人刚好先加满）：编辑行内显示“术语表已达 500 条上限，不能再新增；请先删除不再使用的术语。”，已填内容保留，列表与条数按服务端最新内容更新。这是规格与原型都没有写到的一句文字。
   - 新增 / 修改时服务端返回“原文重复”（别人刚先保存了相同原文）：按服务端返回的最新术语表找到已有条目，在原文输入框下显示与本地检查相同的“该原文已存在：……”提示。
8. 不得不偏离原型之处（均按已批准的编码计划）：
   - 宽屏时原型把面板做成工作区的第三列；实现按 TD-1013 在所有宽度都以固定在右侧、顶栏之下的侧栏覆盖在字幕区右部（1366 宽时左侧字幕区约 830 px 可见），不改现有工作区网格。
   - 顶栏按钮不带原型中的“新”标记（原型标注，计划 §4 步骤 6）。
   - 原型中在输入框内按 Esc 是“取消编辑”；实现按计划 GL-07“Esc 与关闭按钮行为相同”。
   - 原型中“已定 Rn”标记、原型控制框与字幕下划线标注不出现在产品中（LF-011）。

## 冒烟用例更新

无。本次没有有意改动老功能；冒烟用例 SMK-001～SMK-004 用 `getByRole('status').first()` 读取运行状态，新增的提示条（同为 `status` 角色）在页面结构中位于其后且默认隐藏，不影响这些用例。

## 核验反馈修复：拉丁原文紧接日文 / 韩文（2026-12-02）

- 症状（核验 AC4）：日语识别结果“Apolloのチームは、…”的定稿字幕未用“日神号”；“はApolloを”“Apollo는”同样不生效，中间有空格时才生效。
- 根因：`src/server/glossary/matcher.ts` 的整词判断把相邻的任何字母（`\p{L}`）都当作同一个词的一部分，日文假名、汉字和韩文字母也算在内，于是“Apolloの”被当成“单词中的一部分”而不命中，模型收不到术语对。
- 修改：相邻字符属于汉字、假名、韩文（不以空格分词的文字）时视为词的边界；拉丁字母与数字相邻时仍不命中（“Helixa”“Apollo2のチーム”“のxApollo”照旧不匹配，FR-021 第 2 项不变）。中文发言照现状不套用术语表（TD-1008，在 `translator.ts` 中先行排除），不受此修改影响。
- 复现测试与前后结果：
  - 单元 `glossaryMatcher.test.ts` 新增 1 个用例：修改前失败（`expected [] to equal [{Apollo→日神号}]`），修改后通过。
  - 集成 `translationGlossary.int.test.ts` 新增 1 个用例（真实翻译模型，日 2 句、韩 1 句）：修改前失败（`expected [] to include '日神号'`），修改后通过。
  - 端到端 `glossary.translate.spec.ts` 新增 GL-08b（公开翻译接口，同上 3 句）：修改前失败，修改后通过。已在 `plan.md` §7.3 用例表补上 GL-08b（非实质，同一提交）。
- 本次运行：`npm run lint`、`npm run typecheck`、`npm run build` 通过（约 7 秒）；`npm test` 27 个文件 403 个用例全部通过（约 6 秒）；`npm run test:integration` 9 个文件 33 个用例全部通过（约 125 秒）；`glossary.translate.spec.ts` 本地模式 5 个用例全部通过（约 66 秒）。其余既有端到端用例与冒烟集未运行（由平台在准备测试环境时运行）。

### 实现中自定的事项（本次）

无。（汉字、假名、韩文字符作为拉丁原文的词边界，是 FR-021 第 2 项“完整的词”与 FR-025 在这些语言下的直接含义，不是新增规则。）

### 冒烟用例更新（本次）

无。
