# 独立测试报告：团队术语表（Feature 010-v1）

> 步骤 verify · **第 3 轮**：`recheck.round = 3`、`basis = null`、`items = null`，`verificationScope = "full"`，本轮在新的测试环境上**全部条目重新亲手验证**。
> 被测环境：`AIDH_SERVICE_WEB_URL`（服务 web，镜像 sha256:1d4d8bdb…，候选提交 5489e058），2026-12-02 UTC。
> 范围理由：本轮为全量核验；实现报告自第 2 轮以来只改了端到端用例（读日志断言拆分、IQA-011、IQA-119），写明“产品代码没有改动”，但候选镜像是新的，按全量逐条重验。
> 依据：`intent.md`（AC1～AC12、假设 1～8）、`spec.md`（AC13～AC19、FR、LF-001～LF-011）、已批准原型 `prototype/`、`plan.md` §2 接口契约与 §6 可测性约定、`reports/implementation.md`“实现中自定的事项”。
> 做法：Playwright（playwright-core 1.65.1）驱动 Chromium 1255（另用 Firefox 作“另一种浏览器”），临时脚本放在仓库外 `/tmp/vt3`，副本见 `evidence/scripts/`（与第 1、2 轮同一套脚本，本轮只把输出目录改为 `evidence/r3/`）；测试语音用 speech 依赖 test 实例的 TTS 合成，经 Chromium 假麦克风播放。密钥只作请求头使用，不写入任何证据。
> 本轮证据全部在 `evidence/r3/`；`evidence/` 根目录下的文件是第 1、2 轮的证据，本轮结论不引用。

## 要判定的条目

| 编号 | 考什么 | 风险 |
| --- | --- | --- |
| AC1 | 能进入术语表、看到全部术语；空表无示例 | 中 |
| AC2 | 新增后出现；原文/译法为空或空白不能保存并提示 | 高（数据规则） |
| AC3 | 修改后显示新内容；删除后不再出现 | 高（核心流程） |
| AC4 | 含 X 的定稿字幕为 Y；同场多次都为 Y（含日/韩紧接） | 高（核心结果） |
| AC5 | 正在听时改译法：之后的新句为 Z，之前的仍为 Y | 高 |
| AC6 | 换电脑 / 浏览器 / 清除数据 / 服务重启后一致 | 高 |
| AC7 | 甲保存后乙（正在听）的新字幕按新译法，无需刷新 | 高 |
| AC8 | 删除后新句不再强制该译法 | 高 |
| AC9 | 小窗与导出文件与主页面同一句文字相同 | 中 |
| AC10 | 服务日志不出现术语原文或译法 | 高（数据安全） |
| AC11 | 开始时识别提示词含当时全部原文；空表不带 | 中 |
| AC12 | 无需登录，任何人都能查看与编辑 | 中 |
| AC13 | 删除先确认；取消仍在；确认后消失 | 中 |
| AC14 | 按原文字母序（不分大小写）；查找筛选与无结果提示 | 中 |
| AC15 | Helix 不匹配 Helixa；独立 Helix 按“盘龙” | 高 |
| AC16 | 英文译法（Kubernetes → Kubernetes）可保存且字幕保留 | 中 |
| AC17 | 甲修改时乙删除：甲保存不生效、提示、列表刷新 | 高 |
| AC18 | 未保存时关闭先询问；继续编辑/放弃 | 中 |
| AC19 | 重复（大小写/空白）、超 100 字、500 条上限不能保存 | 高 |
| LF-001～LF-011 | 观感检查点（对照已批准原型） | 中 |

## 测试数据与可复现步骤

- 开测时（11:17 UTC）测试环境术语表为空（`evidence/r3/AC1-empty-api.json`：`{"terms":[]}`）。全部测试数据由本轮经公开接口或页面创建，测完删除（`GLV-` 前缀或 Apollo / Helix / Zephyr / Kubernetes 等测试词）。
- 每个脚本的完整操作记录（时间、步骤、页面文字、接口结果）：`evidence/r3/ui1.log`（增改删、校验、排序、查找、两个确认框）、`ui2.log`（接口规则、500 条上限、并发）、`ui3.log`（跨浏览器、刷新、读取/保存失败）、`ui4.log`（390 手机宽、顶栏布局）、`speech*.log` 与 `r2-*.log`（真实语音、翻译接口）。
- 桌面 1440×900 与手机竖屏 390×844 都截图并逐张查看。

## 逐条结论

