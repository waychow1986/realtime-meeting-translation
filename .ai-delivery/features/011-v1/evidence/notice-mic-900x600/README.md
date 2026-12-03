# 补充运行：未能翻译成中文（麦克风 · 900×600 · 默认字号，2026-12-03 00:32:09Z）

步骤同 `../mic-900x600/README.md`（默认字号、不开小窗）。另在浏览器中拦截第 4 句（含 “Maria”）的定稿翻译请求，返回英文译文 NDJSON（`{"type":"delta","text":"Maria will share ..."}` + `{"type":"done"}`），模拟翻译服务返回非中文；其余请求照常发往测试环境。这与项目端到端测试的做法相同（浏览器初始化脚本包装请求，system-current §11），只用于观察提示条目的显示，不代替真实服务的功能证据。
- `api.log` 中 `injected` 两行：首次定稿请求与 `retranslate: true` 的重译请求都被返回英文。
- 结果：第 4 句定稿为提示条目“（此句未能翻译成中文）”（`data-status="final" data-kind="notice"`），说完后 0.3 秒出现；第 5、6 句照常临时 → 定稿；导出文件不含该提示（5 行）。截图 `05-end-plus-30s.png`、`06-scrollback-top-running.png`。
