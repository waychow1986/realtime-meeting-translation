# 复现步骤（第 9 步独立核验，2026-12-13）

被测环境：`AIDH_SERVICE_WEB_URL` = https://cand-b40ac76b8e96.eastus2.cloudapp.azure.com（候选 2f4811f6dda5…，单实例 `web-5c8557b8fc-x7cl9`）。
驱动：Playwright 1.65.1 + Chromium（无头），临时脚本放在仓库外的 `/tmp/qa`，用完即弃。TLS 校验未关闭。
运行标记：`qa87883c`（只用在术语表条目上，已经通过界面删除）。

## 素材（AC-3 后半句的旁证）

核验 Pod 中没有注入任何 `AIDH_DEP_SPEECH_KEY` / `AIDH_DEP_CHAT_MODEL_KEY`（变量名清单见 `ac1/injected-dep-variable-names.txt`）。
用 Pod 的托管身份（workload identity，`AZURE_FEDERATED_TOKEN_FILE` 换取 Entra 令牌，作用域 `https://cognitiveservices.azure.com/.default`），直接调用 test 语音资源的自定义子域 `/tts/cognitiveservices/v1`，合成了两段素材，都返回 200：
- `en1.wav`（英语，381244 字节）："Good morning everyone. Today we will review the quarterly sales results and discuss the budget for next year."
- `ja1.wav`（日语，372444 字节）："おはようございます。今日は新しいプロジェクトのスケジュールについて話し合います。"
令牌没有打印，也没有写入任何文件。

## AC-1
1. `curl -i $AIDH_SERVICE_WEB_URL/healthz` → `ac1/healthz.txt`。
2. 读取平台提供的服务日志（`QA_SERVICE_LOGS_DIR`），每 20 秒累积一次，覆盖 22:13:28–22:23:34。统计与扫描结果见 `common/service-log-scan.txt`，读取状态见 `common/service-log-status.json`。

## AC-2
1. 用 Chromium 打开页面（桌面 1440×900；手机 390×844）。假麦克风播放 `en1.wav`（桌面）或 `ja1.wav`（手机）。关闭“使用引导”，“输入方式”保持“麦克风”，点“开始”。
2. 每秒记录一次状态；进入“正在听”时截图，之后再等 25 秒截取字幕。记录 `/api/speech-token` 响应的字段名与令牌签发方（不记录令牌值），以及到识别服务的 WebSocket 主机和路径。
3. 点“停止”。结果：`ac2/ac2-desktop.json`、`ac2/ac2-mobile.json` 与对应截图。
4. 接口：`curl -X POST -H "Origin: <同源>" -H 'Content-Type: application/json' -d '{}' /api/speech-token`；不带请求体再调一次；跨源 Origin 调一次。结果（令牌已遮盖）见 `ac2/api-speech-token.txt`。

## AC-4
- AC-2、AC-3、AC-6 的每次浏览器运行中，扫描页面收到的全部响应正文：JWT 只出现在 `/api/speech-token`，签发方都是 `urn:ms.cognitiveservices`；没有 32 位十六进制形态的密钥（见各 json 的 `jwtFindings`、`keyLike`）。
- 浏览器存储与 DOM 扫描：`ac4/browser-storage-scan.json`。
- 服务日志扫描（JWT 及其签发方、`Bearer`、32 位十六进制、84 位密钥形态、`Ocp-Apim-Subscription-Key`、`api-key`、`AccountKey=`）：`common/service-log-scan.txt`。

## AC-3（回归抽查）
- 术语表：通过界面新增 `Zorvexqa87883c → 佐维星qa87883c`。保存前后各经公开接口 `/api/translations` 翻译同一句，确认之后再经界面删除：`ac3/gl.json`、`ac3/gldel.json`、`ac3/gl-*.png`。
- 字幕小窗与导出：播放 `ja1.wav` 14 秒后打开字幕小窗；停止后导出：`ac3/exp.json`、`ac3/export.txt`、`ac3/pip.png`、`ac3/exp-0-running.png`。

## AC-6（页面部分，浏览器侧重放）
- `token502`：用 `page.route` 让 `/api/speech-token` 返回 502 `{"error":"upstream_unavailable"}`（与契约相同），点“开始”，每秒检查状态。桌面与手机各跑一次：`ac6/ac6-token502-*.json|png`。
- `final-error`：`kind=final` 的 `/api/translations` 返回 NDJSON `{"type":"error","code":"upstream_unavailable"}`，`partial` 照常走真实服务：`ac6/ac6-final-error-desktop.*`。