### AC1 进入术语表、看到全部术语；空表无示例 —— 达标

- 预期：顶栏“术语表”打开面板，列出全部条目（原文、中文译法）；空表显示为空，无任何示例或预置术语（FR-001～FR-004）。
- 实测：空表时面板显示“术语表还没有术语”、用途说明与“＋ 新增第一条术语”，没有任何条目，接口 `terms: []`；新增 3 条后列表 3 行，每行原文与中文译法，“共 3 条（最多 500 条）”；500 条时列表可滚动，“共 500 条”。
- 证据：`evidence/r3/AC1-empty-1440.png`、`evidence/r3/AC1-empty-api.json`、`evidence/r3/AC14-LF-005-list-sorted.png`、`evidence/r3/AC19-500-full.png`、`evidence/r3/ui1.log`。

### AC2 新增保存后出现；空或只有空白不能保存并提示 —— 达标

- 预期：两项都空 → 两个输入框下各自提示；只有空格（含全角空格）同样；只空译法时只提示译法；内容保留，术语表不变；合法内容保存后出现在列表并写入服务端（FR-007、FR-010-1、FR-052）。
- 实测：两项空 → “请填写原文（不能为空或只有空格）”“请填写中文译法（不能为空或只有空格）”，`aria-invalid=true`；`"   "` 与 `"　 　"` 同样提示，输入框内容保留；只空译法时只出现译法提示；此时接口 `terms` 仍为空。填“Zephyr → 和风”保存后提示“已保存“Zephyr → 和风”。之后新出现的字幕按此译法翻译，已显示的字幕不变。”，列表出现该条，接口中有同一条。直接调接口：空原文、全角空白均 400 `invalid_term`（problems 逐项列出），术语表不变。
- 证据：`evidence/r3/AC2-empty-both.png`、`evidence/r3/AC2-whitespace.png`、`evidence/r3/AC2-target-empty.png`、`evidence/r3/AC2-after-invalid-api.json`、`evidence/r3/AC2-saved-zephyr.png`、`evidence/r3/AC2-after-save-api.json`、`evidence/r3/AC19-AC2-api-rules.json`、`evidence/r3/ui1.log`。

### AC3 修改后显示新内容；删除后不再出现 —— 达标

- 预期：同时改原文与译法保存后，列表与服务端都是新内容；删除确认后列表与服务端都没有该条。
- 实测：“Helix → 盘龙”改为“Helix2 → 螺旋”，列表与接口都是新内容；删除“Helix2”确认后提示“已删除“Helix2”。之后的新字幕不再按此译法翻译，已显示的字幕不变。”，列表与接口中都没有。另一浏览器（Firefox）的修改、删除同样生效（见 AC12）。
- 证据：`evidence/r3/AC3-modified.png`、`evidence/r3/AC3-after-modify-api.json`、`evidence/r3/AC3-AC13-deleted.png`、`evidence/r3/AC3-after-delete-api.json`、`evidence/r3/ui1.log`。

### AC13 删除先确认；取消仍在；确认后消失 —— 达标

- 实测：点“删除”弹出“删除这条术语？”，内容“Helix2 → 螺旋”及说明；点“取消”后列表与接口中该条仍在；再次删除并确认后消失。
- 证据：`evidence/r3/AC13-LF-009-delete-confirm.png`、`evidence/r3/AC13-after-cancel-api.json`、`evidence/r3/AC3-AC13-deleted.png`、`evidence/r3/ui1.log`。

### AC14 按原文字母序（不区分大小写）；查找与无结果提示 —— 达标

- 预期：保存顺序 Zephyr、apollo、Helix，显示顺序 apollo、Helix、Zephyr；查找按原文或译法、不区分大小写；无匹配显示提示。
- 实测：显示 apollo、Helix、Zephyr；查找“和”只剩 Zephyr，“APOL”只剩 apollo，“盘”只剩 Helix；“无此词”显示“没有找到包含“无此词”的术语。”，条数“找到 0 条，共 3 条（最多 500 条）”；清空后恢复全部。
- 证据：`evidence/r3/AC14-LF-005-list-sorted.png`、`evidence/r3/AC14-search-he.png`、`evidence/r3/AC14-search-none.png`、`evidence/r3/ui1.log`。

### AC17 甲修改时乙删除 —— 达标

