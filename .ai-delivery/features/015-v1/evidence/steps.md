# 核验操作步骤（可复现）

测试环境：`AIDH_SERVICE_WEB_URL` = https://cand-529e37c3473c.eastus2.cloudapp.azure.com（`/healthz` 200），被测提交 `af09134e`。
驱动：Pod 内 Playwright 1.65.1 + Chromium（有头，xvfb，窗口 1440×900；时区 Asia/Shanghai），临时脚本放在仓库外（/tmp/qa），用后丢弃。

## 素材

`audio-fixture-mix.json`：用测试依赖 `speech` 的 TTS 合成（16 kHz 单声道 WAV）：开头静音 3 秒，依次英语（en-US-JennyNeural）、日语（ja-JP-NanamiNeural）、韩语（ko-KR-SunHiNeural）、中文（zh-CN-XiaoxiaoNeural）各 1 句，句间 3 秒，末尾静音 4 秒。浏览器以假麦克风播放一次（`--use-file-for-fake-audio-capture=<wav>%noloop`）。

## 每轮通用步骤（run-normal / run-fail / run-faildelay / run-interrupt）

1. 打开页面，关闭“使用引导”（知道了），截图 `01-initial-1440.png`，记下“导出字幕”是否可用与说明文字（`steps.log`）。
2. 点“弹出字幕小窗”打开小窗。
3. 点“开始”，等状态为“正在听”；等字幕全部落定（没有临时字幕，且 8 秒内不再变化）后点“停止”。
4. 记下主页面 `#captions` 与小窗 `#pip-captions` 的 innerHTML / 文字（`result.json` 的 `before`），截图 `03-before-export-1440.png`、`03-pip-before-export.png`。
5. 点“导出字幕”，保存下载文件 `export-1-<文件名>`；导出期间记录浏览器发出的全部请求（`exports[].requestsDuringExport`）。约 3 秒后再导出一次（`export-2-…`）。
6. 再次记录主页面与小窗（`after`），比较导出前后是否逐字相同（`sameMain`、`samePip`），截图 `04-after-export-1440.png`、`04-pip-after-export.png`。
7. 视口改为 390×844，截图 `05-after-export-390.png`（含整页 `-full`），记录 `scrollWidth/clientWidth`（`hscroll390`）。
8. `result.json` 另含：每条字幕在页面上成为定稿/失败的时刻（`finals`，页面 MutationObserver 记录）、每个定稿翻译请求的 `sourceLanguage`（`translationFinalCalls`）、`localStorage`/`sessionStorage` 内容（`storage`）。

各轮差异：

| 目录 | 差异 |
| --- | --- |
| run-normal | 不拦截任何请求，全部走真实识别与翻译 |
| run-fail | 测试侧拦截 `POST /api/translations`：含假名的定稿请求（日语句）返回 `{"type":"error","code":"upstream_unavailable"}`（重试同样失败）；含谚文的定稿请求（韩语句）返回英文译文，使其变为“（此句未能翻译成中文）”提示 |
| run-faildelay | 只让日语句的定稿请求在 8 秒后返回 `upstream_unavailable`（重试同样），使该句的失败判定晚于下一句（韩语）的定稿，用于核对“时间不倒序”规则 |
| run-interrupt | 第 1 句定稿、第 2 句出现临时字幕后立即点“停止” |

注意：使用 `page.route` 拦截请求时，Playwright 会使字幕小窗的同源样式表无法加载（`harness-pip-probe/` 对照：同一页面只加不加 `page.route` 的区别），因此 run-fail、run-faildelay 不保留小窗截图；小窗观感以 run-normal、run-interrupt（不拦截）为准。

## 识别语言改写轮（run-ws-mix / run-ws-none / run-ws-none-fail）

测试侧用 `page.routeWebSocket` 转发浏览器与识别服务之间的 WebSocket，只改写识别服务下发的 `speech.hypothesis` / `speech.phrase` JSON 中的 `PrimaryLanguage.Language`（模拟识别服务给出其他语言或不给出语言），其余原样转发：

| 目录 | 改写 |
| --- | --- |
| run-ws-mix | `ja-JP` → `fr-FR`；`ko-KR` → 删除语言字段（`result.json` 的 `wsSamples` 记录了改写前每条消息的语言） |
| run-ws-none | 所有消息删除语言字段 |
| run-ws-none-fail | 所有消息删除语言字段，并像 run-fail 一样让日语句定稿翻译失败 |

然后开始、等落定、停止、导出（`export-<文件名>`）、截图 `01-before-export-1440.png`。

## 服务日志

`service-logs-check.txt`：在平台提供的测试环境服务日志（`QA_SERVICE_LOGS_DIR`，status ok）中检索本次合成句子的片段与“语言未识别”，并统计核验期间的事件类型。
