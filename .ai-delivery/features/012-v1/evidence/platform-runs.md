# 无法在公开入口亲手观察的部分：依据与出处

本文件说明 AC-6、AC-7 与 AC-8 中“项目自动测试”部分的判定依据。核验会话的工作区只有 `.ai-delivery/` 下的交付文档，不含项目源代码与测试代码（按规则也不读），也读不到平台执行全量端到端命令的日志。

1. `reference/runtime/independent-test.md`：“第 8 步部署后，平台对着测试环境执行部署声明的全量端到端命令、开发者命令中 `functionalTests` 的命令（本次的端到端用例）与项目冒烟集中每个用例的命令，失败的自动重跑一次，仍失败的回到实现（第 7 步）……第 9 步开始时这些都已通过。”——本轮核验在这一前提下开始（提示中的 `environment.services[0].health` 为 `healthy`）。
2. 编码计划 `plan.md` §5.2 写明全量端到端命令新增 E2E-4 `bash scripts/e2e-run.sh 141 tests/e2e/failedCaption.spec.ts tests/e2e/pipNarrow.spec.ts`，§7.4 描述 PIPN-1 用例内容。核验无法读取 `docs/deployment.json` 与 `tests/e2e/pipNarrow.spec.ts` 本身来核对。
3. 实现报告 `reports/implementation.md`“进度 · 步骤 5、6”：在撤掉 TD-1102（删去 `contain: size`）的临时工作树上 PIPN-1 失败、恢复后通过——这是开发者自述，核验无法在测试环境上复现（测试环境只部署当前代码，核验不能改代码）。
4. 核验亲手能做的替代观察：`ac6-pip-follow/` 中，在测试环境的当前代码上以 560×260 打开小窗（命中窄窗口媒体查询），字幕超出小窗高度（滚动余量 588 px）后，66 次字幕变化每次最新一条都完整可见——即 PIPN-1 要守护的产品行为当前成立；但这不能证明“自动测试存在、列入全量命令、能在撤掉修复时失败”。