- 实测：两个独立浏览器上下文 A、B。A 正在修改 GLV-Orion，B 删除它；A 点保存 → 横幅“这条术语已被别人删除，你的修改没有保存。术语表已刷新为最新内容。”，列表刷新为最新（Apollo、Zephyr），接口中也没有 GLV-Orion（修改没有存成新条目）。补充：A 删除已被 B 删掉的条目，提示““GLV-Gone”已被别人删除。术语表已刷新为最新内容。”；A、B 先后修改同一条，接口结果为后保存的“乙的译法”（假设 5）。
- 证据：`evidence/r3/AC17-deleted-by-other.png`、`evidence/r3/AC17-api-after.json`、`evidence/r3/AC17-delete-already-deleted.png`、`evidence/r3/ui2.log`。

### AC18 未保存时关闭先询问 —— 达标

- 实测：新增中填了内容点“×” → “放弃未保存的修改？”；“继续编辑”后面板仍开、两项内容仍在；按 Esc 再次询问，“放弃并关闭”后面板关闭，接口中没有 GLV-discard。修改已有条目（Apollo 译法改为“不应保存”）后关闭并放弃，接口中仍为“日神号”。未编辑时关闭不询问、直接关闭。
- 证据：`evidence/r3/AC18-LF-010-discard-confirm.png`、`evidence/r3/AC18-continue-editing.png`、`evidence/r3/AC18-discarded-closed.png`、`evidence/r3/AC18-after-discard-api.json`、`evidence/r3/ui1.log`。

### AC19 重复、超长、500 条上限 —— 达标

- 预期：`"  APOLLO "` 与已有 `apollo` 重复 → 不能保存并提示已存在；改成另一条的原文（zephyr）同样；修改自己只改大小写可以保存；100 个字符可保存，101 个不能；500 条时不能新增并说明，修改与删除不受影响；接口直接提交同样被拒（假设 1、3）。
- 实测：页面提示“该原文已存在：“apollo → 日神号”（英文字母不区分大小写），同一原文只能有一条”；Helix2 改为 zephyr 提示“该原文已存在：“Zephyr → 和风”…”；apollo 改为“ Apollo ”保存成功（存为 Apollo）；101 字时两框下“原文最多 100 个字符，现在是 101 个”“中文译法最多 100 个字符，现在是 101 个”，计数“101 / 100”；100 字（A×100、长×100）保存成功。接口：重复 409 `duplicate_source`，101 字 400 `invalid_term`（length 101），首尾空白去掉、中间两个空格保留（“GLV Trim  Mid”）。补到 500 条后“新增术语”不可用，条数文字“共 500 条（最多 500 条）。已达上限，不能再新增；请先删除不再使用的术语。”，接口第 501 条 409 `glossary_full`；500 条时修改一条成功，删除一条后 499 条、“新增术语”恢复可用。
- 证据：`evidence/r3/AC19-duplicate.png`、`evidence/r3/AC19-101chars.png`、`evidence/r3/AC19-after-ui-api.json`、`evidence/r3/AC19-AC2-api-rules.json`、`evidence/r3/AC19-500-full.png`、`evidence/r3/AC19-499-after-delete.png`、`evidence/r3/AC19-500-api.json`、`evidence/r3/ui1.log`、`evidence/r3/ui2.log`。

### AC12 不需要登录或口令，任何人都能查看与编辑 —— 达标

- 预期：任意新浏览器（无 cookie、无本地数据）直接打开即可查看、新增、修改、删除。
- 实测：全新 Firefox 159 上下文（cookie 为空）打开页面即看到 Chromium 中保存的术语表，并完成修改（GLV-Nimbus 译法改为“云雀二号”）、新增（GLV-FromFirefox）、删除（GLV-Kestrel）；Chromium 页面点“刷新”后看到这些修改。全程没有登录或口令界面；接口请求不带任何身份信息即成功（`ui2.log`）。
- 证据：`evidence/r3/AC6-AC12-firefox-sees-same.png`、`evidence/r3/AC12-firefox-edited.png`、`evidence/r3/AC6-chromium-A-after-refresh.png`、`evidence/r3/ui3.log`。

### AC6 换电脑/浏览器/清除数据/服务重启后一致 —— 无法验证（测试缺口）

