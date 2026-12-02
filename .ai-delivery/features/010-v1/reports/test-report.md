# 独立测试报告：团队术语表（Feature 010-v1）

> 步骤 verify · **第 2 轮（重验）**：`recheck.round = 2`、`basis = failed`、`items = [AC4]`，本轮只重验 AC4；其余条目沿用第 1 轮结论（下文保留第 1 轮记录，标注“第 1 轮”），由平台沿用。
> 第 2 轮被测环境：`AIDH_SERVICE_WEB_URL`（服务 web，镜像 sha256:dd83fddd…，候选提交 b6dc1a91），2026-12-02 08:50～08:53 UTC。
> 第 1 轮被测环境：镜像 sha256:cd3ff2bb…，候选提交 0066f0e6。

## 第 2 轮重验范围与理由

- 范围：只有 AC4（上一轮不达标，产品缺陷：拉丁字母原文紧接日文/韩文字符时不按术语表翻）。
- 依据：实现报告“核验反馈修复：拉丁原文紧接日文 / 韩文”——只改了术语命中时的词边界判断（汉字、假名、韩文视为拉丁原文的词边界；拉丁字母与数字相邻仍不命中）。因此 AC4 重验同时覆盖边界两侧：应命中的（日/韩紧接、英语多次、小写）与不应命中的（Helixa、Apollo2 这类拉丁词的一部分，FR-021-2），以确认修复没有放宽整词规则。
- 本轮测试数据：开测时 `GET /api/glossary` 为 `terms: []`；测完已删除本轮创建的术语，结束时仍为 `terms: []`（见两份 log 末行 `cleaned`）。
> 依据：`intent.md`（AC1～AC12、假设 1～8）、`spec.md`（AC13～AC19、FR、LF-001～LF-011、A-1～A-8）、已批准原型第 2 轮、`plan.md` §2 接口契约与 §6 可测性约定、`reports/implementation.md`“实现中自定的事项”。
> 做法：Playwright（playwright-core 1.65.1）驱动 Chromium（另用 Firefox 作“另一种浏览器”），临时脚本放在仓库外 `/tmp/vt`；测试语音用 speech 依赖的 test 实例 TTS 合成（与项目冒烟集同一做法），经 Chromium 假麦克风播放；接口取证带 `Origin: <被测地址>`。密钥只作请求头使用，不写入任何证据。

## 要判定的条目

| 编号 | 考什么 | 风险 |
| --- | --- | --- |
| AC1 | 能进入术语表、看到全部术语；空表无示例 | 中 |
| AC2 | 新增后出现；原文/译法为空或空白不能保存并提示 | 高（数据规则） |
| AC3 | 修改后显示新内容；删除后不再出现 | 高（核心流程） |
| AC4 | 含 X 的定稿字幕为 Y；同场多次都为 Y | 高（核心结果） |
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
| AC15 | Helix 不匹配 Helixa；独立 Helix 按“螺旋” | 高 |
| AC16 | 英文译法（Kubernetes → Kubernetes）可保存且字幕保留 | 中 |
| AC17 | 甲修改时乙删除：甲保存不生效、提示、列表刷新 | 高 |
| AC18 | 未保存时关闭先询问；继续编辑/放弃 | 中 |
| AC19 | 重复（大小写/空白）、超 100 字、500 条上限不能保存 | 高 |
| LF-001～LF-011 | 观感检查点（对照原型第 2 轮） | 中 |

## 测试数据与可复现步骤

- 开测时测试环境术语表为空（`evidence/AC1-empty-api.json`：`{"terms":[]}`）。全部测试数据都由本次测试经公开接口或页面创建，测完删除（以 `GLV-` 前缀或 Apollo / Helix / Zephyr / Kubernetes 等测试词标识）。
- 每个脚本的完整操作记录（时间、步骤、页面文字、接口结果）在 `evidence/*.log`：`ui1.log`（增改删、校验、排序、查找、两个确认框）、`ui2.log`（接口规则、500 条上限、并发）、`ui3.log`（跨浏览器、刷新、读取/保存失败）、`ui4.log`（390 手机宽、顶栏布局）、`speech*.log`（真实语音）。驱动脚本副本在 `evidence/scripts/`（不含任何密钥，密钥只从环境变量读取）。
- 桌面 1440×900 与手机竖屏 390×844 都截图查看；Chromium 1255 为主，Firefox 159 作“另一种浏览器”。

## 逐条结论

### AC1 进入术语表、看到全部术语；空表无示例 —— 达标

