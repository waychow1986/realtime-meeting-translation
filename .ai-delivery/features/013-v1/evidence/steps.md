# 独立核验操作步骤（可复现）

测试环境：`AIDH_SERVICE_WEB_URL`（`https://cand-6d35a536c2e0.eastus2.cloudapp.azure.com`，候选 `03da2885`），2026-12-03 14:56～15:02（UTC）。

## 素材（自行合成）

用 `speech` 依赖 test 实例的 TTS（`AIDH_DEP_SPEECH_TTS_HOST`，16 kHz 单声道 WAV）合成两段素材，句间停顿 2.5 秒：

- 英语 6 句（`en-US-GuyNeural`，约 41 秒）：① Good morning everyone, let's start the weekly project meeting. ② First, the database migration finished last Friday without any data loss. ③ Second, the mobile release is delayed by one week because of a login bug. ④ Third, we need two more testers for the payment module. ⑤ Please send your budget estimates to finance before Thursday. ⑥ That's all for today, thank you for joining.
- 韩语 6 句（`ko-KR-InJoonNeural`，约 40 秒）：① 오늘 회의를 시작하겠습니다. ② 지난주 서버 이전 작업은 문제없이 끝났습니다. ③ 다음 주에는 새로운 디자인을 검토할 예정입니다. ④ 예산 보고서는 금요일까지 제출해 주세요. ⑤ 고객 설문 결과는 매우 긍정적이었습니다. ⑥ 오늘 회의는 여기서 마치겠습니다.

## 浏览器操作（每个场景一个独立浏览器上下文）

1. Playwright 1.65.1 驱动 headed Chromium（Xvfb），参数 `--use-fake-device-for-media-stream --use-fake-ui-for-media-stream --use-file-for-fake-audio-capture=<素材>%noloop`，授予麦克风权限，视口 1440×900。
2. 打开首页；首次访问弹出“使用引导”，按 Esc 关闭。输入方式选“麦克风”。
3. 需要小窗的场景点“弹出字幕小窗”。
4. 点“开始”，等 75 秒（素材约 41 秒播完）。期间每 2 秒对比一次主页面 `#captions li.caption` 与小窗 `#pip-captions li.caption`（`data-segment-id`、`data-status`、文字）；页面初始化脚本用 MutationObserver 记录字幕区每次变化（时间线，存于各场景 `data.json` 的 `timeline`）。
5. 失败注入（意图假设 4、spec“假设”最后一条的做法）：在浏览器上下文中拦截 `POST /api/translations`，只对 `kind: "final"` 且原文含指定关键词的请求，以 HTTP 200 返回一行 `{"type":"error","code":"upstream_unavailable"}`（首次与自动重试都失败）；其余请求原样发往真实服务。命中记录见 `data.json` 的 `reqLog`（只记 kind / 是否注入，不记原文）。
6. 截图（运行中、小窗），读出主页面与小窗条目（状态、`data-kind`、`.caption-failed-label`、`.caption-failed-source`），点“停止”，点“导出字幕”读取下载文件（`data.json` 的 `exportText`），再在 390×844 下截图。
7. `analysis.json` 由时间线计算：未标明失败的条目中出现谚文 / 假名或 3 个以上连续拉丁字母的次数、各失败句首次进入失败的时刻与位置、该条目的状态序列、进入失败后的变化次数、小窗不一致采样数。

| 场景 | 素材 | 注入失败的句 | 小窗 | 证据目录 |
| --- | --- | --- | --- | --- |
| S1 | 英语 | 第 3 句（mobile release，非考点） | 开 | `S1-one-failed-en-pip/` |
| S2 | 韩语 | 第 3 句（디자인，非考点） | 开 | `S2-one-failed-ko-pip/` |
| S3 | 英语 | 第 3、5 句（mobile release、budget） | 关 | `S3-two-failed-en/` |
| S4 | 英语 | 第 1 句（good morning，相当于 streaming 的考点句） | 关 | `S4-first-sentence-failed-en/` |
| S5 | 韩语 | 无 | 开 | `S5-no-failure-ko-pip/` |

驱动脚本放在仓库外的临时目录，用完即弃；凭据只经环境变量传入，未写入任何文件。