- 已验部分（全部符合）：Chromium 中新增、修改、删除后，全新 Firefox（另一种浏览器、独立配置）看到的术语表与之逐条相同；Firefox 再修改后，全新 Chromium 上下文（等同另一台电脑 / 清除浏览器数据）与清空 localStorage、sessionStorage、cookie 后重新加载的原页面都看到最新内容；接口 `GET /api/glossary` 一致。
- 无法验证部分：“服务重启后打开”——测试环境没有对外公开的重启入口，本会话不能重启服务，也无法从公开入口得知服务是否重启过（上一轮结束时术语表已清空，不能用来比对）。按 `plan.md` §7.4，这一部分由集成测试（新实例读取同一存储文档）证明，需交人确认。
- 证据：`evidence/r3/AC6-chromium-A-after-edits.png`、`evidence/r3/AC6-AC12-firefox-sees-same.png`、`evidence/r3/AC6-chromium-A-after-refresh.png`、`evidence/r3/AC6-fresh-context.png`、`evidence/r3/AC6-cleared-data-reload.png`、`evidence/r3/AC6-api.json`、`evidence/r3/ui3.log`。

### 真实语音的做法（AC4、AC5、AC7、AC8、AC9、AC11、AC15、AC16、LF-011）

- 用 speech 依赖 test 实例的 TTS 合成三段循环播放的测试语音：`en.wav`（英语 6 句约 37 秒：含 Apollo 的 3 句（其中一句两次出现）、Kubernetes、Helix、Helixa 各 1 句）、`jke.wav`（日、韩、英、日、英 5 句约 35 秒）。Chromium 假麦克风播放，页面上点“开始”。
- 观察点（`plan.md` §6.4）：主页面 `#captions > li[data-status=final]` 文字；页面发出的 `/api/translations` 请求（识别文字与开始翻译的时刻）；页面与语音服务 WebSocket 上的 `speech.context` 帧（识别提示词）；字幕小窗 `#pip-captions`；导出文件。
- 译法选模型不会自然译出的词（Apollo → 日神号 / 日神计划，Helix → 盘龙），以区分“按术语表翻”与“模型自己译对”。基线（术语表为空）时 Apollo 被译为“阿波罗”、Helix 保留“Helix”（`speech-run1.log` P0 finals；`translate-api.log` baseline-empty）。

### AC4 含 X 的定稿字幕为 Y；同场多次都为 Y —— 达标

- 预期：术语表“Apollo → 日神号”时，任一候选识别语言下说出含 Apollo 的外语句子，定稿字幕对应位置为“日神号”，同场多次每次都是（AC4、FR-020、FR-025）；紧接日文假名/汉字或韩文（“Apolloの”“はApolloを”“Apollo는”）时同样生效；“Helixa”“Apollo2”这类拉丁词的一部分不生效（FR-021-2）；小写 apollo 同样生效（假设 2）。
- 英语真实语音（`speech-run1`，术语表 Apollo/Helix/Kubernetes）：保存修改前的 8 句中，Apollo 句定稿为“大家早上好。今天我们要讨论日神号项目。”“日神号团队完成了第一次测试，日神号现在已经准备好进入下一阶段。”（一句两处都是）“请在星期五之前把日神号报告发给我。”，第二轮循环同样为“日神号”。
- 日/韩/英真实语音（`r2-speech-ja-ko-en`，页面上新增“Apollo → 日神号”后点“开始”，12 句定稿）：日语识别文字“Apolloのチームは、来週、新しいバージョンをリリースします。”2 次，定稿“日神号团队将在下周发布新版本。”“日神号团队将于下周发布新版本。”；英语 Apollo 句 4 次都为“日神号…”。识别文字中没有 Apollo 的句子（日语被识别成“アポロ”/“ポロ”，韩语被识别成“아폴론”）字幕为“阿波罗/阿波隆/Poro”，原文不含术语原文，属于识别准确率（意图非目标，不承诺），不据此判定。1440 与 390 宽截图里的字幕与采集到的定稿逐条相同，页面无报错。
- 公开翻译接口（`r2-translate-api`，术语表“Apollo → 日神号”“Helix → 盘龙”，17 句，17/17 符合预期）：应命中的（日文紧接、汉字紧接、小写、一句两次、韩文助词紧接、有空格的日/韩句、英语、西班牙语、`Helixの…`）全部为日神号/盘龙；不应命中的 `Helixaのプロトタイプ…`→“我测试了Helixa的原型。”、英语 Helixa 句、`Apollo2のチーム…`→“Apollo2团队…”均未套用。`translate-api.log`：小写“we will ship apollo next week.”→“我们下周会发货日神号。”。
- 证据：`evidence/r3/speech-run1-data.json`、`evidence/r3/speech-run1.log`、`evidence/r3/AC4-main-before-modify.png`、`evidence/r3/r2-AC4-term-saved-1440.png`、`evidence/r3/r2-AC4-captions-1440.png`、`evidence/r3/r2-AC4-captions-390.png`、`evidence/r3/r2-speech-ja-ko-en-data.json`、`evidence/r3/r2-speech-ja-ko-en.log`、`evidence/r3/r2-translate-api.json`、`evidence/r3/r2-translate-api.log`、`evidence/r3/translate-api.json`。