- 预期：顶栏“术语表”打开面板，列出全部条目（原文、中文译法）；空表显示为空，无任何示例/预置术语（FR-001～FR-004）。
- 实测：空表时面板显示“术语表还没有术语”、用途说明与“＋ 新增第一条术语”，表格行数 0，`GET /api/glossary` 为 `terms: []`；新增 3 条后列表显示 3 行，每行原文与中文译法，条数“共 3 条（最多 500 条）”。500 条时列表可滚动显示全部（`共 500 条`）。
- 证据：`evidence/AC1-empty-1440.png`、`evidence/AC1-empty-api.json`、`evidence/mobile390-LF-007-empty.png`、`evidence/AC14-LF-005-list-sorted.png`、`evidence/ui1.log`。

### AC2 新增保存后出现；空或只有空白不能保存并提示 —— 达标

- 预期：两项都空 → 两个输入框下各自提示；只有空格（含全角空格）同样；只空译法时只提示译法；内容保留，术语表不变；合法内容保存后出现在列表并写入服务端（FR-007、FR-010-1、FR-052）。
- 实测：两项空 → “请填写原文（不能为空或只有空格）”“请填写中文译法（不能为空或只有空格）”，`aria-invalid=true`；`"   "` 与 `"　 　"` 同样提示且输入框内容保留；只空译法时只出现译法提示；此时接口 `terms` 仍为空。填“Zephyr → 和风”保存后提示“已保存“Zephyr → 和风”。之后新出现的字幕按此译法翻译，已显示的字幕不变。”，列表出现该条，接口返回同一条。绕过页面直接调接口：空原文、全角空白均 400 `invalid_term`（problems 分别列出），术语表不变。
- 证据：`evidence/AC2-empty-both.png`、`evidence/AC2-whitespace.png`、`evidence/AC2-target-empty.png`、`evidence/AC2-after-invalid-api.json`、`evidence/AC2-saved-zephyr.png`、`evidence/AC2-after-save-api.json`、`evidence/AC19-AC2-api-rules.json`、`evidence/ui1.log`。

### AC3 修改后显示新内容；删除后不再出现 —— 达标

- 预期：同时改原文与译法保存后列表与服务端都是新内容；删除确认后列表与服务端都没有该条。
- 实测：“Helix → 盘龙”改为“Helix2 → 螺旋”，列表显示新内容、接口一致；删除“Helix2”确认后列表不再有，提示“已删除“Helix2”。之后的新字幕不再按此译法翻译，已显示的字幕不变。”，接口中也没有。另一浏览器（Firefox）修改、删除同样生效（见 AC12）。
- 证据：`evidence/AC3-modified.png`、`evidence/AC3-after-modify-api.json`、`evidence/AC3-AC13-deleted.png`、`evidence/AC3-after-delete-api.json`、`evidence/ui1.log`。

### AC12 不需要登录或口令，任何人都能查看与编辑 —— 达标

- 预期：任意新浏览器（无 cookie、无本地数据）直接打开即可查看、新增、修改、删除。
- 实测：全新 Firefox 上下文（cookie 为空）打开页面即看到 Chromium 中保存的术语表，并完成修改（GLV-Nimbus 译法改为“云雀二号”）、新增（GLV-FromFirefox）、删除（GLV-Kestrel）；Chromium 页面点“刷新”后看到这些修改。全程没有登录或口令界面；接口请求不带任何身份信息即成功（`ui2.log` 中的直接调用）。
- 证据：`evidence/AC6-AC12-firefox-sees-same.png`、`evidence/AC12-firefox-edited.png`、`evidence/AC6-chromium-A-after-refresh.png`、`evidence/ui3.log`。

### AC13 删除先确认；取消仍在；确认后消失 —— 达标

- 实测：点“删除”弹出“删除这条术语？”，内容“Helix2 → 螺旋”与说明；点“取消”后列表与接口中该条仍在；再次“删除”并确认后消失。
- 证据：`evidence/AC13-LF-009-delete-confirm.png`、`evidence/AC13-after-cancel-api.json`、`evidence/AC3-AC13-deleted.png`、`evidence/ui1.log`。

### AC14 按原文字母序（不区分大小写）；查找与无结果提示 —— 达标

