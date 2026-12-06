# AC-1 无法验证的依据与负载窗口

- AC-1 的判据是服务端到四个外部服务的同时打开连接数（FR-002、FR-003），规格指定的核对来源是服务端日志 `event=upstream_connections`（FR-020，`plan.md` §3.4、§6.5）。
- 独立测试只能经浏览器与公开接口操作测试环境（`AIDH_SERVICE_WEB_URL`），没有测试环境服务端日志或进程（`/proc`）的入口；公开接口（`/healthz`、`/api/speech-token`、`/api/translations`、`/api/glossary`）不返回连接数。`plan.md` §7.4 也写明远程模式下 A4～A7（连接数）不判定。
- 本次在测试环境上实际施加的负载（可用于平台对照测试环境日志）：
  - 基准：2026-12-04T12:22:52.7Z 起 4 分钟，1 场模拟会议，每 5 秒 1 个定稿请求（48 个）。
  - 负载：2026-12-04T12:27:17.8Z 起，20 场模拟会议错开 3 秒开始，每场每 60 秒 1 个定稿，每 4 句先发 1 个临时请求并在第一个 `delta` 后中止（共 52 个）；最后一场在约 12:38:14.8Z 结束；12:31:17.8Z 与 12:33:47.8Z 各有一场真实浏览器会议，12:38:39.8Z 再开一场。
  - 统计见 `evidence/load/summary.json`，原始记录见 `evidence/load/raw.json`，脚本见 `evidence/scripts/load.js`、`evidence/scripts/analyze.py`。
- 公开接口一侧的旁证（不能代替判据）：负载期间 0 次网络错误、0 次 `upstream_unavailable`、`/healthz` 96 次全部 200、负载后半段延迟不高于前半段。