### AC5 正在听时改译法：之后的新句为 Z，之前的仍为 Y —— 达标

- 预期：正在听时在术语表把 Apollo 由“日神号”改为“日神计划”并保存，不停止：保存后才开始翻译的 Apollo 句定稿为“日神计划”；保存前已显示的仍为“日神号”；保存时已开始翻译的那一句按开始时的术语表（规格 A-6）。
- 实测：保存时状态保持“正在听”，提示“已保存“Apollo → 日神计划”。之后新出现的字幕按此译法翻译，已显示的字幕不变。／识别提示词从下次点击“开始”起按最新术语表设置。”。按翻译请求时刻对照：保存前 1.7 秒开始翻译的第 8 句为“日神号团队…日神号…”（A-6）；保存后 +19.7 s、+28.4 s、+35.4 s 开始的第 12～14 句为“请在周五之前把日神计划报告发给我。”“大家早上好。今天我们要讨论日神计划项目。”“日神计划团队完成了第一次测试，日神计划…”；保存前已显示的第 1～8 句到最后逐字未变（程序比对 `beforeSave` 与 `finalList`，改写数 0），主页面、字幕小窗、导出文件三处一致。
- 证据：`evidence/r3/AC5-LF-002-modify-while-running.png`、`evidence/r3/AC4-main-before-modify.png`、`evidence/r3/AC5-main-after-modify.png`、`evidence/r3/speech-run1-data.json`、`evidence/r3/speech-run1.log`、`evidence/r3/translate-api.json`。

### AC7 甲保存后乙（正在听）的新字幕按新译法，乙无需刷新 —— 达标

- 实测：乙为 Chromium 页面正在听（全程未刷新，主框架导航次数 1，状态一直“正在听”）；甲为另一种浏览器 Firefox，在术语表把 Apollo 由“日神号”改为“日神计划”。乙在甲保存前 0.9 秒开始翻译的第 7 句为“日神号”（A-6）；保存后 +6.1 s、+27.6 s、+36.2 s 开始的第 8、12、13 句为“日神计划团队完成了第一次测试，日神计划…”“请在星期五之前把日神计划报告发给我。”“大家早上好。今天我们要讨论日神计划项目。”；之前的第 1～7 句仍为“日神号”（时间线中每句只出现一次定稿文字，没有被改写）。
- 证据：`evidence/r3/AC7-A-firefox-modified.png`、`evidence/r3/AC7-B-after-A-modify.png`、`evidence/r3/AC7-AC8-B-after-A-delete.png`、`evidence/r3/speech-run2-data.json`、`evidence/r3/speech-run2.log`。

### AC8 删除后新句不再强制该译法 —— 达标

- 实测：接上条，甲在 Firefox 删除 Apollo；乙在删除前 7.0 秒开始的第 13 句为“日神计划”，删除后开始翻译的第 14、18、19、20 句为“阿波罗团队已经完成了第一轮测试，阿波罗…”“请在星期五之前把阿波罗报告发给我。”“大家早上好。今天我们要讨论阿波罗项目。”…（与空表基线同为正常译法），不再出现“日神号/日神计划”；删除前已显示的不变。公开翻译接口复核：删除后同一句译为“阿波罗团队…”。
- 证据：`evidence/r3/AC8-A-firefox-deleted.png`、`evidence/r3/AC7-AC8-B-after-A-delete.png`、`evidence/r3/speech-run2-data.json`、`evidence/r3/translate-api.json`、`evidence/r3/translate-api.log`。

### AC9 字幕小窗与导出文件与主页面同一句文字相同 —— 达标

- 实测：正在听时点“弹出字幕小窗”，小窗中 16 条定稿与主页面同 id 的 16 条逐字相同（含“日神号”“日神计划”“盘龙”）；停止后点“导出字幕”下载 `字幕-20261202-112333.txt`，16 行字幕文字与主页面定稿逐条相同（程序比对为 True），格式为“导出日期：…”＋空行＋“HH:MM:SS 文字”。
- 证据：`evidence/r3/AC9-pip-window.png`、`evidence/r3/AC9-main-stopped.png`、`evidence/r3/AC9-export-字幕-20261202-112333.txt`、`evidence/r3/speech-run1-data.json`（`pipTexts`、`finalList`、`exportText`）。