- 预期：保存顺序 Zephyr、apollo、Helix，显示顺序应为 apollo、Helix、Zephyr；查找按原文或译法、不区分大小写；无匹配显示提示。
- 实测：显示 apollo、Helix、Zephyr；查找“和”只显示 Zephyr，“APOL”只显示 apollo，“盘”只显示 Helix，“无此词”显示“没有找到包含“无此词”的术语。”，条数为“找到 0 条，共 3 条（最多 500 条）”；清空查找后恢复全部。
- 证据：`evidence/AC14-LF-005-list-sorted.png`、`evidence/AC14-search-he.png`、`evidence/AC14-search-none.png`、`evidence/ui1.log`。

### AC17 甲修改时乙删除 —— 达标

- 实测：两个独立浏览器上下文 A、B。A 正在修改 GLV-Orion，B 删除它；A 点保存 → 面板横幅“这条术语已被别人删除，你的修改没有保存。术语表已刷新为最新内容。”，列表已不含该条，接口中也没有（修改没有被保存成新条目）。补充：A 删除已被 B 删掉的条目提示““GLV-Gone”已被别人删除。术语表已刷新为最新内容。”；A、B 先后修改同一条，接口结果为后保存的“乙的译法”（假设 5“以最后保存的为准”）。
- 证据：`evidence/AC17-deleted-by-other.png`、`evidence/AC17-api-after.json`、`evidence/AC17-delete-already-deleted.png`、`evidence/ui2.log`。

### AC18 未保存时关闭先询问 —— 达标

- 实测：新增中填了内容点“×” → “放弃未保存的修改？”；“继续编辑”后面板仍开、两项内容仍在；按 Esc 再次出现询问，“放弃并关闭”后面板关闭，接口中没有 GLV-discard。修改已有条目（Apollo 译法改为“不应保存”）后关闭并放弃，接口中仍为“日神号”。未编辑时关闭不询问、直接关闭。
- 证据：`evidence/AC18-LF-010-discard-confirm.png`、`evidence/AC18-continue-editing.png`、`evidence/AC18-discarded-closed.png`、`evidence/AC18-after-discard-api.json`、`evidence/ui1.log`。

### AC19 重复、超长、500 条上限 —— 达标

- 预期：`"  APOLLO "` 与已有 `apollo` 重复 → 不能保存并提示已存在；改成另一条的原文（zephyr）同样；修改自己只改大小写可以保存；100 个字符可保存，101 个提示“现在是 101 个”；500 条时不能新增并说明，修改与删除不受影响；接口直接提交同样被拒。
- 实测：页面提示“该原文已存在：“apollo → 日神号”（英文字母不区分大小写），同一原文只能有一条”；修改 Helix2 为 zephyr 提示“该原文已存在：“Zephyr → 和风”…”；apollo 改为“ Apollo ”保存成功（存为 Apollo）；101 字时两框下“原文最多 100 个字符，现在是 101 个”“中文译法最多 100 个字符，现在是 101 个”，计数“101 / 100”；100 字（A×100、长×100）保存成功。接口：重复 409 `duplicate_source`，101 字 400 `invalid_term`（带 length 101），首尾空白被去掉、中间两个空格保留（“GLV Trim  Mid”）。补到 500 条后“新增术语”不可用，条数文字“共 500 条（最多 500 条）。已达上限，不能再新增；请先删除不再使用的术语。”，接口第 501 条返回 409 `glossary_full`；500 条时修改一条成功、删除一条后变为 499 条且“新增术语”恢复可用。
- 证据：`evidence/AC19-duplicate.png`、`evidence/AC19-101chars.png`、`evidence/AC19-after-ui-api.json`、`evidence/AC19-AC2-api-rules.json`、`evidence/AC19-500-full.png`、`evidence/AC19-499-after-delete.png`、`evidence/AC19-500-api.json`、`evidence/ui1.log`、`evidence/ui2.log`。

### 真实语音的做法（AC4、AC5、AC7、AC8、AC9、AC11、AC15、AC16、LF-011）

- 用 speech 依赖 test 实例的 TTS 合成两段循环播放的测试语音（`evidence/scripts/tts.mjs`）：`en.wav`（英语 6 句，约 37 秒：含 Apollo 的 3 句（其中一句两次出现）、Kubernetes、Helix、Helixa 各 1 句）；`jk.wav`（日语“Apolloのチームは来週新しいバージョンをリリースします。”、韩语“Apollo는 다음 주에 새 버전을 출시합니다.”、英语 1 句）。Chromium 假麦克风播放，页面上点“开始”。
- 观察点（`plan.md` §6.4）：主页面 `#captions > li[data-status=final]` 文字；页面发出的 `/api/translations` 请求（得到识别文字与开始翻译时刻）；页面与语音服务 WebSocket 上的 `speech.context` 帧（识别提示词）；字幕小窗 `#pip-captions`；导出文件。
- 译法选模型不会自然译出的词（Apollo → 日神号 / 日神计划），以区分“按术语表翻”与“模型自己译对”。基线（术语表为空）时 Apollo 被译为“阿波罗”（`speech-run1.log` P0）。

