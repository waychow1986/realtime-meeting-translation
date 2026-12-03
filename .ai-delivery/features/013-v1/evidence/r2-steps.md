# 第 2 轮重验操作步骤（可复现）

测试环境：`AIDH_SERVICE_WEB_URL`（`https://cand-6d35a536c2e0.eastus2.cloudapp.azure.com`，候选 `d99c98c5`，镜像 `web@sha256:f9933f69…`），2026-12-03（UTC）。两个场景同时运行，各用一个独立的浏览器上下文。

## 素材

用 `speech` 依赖 test 实例的 TTS（`en-US-GuyNeural`，16 kHz 单声道 WAV）重新合成第 1 轮的英语 6 句素材（句间停顿 2.5 秒，开头静音 1 秒，约 40.8 秒），句子同 `steps.md`。

## 操作

1. Playwright 驱动 headed Chromium（Xvfb），参数 `--use-fake-device-for-media-stream --use-fake-ui-for-media-stream --use-file-for-fake-audio-capture=<素材>%noloop`，授予麦克风权限，视口 1440×900。
2. 打开首页，按 Esc 关闭“使用引导”，截图 `01-home.png`；输入方式为“麦克风”。
3. 页面初始化脚本用 MutationObserver 记录 `#captions li.caption` 每次变化（id、`data-status`、`data-kind`、是否有文字；**不记文字本身**），存于 `data.json` 的 `timeline`。
4. 点“开始”，15 秒时截图 `02-running-15s.png`，75 秒时（素材约 41 秒播完）读取条目（状态、是否有文字、是否有失败标签与原文），截图 `03-before-stop-1440.png`。
5. 点“停止”，3 秒后再读一次条目，切到 390×844 截图 `04-stopped-390.png`，读取 `scrollWidth`。
6. S7 的失败注入同第 1 轮（意图假设 4）：拦截 `POST /api/translations`，只对 `kind: "final"` 且原文含 “login bug”（第 3 句，非考点）的请求，以 HTTP 200 返回 `{"type":"error","code":"upstream_unavailable"}`（首次与自动重试都失败）；其余请求原样发往真实服务。

| 场景 | 注入 | 证据目录 |
| --- | --- | --- |
| S6 | 无 | `r2-S6-no-failure-en/` |
| S7 | 第 3 句定稿失败 | `r2-S7-sentence3-failed-en/` |

## 结果（摘自各 `data.json` 的 `analysis`）

| 指标 | S6 | S7 |
| --- | --- | --- |
| 时间线快照数 | 48 | 44 |
| 含“没有文字的临时 / 待定条目”的快照数 | 6 | 6 |
| 75 秒时临时 / 待定条目数（含无文字的） | 0 | 0 |
| 其中无文字的 | 0 | 0 |
| 中文定稿条数 / 失败句条数 / 提示条目数 | 6 / 0 / 0 | 5 / 1（第 3 条，有标签与原文）/ 0 |
| 停止后条目 | 6 条 `final` | 5 条 `final` + 第 3 条 `failed` |
| 翻译请求：总数 / 定稿 / 被注入 | 38 / 6 / 0 | 36 / 7 / 2（首次 + 重试） |
| 390 宽度 `scrollWidth` / 视口宽 | 390 / 390 | 390 / 390 |

驱动脚本放在仓库外的临时目录，用完即弃；凭据只经环境变量传入，没有写入任何文件。