### AC11 开始时识别提示词含当时全部原文；空表不带 —— 达标

- 实测：术语表为空时点“开始”，`speech.context` 帧中没有短语列表（`hasDgi: false`），字幕照常出现；术语表为 Apollo、Helix、Kubernetes 时点“开始”，短语列表为 `["Apollo","Helix","Kubernetes"]`；正在听时新增 Zephyr，下一次“开始”的短语列表为 `["Apollo","Helix","Kubernetes","Zephyr"]`（假设 8）；页面上新增 Apollo 后开始，短语列表为 `["Apollo"]`。页面上没有显示识别原文。
- 证据：`evidence/r3/speech-run1-data.json`（`p0ctx`、`ctx1`、`ctx2`）、`evidence/r3/speech-run1.log`、`evidence/r3/AC11-P0-empty-glossary-running.png`、`evidence/r3/r2-speech-ja-ko-en-data.json`（`speechContext`）。

### AC15 Helix 不匹配 Helixa —— 达标

- 预期：术语“Helix → 螺旋”（本轮用“盘龙”以区别模型的自然译法，规则相同）时，“Helixa”不被套用，独立“Helix”按术语表翻。
- 实测：真实语音“The Helix dashboard is ready for review.”定稿为“盘龙仪表盘已准备好进行审查。”“盘龙控制面板已经准备好供审阅。”“盘龙仪表板已准备好供审核。”；“We also tested the Helixa prototype from our partner.”定稿为“我们也测试了合作伙伴提供的 Helixa 原型。”等，没有“盘龙”。接口复核（英语、日语 `Helixaのプロトタイプ…`）结果相同。
- 证据：`evidence/r3/speech-run1-data.json`、`evidence/r3/AC5-main-after-modify.png`、`evidence/r3/translate-api.json`、`evidence/r3/r2-translate-api.json`。

### AC16 英文译法（Kubernetes → Kubernetes）—— 达标

- 实测：在页面上新增“Kubernetes → Kubernetes”保存成功（提示“已保存“Kubernetes → Kubernetes”…”，列表与接口中都有该条）；含 Kubernetes 的定稿在对应位置保留“Kubernetes”（真实语音与接口：“我们昨天把所有东西都部署在Kubernetes上了。”）。真实语音字幕中的“Kubernetes Kubernetes”来自识别文字本身（页面发出的翻译请求原文即为“…on Kubernetes Kubernetes yesterday.”），不是翻译造成的，见“观察”第 1 条。
- 证据：`evidence/r3/AC16-saved-kubernetes.png`、`evidence/r3/AC16-api.json`、`evidence/r3/ac16.log`、`evidence/r3/speech-run1-data.json`、`evidence/r3/translate-api.json`。

### AC10 服务日志不出现术语 —— 无法验证（测试缺口）

- 测试环境的服务日志不经任何公开入口提供，核验身份也没有读取日志的途径；按 `plan.md` §7.4，由开发者测试证明（实现报告：读日志的端到端断言 IQA-009 / IQA-104 等与 GL-12 只在本地模式运行），需交人确认。本轮在测试环境中写入、修改、删除并经翻译使用过的术语见 `evidence/r3/ui1.log`、`evidence/r3/speech-run1.log`（Apollo、日神号、日神计划、Helix、盘龙、Zephyr、和风、Kubernetes、`GLV-` 前缀），可供有日志权限的人在测试环境日志中检索复核。
- 证据：`evidence/r3/ui1.log`、`evidence/r3/speech-run1.log`。

### 观感检查点（对照已批准原型 `prototype/index.html`、`proto.js`，桌面 1440 与手机 390 各看）

与原型的已知差异都有出处，不判不达标：宽屏时面板以侧栏覆盖字幕区右部（`plan.md` TD-1013，实现报告“实现中自定的事项”）；顶栏按钮不带原型的“新”标记（计划 §4 步骤 6）；“已定 Rn”标记、原型控制框、字幕下划线不出现（规格“观感检查点”前言）。原型渲染截图：`evidence/r3/proto-panel-1440.png`（面板位置、宽度、头部、工具区、表格列与实现截图一致）。