### AC4 含 X 的定稿字幕为 Y；同场多次都为 Y —— 第 2 轮：达标

- 预期（与第 1 轮相同）：术语表“Apollo → 日神号”时，任一候选识别语言下说出含 Apollo 的外语句子，定稿字幕对应位置为“日神号”，同场多次每次都是（AC4、FR-020、FR-025）；Apollo 紧接日文假名/汉字或韩文（如“Apolloの”“はApolloを”“Apollo는”）时 Apollo 是完整的词，应生效；“Helixa”“Apollo2”这类拉丁词的一部分不生效（FR-021-2）。
- 步骤 1（页面，用户路径）：Chromium 1440 宽打开页面 → 顶栏“术语表” → “＋ 新增第一条术语” → 原文 `Apollo`、译法 `日神号` → 保存，提示“已保存“Apollo → 日神号”…”，接口中只有这一条（`r2-AC4-term-saved-1440.png`）。关闭面板，点“开始”，假麦克风循环播放 TTS 合成的 5 句（日、韩、英、日、英，约 35 秒），听约 85 秒（两轮多）后停止。
- 实测（真实识别 + 翻译，12 句定稿）：
  - 日语：识别文字为“Apolloのチームは、来週、新しいバージョンをリリースします。”的 2 次，定稿分别为“日神号团队将于下周发布新版本。”“日神号团队将在下周发布新版本。”——上一轮这句 3 次都是“Apollo团队…”，本轮已按术语表翻。
  - 英语：“The Apollo team finished the first Test and Apollo is now ready…”2 次，定稿都为“日神号团队完成了第一次测试，日神号现在已（经）准备好进入下一（个）阶段。”（一句两处都是日神号）；“Please send the Apollo report…”2 次，都为“请在星期五之前把日神号报告发给我。”。
  - 识别文字里没有 Apollo 的句子不在判定范围：日语第 4 句被识别成片假名“アポロ”、韩语被识别成“아폴론”、一次被截成“ポロ”，字幕为“阿波罗/阿波隆/波罗”。原文不含术语原文，属于识别准确率（AC11、意图非目标不承诺），不据此判定。
  - 主页面与 390 宽截图里的字幕与采集到的定稿逐条相同；390 宽无横向滚动（`scrollWidth = clientWidth`）；页面无报错。
- 步骤 2（公开翻译接口 `POST /api/translations`，术语表“Apollo → 日神号”“Helix → 盘龙”，17 句，结果 17/17 符合预期）：
  - 应命中且都译为日神号/盘龙：`Apolloのチームは来週…`、`Apolloのチームは、来週、…`（与上轮真实识别文字相同）、`来週はApolloを…`、`新しいApollo計画です。`（紧接汉字）、`apolloの報告書…`（小写）、`Apolloのチームは、Apolloの新しい…`（一句两次 → “日神号团队…发布日神号的新版本”）、`Apollo는…`、`Apollo의 팀은…`、`다음 주에Apollo를…`、有空格的日/韩句、英语两次、西班牙语；`Helixのダッシュボード…` → “盘龙的仪表板…”。
  - 不应命中（拉丁词的一部分），都没有套用：`Helixaのプロトタイプ…` → “我测试了Helixa的原型。”、英语 Helixa 句 → “…Helixa原型。”、`Apollo2のチーム…` → “Apollo2团队…”。
- 结论：达标。上一轮看到的现象（日文/韩文紧接时不生效）没有再出现，整词规则没有被放宽。
- 证据：`evidence/r2-AC4-term-saved-1440.png`、`evidence/r2-AC4-captions-1440-mid.png`、`evidence/r2-AC4-captions-1440.png`、`evidence/r2-AC4-captions-390.png`、`evidence/r2-speech-ja-ko-en-data.json`、`evidence/r2-speech-ja-ko-en.log`、`evidence/r2-translate-api.json`、`evidence/r2-translate-api.log`；脚本 `evidence/scripts/r2-gen.mjs`、`r2-run4.mjs`、`r2-tr3.mjs`（密钥只从环境变量读取）。

#### 第 1 轮记录：不达标（产品缺陷）

