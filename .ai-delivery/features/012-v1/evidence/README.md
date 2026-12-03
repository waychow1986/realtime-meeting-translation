# 独立核验证据说明（Feature 012-v1，第 9 步，第 1 轮）

测试环境：`AIDH_SERVICE_WEB_URL` = https://cand-6570ba2a98ab.eastus2.cloudapp.azure.com（候选提交 398603c6），2026-12-03 07:22～07:35（UTC）。

## 怎么复现

1. 素材：`scripts/tts.py` 用语音依赖的 test 实例（TTS）合成 8 句英语会议发言，句间静音 2.5 秒，约 57 秒（`meeting.wav`；密钥只从环境变量读取，不写入任何文件）。`ac4-restart` 用其前 30 秒。
2. 驱动：`scripts/run.js <cfg>`，在 `xvfb-run` 下以 headed Chromium（Playwright 1.65.1）打开测试环境首页，关掉使用引导，按配置（`scripts/cfg/*.json`）操作：
   - 麦克风：Chromium 假麦克风播放素材一遍（`--use-file-for-fake-audio-capture=…%noloop`）。
   - 系统声音：另开一个标题为 `RTMTPLAYER` 的播放器标签页（`scripts/player.html`，经 localhost 提供），`--auto-select-tab-capture-source-by-title=RTMTPLAYER` 让共享自动选中它；进入“正在听”后开始播放。
   - 让某一句翻译失败：`scripts/inject.js` 作为初始化脚本包装页面的 `fetch`，按定稿请求的原文出现顺序给句子编号，只把指定句子的定稿请求答成 NDJSON 错误行（`retryfail` → `{"type":"error","code":"upstream_unavailable"}`，每次请求都如此，含自动重试；`reject` → `upstream_rejected`；`hangul` → 返回韩文译文造“非中文结果”），其余请求原样发往真实服务（与编码计划 §6.3、现状 §11 的造数方式一致，不改产品、不改库）。`inject.js` 同时记录每个定稿请求（`result.json` 的 `requests`）和字幕列表的每次变化（`timeline.json`）。
   - 弹出字幕小窗：点“弹出字幕小窗”，对小窗页面 `setViewportSize(560×260)`（默认尺寸；见编码计划 §1 结论 1），记录小窗 `innerWidth/innerHeight` 与窄窗口媒体查询。
   - 等到素材结束后 30 秒或状态离开“正在听”；读取主页面与小窗的字幕条目、计算样式；按需在“正在听”时导出；点“停止”；在字幕区用滚轮往上翻直到失败句完整可见；点“导出字幕”保存下载文件。
3. 汇总：`scripts/summ.py <目录>` → 各目录 `summary.txt`；`scripts/ac2.py <目录>` → `ac2-timeline-check.txt`（失败判定前后字幕与状态的变化）。

## 各目录

| 目录 | 场景 | 配置 |
| --- | --- | --- |
| `ac1-mic/` | 麦克风，1440×900，第 3 句定稿首次失败且重试也失败，第 5 句非中文结果；失败出现后打开小窗；停止后往回翻、导出 | `cfg/ac1mic.json` |
| `ac1-sys/` | 系统声音，1440×900，第 3 句首次失败且重试也失败；开始前打开小窗；正在听时导出、停止后再导出 | `cfg/ac1sys.json` |
| `ac1-reject-390/` | 麦克风，手机竖屏 390×844、特大字号，第 2 句被直接拒绝；失败出现后打开小窗 | `cfg/reject.json` |
| `ac5-three/` | 麦克风，第 2、3、4 句都首次失败且重试也失败；开始前打开小窗 | `cfg/ac5.json` |
| `only-failed/` | 麦克风，每句都被直接拒绝（只有失败句）；第 1 条失败句出现时立即导出 | `cfg/onlyfail.json` |
| `ac8-normal/` | 麦克风，不注入任何失败（翻译正常）；开始前打开小窗；导出 | `cfg/base.json` |
| `ac4-restart/` | 麦克风，第 2 句失败；停止、导出后再次点“开始”，看失败句是否仍在 | `cfg/restart.json` |
| `ac6-pip-follow/` | 麦克风，小窗 560×260 默认字号，第 3 句失败；小窗内每次字幕变化后检查最新一条是否完整可见（`follow-records.json`） | `cfg/pipfollow.json` |
| `prototype-ref/` | 批准原型第 1 轮的截图（`index.html`、`pip.html`、`export-sample.html`），用于逐屏对照 | `scripts/proto.js` |

每个场景目录：`steps.log`（逐步操作与时间）、`*.png`（截图，编号即步骤顺序）、`result.json`（页面条目、样式、请求记录）、`timeline.json`、`export-*.txt`（下载的导出文件原样）、`summary.txt`。