| 编号 | 考什么 | 结论 | 看到的现象 | 证据 |
| --- | --- | --- | --- | --- |
| LF-001 | 顶栏有“术语表”按钮，与“字幕显示”“弹出字幕小窗”“使用引导”同一顶栏 | 达标 | 1440 宽顶栏 1 行，顺序“…字幕显示 ▾、弹出字幕小窗、术语表、使用引导”（与原型同序）；480 宽 2 行；390 宽按钮在视口内（x=122,y=92）可点，无横向滚动 | `evidence/r3/LF-001-topbar-1440.png`、`evidence/r3/LF-001-topbar-480.png`、`evidence/r3/mobile390-main.png`、`evidence/r3/ui4.log`、`evidence/r3/proto-panel-1440.png` |
| LF-002 | 面板从右侧打开，字幕区仍可见 | 达标 | 1440 宽面板位于 x=920～1440（宽 520，与原型同），左侧约 900 px 字幕区可见；正在听时打开，字幕继续出现、状态保持“正在听”；390 宽面板占满宽度在顶栏之下 | `evidence/r3/LF-002-LF-003-LF-004-LF-005-panel-1440.png`、`evidence/r3/AC5-LF-002-modify-while-running.png`、`evidence/r3/mobile390-list.png` |
| LF-003 | 顶部依次标题“术语表”、“刷新”、关闭，及说明原文 | 达标 | 说明文字与规格逐字相同；“刷新”的提示为“重新读取，查看别人刚做的修改” | `evidence/r3/LF-002-LF-003-LF-004-LF-005-panel-1440.png`、`evidence/r3/ui1.log`、`evidence/r3/ui4.log` |
| LF-004 | 查找框（提示“按原文或译法查找”）、“＋ 新增术语”、条数“共 N 条（最多 500 条）” | 达标 | 三者齐全，排列同原型；空表时查找框隐藏（原型 `proto.js` 同样） | `evidence/r3/LF-002-LF-003-LF-004-LF-005-panel-1440.png`、`evidence/r3/AC1-empty-1440.png` |
| LF-005 | 表格列“原文”“中文译法”“操作”，“原文 ↑”，行内“修改”“删除” | 达标 | 列头“原文 ↑”（`aria-sort=ascending`）、“中文译法”、“操作”（仅读屏，原型同样）；每行“修改”“删除” | `evidence/r3/AC14-LF-005-list-sorted.png`、`evidence/r3/ui4.log` |
| LF-006 | 列表内直接编辑，两框各有“x / 100”，原因在框下方，旁边“保存”“取消” | 达标 | 新增行在表头下、修改行替换原行；计数“0 / 100”“101 / 100”；错误文字在对应框下；390 宽同样完整 | `evidence/r3/LF-006-edit-row-new.png`、`evidence/r3/LF-006-edit-row-modify.png`、`evidence/r3/AC19-101chars.png`、`evidence/r3/mobile390-LF-006-edit-error.png` |
| LF-007 | 空表：“术语表还没有术语”、用途说明、“＋ 新增第一条术语”，无示例 | 达标 | 文字与原型相同，无任何示例条目 | `evidence/r3/AC1-empty-1440.png`、`evidence/r3/mobile390-LF-007-empty.png` |
| LF-008 | 读取失败：“术语表读取失败”、说明、“重试” | 达标 | 浏览器端让 `/api/glossary` 失败后显示“术语表读取失败”“网络或服务暂时不可用。字幕照常翻译，不受影响。”“重试”；重试仍失败提示“术语表仍然读取失败，请稍后重试。”；恢复后重试显示列表 | `evidence/r3/LF-008-load-failed.png`、`evidence/r3/LF-008-retry-ok.png`、`evidence/r3/ui3.log` |
| LF-009 | 删除确认框标题、说明、“取消”“删除” | 达标 | “删除这条术语？”“Helix2 → 螺旋”“删除后，之后的新字幕不再按这个译法翻译；已经显示的字幕不变。删除后不能撤销。”；390 宽完整可点 | `evidence/r3/AC13-LF-009-delete-confirm.png`、`evidence/r3/mobile390-LF-009-delete-dialog.png` |
| LF-010 | 放弃确认框标题、说明、“继续编辑”“放弃并关闭” | 达标 | “放弃未保存的修改？”“你正在新增或修改的术语还没有保存。关闭后，填写的内容不会保留。” | `evidence/r3/AC18-LF-010-discard-confirm.png`、`evidence/r3/mobile390-LF-010-discard-dialog.png` |
| LF-011 | 按术语翻的词无下划线或任何标记，主页面与小窗样式与现在相同 | 达标 | 主页面定稿 `li` 内无子元素、`text-decoration: none`、颜色 `rgb(255,255,255)`，与空表时的定稿相同；小窗定稿 `text-decoration: none`、无内嵌标记 | `evidence/r3/AC5-main-after-modify.png`、`evidence/r3/AC9-pip-window.png`、`evidence/r3/speech-run1-data.json`（`mainDeco`、`pipTexts`） |