- 预期：术语表“Apollo → 日神号”时，任何候选识别语言（en-US、zh-CN 以外的 ja-JP、ko-KR，见 `evidence/speech-token-config.txt`）下说出含 Apollo 的外语句子，定稿字幕对应位置为“日神号”，多次出现每次都是（AC4；FR-020；FR-025“术语表在所有候选识别语言下都生效”）。
- 实测（英语，符合）：同一场会议 Apollo 句定稿依次为“大家早上好。今天我们将讨论日神号项目。”“日神号团队完成了第一次测试，日神号现在已经准备好进入下一阶段。”“请在星期五之前把日神号报告发送给我。”…，第二轮循环同样为“日神号”；一句两次出现两处都是“日神号”；接口取证中小写“apollo”同样译为“日神号”。
- 实测（日语，不符）：真实识别出的文字为“Apolloのチームは、来週、新しいバージョンをリリースします。”（Apollo 以原文写法识别出来），3 次定稿字幕全部为“Apollo团队将于下周发布新版本。”，没有使用“日神号”；同一会话中的英语句为“日神号团队…”。经公开翻译接口复核：`Apolloのチーム…`、`来週はApolloをリリースします。`、`Apollo는 다음 주에…`（韩语助词紧接）都不按术语表翻（输出保留“Apollo”），而 `Apollo のチーム…`、`Apollo 팀은…`（原文后有空格）则译为“日神号”。即拉丁字母原文紧接日文假名/汉字或韩文时不生效；日语、韩语书写中外来名后面通常紧接助词。
- 说明：FR-021-2“按完整的词匹配”的例子是 Helix 不匹配 Helixa（同为拉丁字母的词的一部分）；“Apolloの”中 Apollo 已是完整的词，“の”是另一个词，按规格应当生效。韩语真实语音中识别结果为韩文“아폴론”（识别准确率不作为条件，不据此判定）。
- 证据：`evidence/speech-run1-data.json`、`evidence/speech-run1.log`、`evidence/AC4-main-before-modify.png`、`evidence/speech-run3-ja-ko-data.json`、`evidence/speech-run3-ja-ko.log`、`evidence/FR025-ja-ko-captions.png`、`evidence/translate-api.json`、`evidence/translate-api-cjk.json`、`evidence/speech-token-config.txt`。

### AC5 正在听时改译法：之后的新句为 Z，之前的仍为 Y —— 达标

- 预期：正在听时把 Apollo 由“日神号”改为“日神计划”并保存，不停止：保存后才开始翻译的 Apollo 句定稿为“日神计划”；保存前已显示的仍为“日神号”；保存时已开始的那一句按开始时的术语表（A-6）。
- 实测：保存时状态保持“正在听”，提示“已保存“Apollo → 日神计划”。之后新出现的字幕按此译法翻译，已显示的字幕不变。／识别提示词从下次点击“开始”起按最新术语表设置。”。按翻译请求时刻对照：保存前 1.7 秒开始翻译的第 8 句为“日神号…”（A-6）；保存后 +19.7 s、+28.3 s、+35.4 s 开始的第 12～14 句为“请在星期五之前把日神计划报告发给我。”“…讨论日神计划项目。”“日神计划团队…日神计划…”；保存前已显示的第 1、2、6、7、8 句到最后仍为“日神号”，未被改写（主页面、字幕小窗、导出文件三处一致）。
- 证据：`evidence/AC5-LF-002-modify-while-running.png`、`evidence/AC4-main-before-modify.png`、`evidence/AC5-main-after-modify.png`、`evidence/speech-run1-data.json`、`evidence/speech-run1.log`、`evidence/translate-api.json`。

### AC7 甲保存后乙（正在听）的新字幕按新译法，乙无需刷新 —— 达标

- 实测：乙为 Chromium 页面正在听（未刷新，主框架导航次数 1，全程“正在听”）；甲为另一种浏览器 Firefox，把 Apollo 由“日神号”改为“日神计划”。乙在甲保存后 +6.2 s、+27.7 s、+36.3 s 开始翻译的 Apollo 句定稿为“日神计划团队…”“请在周五之前把日神计划报告发给我。”“…讨论日神计划项目。”；之前的仍为“日神号”。
- 证据：`evidence/AC7-A-firefox-modified.png`、`evidence/AC7-B-after-A-modify.png`、`evidence/speech-run2-data.json`、`evidence/speech-run2.log`。

### AC8 删除后新句不再强制该译法 —— 达标

- 实测：接上条，甲删除 Apollo 后乙之后开始翻译的 Apollo 句为“阿波罗团队已经完成了第一次测试，阿波罗…”“请在星期五之前把阿波罗报告发给我。”“…谈谈阿波罗项目。”（与空表基线同为正常译法），不再出现“日神号/日神计划”；删除前已显示的不变。公开翻译接口复核：删除后同一句译为“阿波罗团队…”。
- 证据：`evidence/AC8-A-firefox-deleted.png`、`evidence/AC7-AC8-B-after-A-delete.png`、`evidence/speech-run2-data.json`、`evidence/translate-api.json`。

### AC9 字幕小窗与导出文件与主页面同一句文字相同 —— 达标

- 实测：正在听时打开“弹出字幕小窗”，小窗中 16 条定稿与主页面同 id 的 16 条逐字相同（含“日神号”“日神计划”“盘龙”）；停止后导出 `字幕-20261202-082829.txt`，16 行字幕文字与主页面定稿逐条相同，格式为“导出日期：…”＋空行＋“HH:MM:SS 文字”。
- 证据：`evidence/AC9-pip-window.png`、`evidence/AC9-main-stopped.png`、`evidence/AC9-export-字幕-20261202-082829.txt`、`evidence/speech-run1-data.json`（`pipTexts`、`finalList`、`exportText`）。

### AC11 开始时识别提示词含当时全部原文；空表不带 —— 达标

- 实测：术语表为空时点“开始”，`speech.context` 帧中没有短语列表（`hasDgi: false`），字幕照常出现；术语表为 Apollo、Helix、Kubernetes 时点“开始”，短语列表为 `["Apollo","Helix","Kubernetes"]`；正在听时新增 Zephyr，下一次“开始”的短语列表为 `["Apollo","Helix","Kubernetes","Zephyr"]`（FR-031）。页面上没有显示识别原文（FR-032）。
- 证据：`evidence/speech-run1-data.json`（`p0ctx`、`ctx1`、`ctx2`）、`evidence/speech-run1.log`、`evidence/AC11-P0-empty-glossary-running.png`。

### AC15 Helix 不匹配 Helixa —— 达标

- 实测：术语“Helix → 盘龙”时，真实语音“The Helix dashboard is ready for review.”定稿为“盘龙仪表板已准备好供审阅。”（多次）；“We also tested the Helixa prototype from our partner.”定稿为“我们还测试了合作伙伴提供的 Helixa 原型。”（多次），没有“盘龙”。接口复核结果相同。
- 证据：`evidence/speech-run1-data.json`、`evidence/AC5-main-after-modify.png`、`evidence/translate-api.json`。

### AC16 英文译法（Kubernetes → Kubernetes）—— 达标

- 实测：可以保存“Kubernetes → Kubernetes”；含 Kubernetes 的定稿在对应位置保留“Kubernetes”（如“我们昨天把所有的服务都部署到了 Kubernetes Kubernetes 上。”），接口复核“We deployed everything on Kubernetes yesterday.”→“我们昨天把所有东西都部署到了Kubernetes上。”。字幕中的“Kubernetes Kubernetes”来自识别文字本身（页面发出的翻译请求原文为“…on Kubernetes Kubernetes yesterday.”），不是翻译造成的，见“观察”第 1 条。
- 证据：`evidence/speech-run1-data.json`、`evidence/AC5-main-after-modify.png`、`evidence/translate-api.json`。

### AC6 换电脑/浏览器/清除数据/服务重启后一致 —— 无法验证（测试缺口）

- 已验部分（全部符合）：Chromium 中新增、修改、删除后，全新 Firefox（另一种浏览器、独立配置）看到的术语表与之逐条相同；Firefox 再修改后，全新 Chromium 上下文（等同另一台电脑/清除浏览器数据）与清空 localStorage/sessionStorage/cookie 后重新加载的原页面都看到最新内容；接口 `GET /api/glossary` 一致。
- 无法验证部分：“服务重启后打开”——测试环境没有对外公开的重启入口，本会话不能重启服务，也无法从公开入口得知服务是否重启过。按 `plan.md` §7.4，这一部分由集成测试 `glossaryStore.int.test.ts`（新实例读取同一文档）证明，需交人确认。
- 证据：`evidence/AC6-chromium-A-after-edits.png`、`evidence/AC6-AC12-firefox-sees-same.png`、`evidence/AC6-chromium-A-after-refresh.png`、`evidence/AC6-fresh-context.png`、`evidence/AC6-cleared-data-reload.png`、`evidence/AC6-api.json`、`evidence/ui3.log`。