手机竖屏 390 宽：主页面、面板（空表、列表、编辑、两个确认框）都无横向滚动（`scrollWidth = clientWidth = 390`），按钮在视口内可点（`evidence/r3/ui4.log`）；正在听时的字幕在 390 宽可读（`evidence/r3/r2-AC4-captions-390.png`）。

## 未申报的自定事项

无。本轮看到的行为都能在意图、规格、`plan.md`（如 §6.3 文案“已刷新，术语表已是最新内容。”、限流、`Origin` 校验）或实现报告“实现中自定的事项”中找到；自第 2 轮以来实现报告只改了端到端用例，没有新的产品行为，本轮也没有看到。

## 观察（不作判定）

1. 术语表含“Kubernetes”（识别提示词因此含 Kubernetes）时，真实语音“We deployed all of our services on Kubernetes yesterday.”3 次都被识别成“…on Kubernetes Kubernetes yesterday.”，字幕随之为“Kubernetes Kubernetes”；空表时、以及提示词只有 Apollo、Helix 时（`speech-run2`），同一段语音识别为单个“Kubernetes”（`evidence/r3/speech-run1-data.json`、`evidence/r3/speech-run2-data.json`）。与第 1 轮现象相同。识别准确率不作为验收条件（AC11），仅供产品负责人知悉。
2. 宽屏时术语表面板覆盖在字幕区右部（已批准的 TD-1013），正在听时较长的字幕行右端被面板遮住，关闭面板后完整可见（`evidence/r3/AC5-LF-002-modify-while-running.png`）。
3. 未覆盖“系统声音”输入方式下的术语生效（假设 6 的一部分，无对应独立 AC）；本轮全部用麦克风输入验证。中文句“我们明天讨论 Apollo 项目。”经翻译接口为“我们明天讨论阿波罗项目。”，与假设 6“术语表不改变中文发言的字幕”一致（`evidence/r3/translate-api.log`）。
4. 术语内容按普通文字显示：保存“GLV-<b>x</b> → <img src=x onerror=alert(1)>”后列表原样显示文字，面板内无 `img` 元素（`evidence/r3/ui3.log`）。
5. 保存失败时提示“保存失败：网络或服务暂时不可用。填写的内容已保留，请再点“保存”重试。”，内容保留，再点保存成功（`evidence/r3/obs-save-failed.png`、`evidence/r3/ui3.log`）。

## 冒烟的挑选与确认

- 挑选（来自本次端到端用例 `functionalTests`，`plan.md` §7.3）：GL-02“增改删主路径”（不依赖语音、单独运行短）与 GL-08“公开翻译接口按术语表翻译”（单独运行短，覆盖按术语表翻的主规则）。命令采用 `functionalTests` 的命令加 Playwright `-g` 过滤（假设 `npm run test:functional` 把参数透传给 Playwright——实现报告中远程模式即以 `npm run test:functional -- … -g …` 运行；本会话未运行该命令）。
- 冒烟用例更新：实现报告各节“冒烟用例更新（本次）”都为“无”。实现报告改动的 IQA-011 等是 `tests/e2e` 中的既有端到端用例，不在冒烟集清单（SMK-001～SMK-004）中，无需确认；没有要去掉的用例。

## 汇总

| 结论 | 条目 |
| --- | --- |
| 达标 | AC1、AC2、AC3、AC4、AC5、AC7、AC8、AC9、AC11、AC12、AC13、AC14、AC15、AC16、AC17、AC18、AC19、LF-001～LF-011 |
| 不达标 | 无 |
| 无法验证（测试缺口） | AC6（只有“服务重启后”这一部分；其余部分符合）、AC10（服务日志不经公开入口提供） |

测试数据已清理：结束时 `GET /api/glossary` 为 `terms: []`。证据中没有任何密钥（已对注入的密钥值做全文检索，无命中）。

## 进度

- 第 3 轮（全量）：全部条目已判完（AC1～AC19、LF-001～LF-011）。
- 剩余：无。
- 下一步：提交结果信封。