### AC10 服务日志不出现术语 —— 无法验证（测试缺口）

- 测试环境的服务日志不经任何公开入口提供，核验身份也没有读取日志的途径；按 `plan.md` §7.4，由开发者测试（logger、app、translationGlossary 与本地 GL-12）证明，需交人确认。本会话在测试环境中写入、修改、删除并经翻译使用过的术语见 `evidence/ui1.log`、`evidence/speech-run1.log`（如 Apollo、日神号、日神计划、Helix、盘龙、Zephyr、和风、Kubernetes、`GLV-` 前缀），可供有日志权限的人在测试环境日志中检索复核。
- 证据：`evidence/ui1.log`、`evidence/speech-run1.log`。

### 观感检查点（对照原型第 2 轮 `prototype/index.html`、`proto.js`，桌面 1440 与手机 390 各看）

与原型的已知差异都有出处，不判不达标：面板在宽屏时以侧栏覆盖字幕区右部而非原型的第三列（`plan.md` TD-1013，实现报告“实现中自定的事项”第 8 条）；顶栏按钮不带原型“新”标记（计划 §4 步骤 6）；“已定 Rn”标记、原型控制框、字幕下划线不出现（规格“观感检查点”前言）。

| 编号 | 考什么 | 结论 | 看到的现象 | 证据 |
| --- | --- | --- | --- | --- |
| LF-001 | 顶栏有“术语表”按钮，与“字幕显示”“弹出字幕小窗”“使用引导”同一顶栏 | 达标 | 1440 宽顶栏 1 行，顺序“…字幕显示 ▾、弹出字幕小窗、术语表、使用引导”（与原型同序）；480 宽 2 行；390 宽按钮可见可点，无横向滚动 | `evidence/LF-001-topbar-1440.png`、`evidence/LF-001-topbar-480.png`、`evidence/mobile390-main.png`、`evidence/ui4.log` |
| LF-002 | 面板从右侧打开，字幕区仍可见 | 达标 | 1440 宽面板位于 x=920～1440（宽 520），左侧约 900 px 字幕区可见；正在听时打开，字幕继续出现、状态保持“正在听”；390 宽面板占满宽度在顶栏之下 | `evidence/LF-002-LF-003-LF-004-LF-005-panel-1440.png`、`evidence/AC5-LF-002-modify-while-running.png`、`evidence/mobile390-list.png` |
| LF-003 | 顶部依次标题“术语表”、“刷新”、关闭，及说明原文 | 达标 | 说明文字与原型逐字相同；“刷新”的提示为“重新读取，查看别人刚做的修改” | `evidence/LF-002-LF-003-LF-004-LF-005-panel-1440.png`、`evidence/ui1.log` |
| LF-004 | 查找框（提示“按原文或译法查找”）、“＋ 新增术语”、条数“共 N 条（最多 500 条）” | 达标 | 三者齐全，排列同原型；空表时查找框隐藏（原型 `proto.js` 同样） | `evidence/LF-002-LF-003-LF-004-LF-005-panel-1440.png`、`evidence/AC1-empty-1440.png` |
| LF-005 | 表格列“原文”“中文译法”“操作”，“原文 ↑”，行内“修改”“删除” | 达标 | 列头“原文 ↑”（`aria-sort=ascending`）、“中文译法”、“操作”（仅读屏，原型同样）；每行“修改”“删除” | `evidence/AC14-LF-005-list-sorted.png`、`evidence/ui4.log` |
| LF-006 | 列表内直接编辑，两框各有“x / 100”，原因在框下方，旁边“保存”“取消” | 达标 | 新增行在表头下、修改行替换原行；计数“6 / 100”“101 / 100”；错误文字在对应框下；390 宽同样完整 | `evidence/LF-006-edit-row-new.png`、`evidence/LF-006-edit-row-modify.png`、`evidence/AC19-101chars.png`、`evidence/mobile390-LF-006-edit-error.png` |
| LF-007 | 空表：“术语表还没有术语”、用途说明、“＋ 新增第一条术语”，无示例 | 达标 | 文字与原型逐字相同 | `evidence/AC1-empty-1440.png`、`evidence/mobile390-LF-007-empty.png` |
| LF-008 | 读取失败：“术语表读取失败”、说明、“重试” | 达标 | 浏览器端让 `/api/glossary` 失败后显示原文案；重试仍失败提示“术语表仍然读取失败，请稍后重试。”；恢复后重试显示列表 | `evidence/LF-008-load-failed.png`、`evidence/LF-008-retry-ok.png`、`evidence/ui3.log` |
| LF-009 | 删除确认框标题、说明、“取消”“删除” | 达标 | “删除这条术语？”“Helix2 → 螺旋”“删除后，之后的新字幕不再按这个译法翻译；已经显示的字幕不变。删除后不能撤销。” | `evidence/AC13-LF-009-delete-confirm.png`、`evidence/mobile390-LF-009-delete-dialog.png` |
| LF-010 | 放弃确认框标题、说明、“继续编辑”“放弃并关闭” | 达标 | 文字与原型逐字相同 | `evidence/AC18-LF-010-discard-confirm.png`、`evidence/mobile390-LF-010-discard-dialog.png` |
| LF-011 | 按术语翻的词无下划线或任何标记，主页面与小窗样式与现在相同 | 达标 | 定稿 `li` 内无子元素、`text-decoration: none`、颜色 `rgb(255,255,255)`，与空表时的定稿相同；小窗同样无标记 | `evidence/AC5-main-after-modify.png`、`evidence/AC9-pip-window.png`、`evidence/speech-run1-data.json`（`mainDeco`、`pipTexts`） |

手机竖屏 390 宽：主页面、面板（空表、列表、编辑、两个确认框）都无横向滚动（`scrollWidth = clientWidth = 390`），按钮在视口内可点（`ui4.log`）。

## 未申报的自定事项

无。看到的行为都能在意图、规格、`plan.md`（如 §6.3 文案“已刷新，术语表已是最新内容。”、限流）或实现报告“实现中自定的事项”中找到。

## 观察（不作判定）

1. 术语表含“Kubernetes”（因而识别提示词含 Kubernetes）时，真实语音“We deployed all of our services on Kubernetes yesterday.”3 次都被识别成“…on Kubernetes Kubernetes yesterday.”，字幕随之为“Kubernetes Kubernetes”；空表时与提示词只有 Apollo、Helix 时，同一段语音识别为单个“Kubernetes”（`speech-run1-data.json`、`speech-run2-data.json`）。识别准确率不作为验收条件（AC11），仅供产品负责人知悉。
2. 宽屏时术语表面板覆盖在字幕区右部（已批准的 TD-1013），正在听时较长的字幕行右端被面板遮住，关闭面板后完整可见（`AC5-LF-002-modify-while-running.png`）。
3. 未覆盖“系统声音”输入方式下的术语生效（FR-025 的一部分，无对应独立 AC）；本次全部用麦克风输入验证。
4. 术语内容按普通文字显示：保存“GLV-<b>x</b> → <img src=x onerror=alert(1)>”后列表原样显示文字，面板内无 `img` 元素（`ui3.log`）。
5. 保存失败时提示“保存失败：网络或服务暂时不可用。填写的内容已保留，请再点“保存”重试。”，内容保留，再点保存成功（`obs-save-failed.png`、`ui3.log`）。

## 冒烟的挑选与确认

- 挑选（来自本次端到端用例 `functionalTests`，`plan.md` §7.3）：GL-02“增改删主路径”（不依赖语音，单独运行短）与 GL-08“公开翻译接口按术语表翻译”（单独运行短，覆盖按术语表翻的主规则）。命令采用 `functionalTests` 命令加 Playwright 的 `-g` 过滤（假设 `npm run test:functional` 透传参数给 Playwright；本会话未运行该命令）。
- 冒烟用例更新：实现报告写明“无”，无需确认；没有要去掉的用例。

## 汇总

| 结论 | 条目 |
| --- | --- |
| 达标 | AC4（第 2 轮重验）；第 1 轮沿用：AC1、AC2、AC3、AC5、AC7、AC8、AC9、AC11、AC12、AC13、AC14、AC15、AC16、AC17、AC18、AC19、LF-001～LF-011 |
| 不达标 | 无 |
| 无法验证（测试缺口，第 1 轮沿用） | AC6（服务重启部分；其余部分符合）、AC10（服务日志不经公开入口提供） |

第 2 轮未申报的自定事项：无（本次修复只改词边界，实现报告已说明；未看到新的行为）。冒烟：第 1 轮已挑 GL-02、GL-08；本轮实现报告“冒烟用例更新（本次）”为无，无需确认。

测试数据已清理：结束时 `GET /api/glossary` 为 `terms: []`。

## 进度

- 第 2 轮：重验范围只有 AC4，已判完（达标）。
- 剩余：无。
- 下一步：提交结果信封。
