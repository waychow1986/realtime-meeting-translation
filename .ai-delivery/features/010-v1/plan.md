# 编码计划：团队术语表（Feature 010-v1）

> 交付 DLV-20261201-7880493464A6 · 依据：意图第 2 版（已接受）、`spec.md`（FR-001～FR-052、AC1～AC19、LF-001～LF-011、A-1～A-8）、已批准原型第 2 轮（`prototype/`，R1～R7）、系统现状 `.ai-delivery/system-current.md`（下称“现状 §x”）、项目宪章。
> 本计划只写本次改什么；现状中已有的模块、约定、命令、日志格式、测试夹具沿用，不重写。编号 `TD-10xx` 为本次技术决定，代码注释按现状 §12 的约定引用它们。

## 0. 结论摘要

| 项 | 做法 | 指回 |
| --- | --- | --- |
| 术语表保存 | 新增云依赖 `glossary-store`（Azure Storage，一个私有容器），整份术语表是容器中的一个 JSON 文档 `glossary.json`；写入带 ETag 条件，读取带 If-None-Match 条件 | FR-040、FR-041、AC6；FR-013；FR-052 |
| 术语表接口 | `GET /api/glossary`、`POST /api/glossary/terms`、`PUT /api/glossary/terms/:id`、`DELETE /api/glossary/terms/:id`；成功与冲突类响应都带最新的整份 `terms` | FR-001～FR-013、FR-050、FR-052、AC1～AC3、AC12、AC17、AC19 |
| 按术语表翻译 | `/api/translations` 契约不变。服务端在**每个翻译请求开始时**取最新术语表，在识别文字中找出命中的术语（整词、拉丁字母不区分大小写、长者优先），只把命中的术语对写进发给模型的提示词 | FR-020～FR-027、AC4、AC5、AC7、AC8、AC15、AC16、A-5、A-6、A-7 |
| 识别提示词 | 点“开始”时浏览器读取 `GET /api/glossary`，把全部原文加入 Speech SDK 的短语列表（`PhraseListGrammar`）；为空或读取失败时不加 | FR-030～FR-032、AC11 |
| 术语表界面 | 顶栏“术语表”按钮 + 右侧面板 + 两个确认框，画面与文案按原型第 2 轮 | FR-001～FR-015、LF-001～LF-010、AC1～AC3、AC13、AC14、AC17～AC19 |
| 日志 | 不新增内容字段；只增加数字字段 `glossaryTerms`、`glossaryMissed` 与上游名 `glossary-store` | FR-051、AC10 |
| 拆分 | 不拆分，一次交付（理由见 §10） | — |

不需要人回答的问题；规格中发现的三处需技术负责人知悉的问题写在 §9.3（不阻断）。

## 1. 技术决定

| 编号 | 决定 | 理由与依据 | 放弃的做法 |
| --- | --- | --- | --- |
| TD-1001 | 新增云依赖 `glossary-store`：Azure Storage 账户（StorageV2、Standard LRS、TLS1.2、禁止公开访问）+ 私有容器；IaC `infra/glossary-store/main.tf`，探测 `infra/probes/glossary-store.sh`，声明见 `docs/dependencies.json` | FR-041“服务重启后仍是同一份”要求服务端持久保存，而现状服务端无任何存储（现状 §1、§7.1）。数据只有一份、≤500 条、整份 < 1 MB、读多写少；一个 blob 加 ETag 条件写就能同时满足原子保存、唯一性与上限（FR-052）。项目现有依赖都是平台按 IaC 创建的 Azure 资源，宪章要求“支持时使用 managed identity”，Blob 支持托管身份（Storage Blob Data Contributor） | PostgreSQL 等数据库容器：多一个有状态容器与凭据，只能用密码认证，对一份 < 1 MB 的文档过重。Azure Table：每条一行，跨行的唯一性与条数上限需要额外的一致性处理。服务容器本地文件：部署声明不支持给服务挂卷，重启或重建即丢失 |
| TD-1002 | 用 SDK `@azure/storage-blob`（^12，生产依赖）访问 Blob。`credential` 模式用 `StorageSharedKeyCredential(ACCOUNT, KEY)`；`platform-identity` 模式复用现有的 `DefaultAzureCredential` 实例（`azureAuth.ts` 中按需动态导入的同一个）。SDK 重试设为 `maxTries: 2`，每次调用都传 `abortSignal`（超时见 TD-1005） | SharedKey 签名、ETag 条件头与错误码都由 SDK 处理，比手写 REST 签名风险小；现有 `@azure/identity` 已在依赖中 | 手写 REST + SharedKey 签名：易错，且只为省一个包 |
| TD-1003 | 文档模型：`glossary.json` = `{ "schemaVersion": 1, "terms": [ { "id", "source", "target" } ] }`（字段见 §3）。不存修改人、时间与历史 | 规格只要求原文与译法（FR-007、FR-008）；不做修改历史与按人记录（意图不做的事）。`id` 用于修改与删除时定位条目，并在“已被别人删除”时可靠判断（FR-013、AC17） | 用原文当主键：修改原文后就无法区分“改了原文”和“被别人删了” |
| TD-1004 | 写入串行化：进程内一个异步互斥锁，锁内“条件读取最新 → 校验 → 应用 → `PUT` 带 `If-Match: <etag>`（文档不存在时 `If-None-Match: *`）”；收到 412/409（别的实例先写了）时重读重试，最多 3 次，仍冲突返回 502 `upstream_unavailable`。（实现时补充：两次尝试之间随机退避 20～100 ms×次数，减少两个实例反复相撞。） | FR-013“以最后保存的为准”、FR-052 唯一性与上限在并发下不被破坏、“术语表不发生部分改变”（规格“错误与恢复”）。互斥锁避免同一实例内自相冲突；ETag 条件保证将来多实例（例如滚动更新期间新旧两个容器同时运行）也不丢写 | 只靠进程内锁：多实例时会丢失并发写入 |
| TD-1005 | 读取：`GlossaryStore.read()` 带 `If-None-Match: <缓存的 etag>` 条件 GET；304 返回内存中的上一份，200 更新缓存，404（文档不存在）视为空表。同一时刻的多次读取合并为一次在途请求。超时：接口读写 5 秒；翻译前读取 1.5 秒 | AC5、AC7、A-6 要求“保存之后才开始翻译的句子”就用新内容，且对其他电脑的页面同样生效：每次翻译开始时都向存储确认最新版本，就不依赖“只有一个实例”的假设，也不需要任何推送通道。304 的条件读取只有请求头往返，开销小 | 只用进程内缓存：单实例时正确，但多实例时其他实例看不到新内容，AC7 会偶发失败。定时轮询：保存后有时间窗口，不满足“之后才开始翻译的句子按新内容” |
| TD-1006 | 翻译前取不到术语表（超时、存储错误）时，本次翻译不带术语照常进行，并记一条 `upstream_error`（`upstream: "glossary-store"`，warn 级）；不向浏览器返回错误，不改变字幕流程 | 规格“错误与恢复”：“翻译时无法取得术语表 → 字幕照常翻译（不按术语表），不因此出现失败提示或结束运行” | 用过期缓存继续套用：可能把已删除的术语继续套用，违反 AC8 |
| TD-1007 | 命中规则在服务端 `src/server/glossary/matcher.ts` 中实现：所有原文（NFC、逐代码点转小写）建成一棵前缀树，对识别文字做“最左最长”扫描（结果按文档 etag 缓存）。（实现时调整：原计划为按长度从长到短拼成一个带 `iu` 标志的正则；实测 500 条时 V8 首次执行该正则约 0.5 秒，前缀树 < 5 ms，规则不变。）原文首字符（或尾字符）属于“以空格分词的文字”的字母或数字时，要求它前面（或后面）不是字母、数字或组合符号（`\p{L}\p{N}\p{M}`）；首尾字符属于汉字、平假名、片假名、谚文时不加边界条件 | FR-021（不区分大小写、整词）、A-5（同一处按较长原文）、A-7（不以空格分词的文字按连续相同文字匹配）。谚文的处理见 §9.3 第 1 条 | 交给模型自己判断：Helix / Helixa 的区分（AC15）无法保证 |
| TD-1008 | 中文发言不套术语：沿用 `translator.ts` 中 `sourceLangAttribute` 的判定，结果以 `zh` 开头（即识别语言为中文且文字确实是中文）时不做命中，不加术语提示 | FR-025“术语表不改变中文发言的字幕” | — |
| TD-1009 | 提示词：只在命中至少一条时，在系统提示词末尾追加术语规则说明，并在用户消息 `<source>` 之前追加 `<glossary>` 数据块，每条 `<term><from>原文</from><to>译法</to></term>`（内容沿用 `escapeSource` 转义 `& < >`，并声明其中只是数据）。说明要求：遇到 `<from>` 中的词时，译文对应位置必须原样写出 `<to>` 的内容，不得改写、音译、加注原文或省略。临时与定稿、重译请求一样处理 | FR-020、FR-022（临时也按同样译法）、FR-011/AC16（译法可为英文，原样写出）；只发命中的术语，提示词短、不会把未出现的术语带进译文（AC15、AC8）；转义与“只是数据”的声明沿用现状 §9.1 的提示注入防护 | 每次都发送整份术语表：最多 500 条，增加延迟与成本，并可能让模型把未出现的术语译法带进译文 |
| TD-1010 | 定稿请求结束后，服务端检查每个命中术语的译法是否原样出现在输出中，把命中数与缺失数作为数字字段 `glossaryTerms`、`glossaryMissed` 记入 `translation_completed`；不重试、不改写输出 | 为 H1（§9.1）提供运行时证据，便于判断是否需要后备做法；只记数字，不记内容（FR-051） | 缺失时自动重译：增加一倍延迟，且 H1 成立时没有必要；H1 不成立时改用后备做法（§9.1） |
| TD-1011 | 识别提示词：`createRecognitionSession(stream, token, handlers, phrases)` 在 `startContinuousRecognitionAsync` 之前，若 `phrases` 非空则 `PhraseListGrammar.fromRecognizer(recognizer)` 逐条 `addPhrase`（原文按保存的写法原样使用，A-8）。`main.ts` 的开始流程在取得采集之后、与取语音令牌并行地读取 `GET /api/glossary`（3 秒超时），失败或为空时 `phrases = []` | FR-030、A-8、规格“点开始时无法取得术语表 → 照常开始，不带识别提示词”。并行读取不延长开始流程；采集仍在点击处理中同步发起（现状 §8.1） | 把原文塞进 `/api/speech-token` 响应：令牌每 240 秒刷新一次，与提示词“只在开始时设置”（FR-031）的语义不同 |
| TD-1012 | 术语表面板在浏览器端不缓存、不写本地存储：每次打开面板与点“刷新”时都 `GET /api/glossary`；新增、修改、删除的响应带最新整份 `terms`，面板直接用它重绘 | FR-006、假设 5（别人做的修改在刷新或重新打开后可见）；现状 §7.2 不在浏览器保存业务内容 | 面板打开期间自动推送：规格范围外边界已写明不纳入 |
| TD-1013 | 面板为页面内的非模态侧栏 `<aside>`，`position: fixed` 贴右、在顶栏之下到视口底部，宽 `min(520px, 100vw)`；不改变 `.workspace` 现有网格。删除与放弃确认用 `<dialog>` + `showModal()` | LF-002（从右侧打开、字幕区仍可见；1366 px 宽时字幕区仍有约 800 px 可见），FR-001（不离开页面、不中断识别）；不动现有工作区网格，避免影响已验收的布局用例（`ui.spec.ts`、`captionSpacing.spec.ts`、`exportCaptions.spec.ts`）。≤ 640 px 宽时面板占满宽度，与原型 `proto.css` 窄屏规则一致 | 把面板做成 `.workspace` 的第三列（原型宽屏写法）：与系统声音说明栏的列规则叠加，系统声音模式下字幕区只剩约 400 px，且要改动已验收的网格规则 |
| TD-1014 | 列表排序在浏览器端用 `new Intl.Collator('en', { sensitivity: 'base', numeric: true })` 比较原文，相同时按 `id` 稳定排序；查找为原文或译法的小写形式包含查找词的小写形式 | FR-003、A-4、FR-005、A-3；与原型 `proto.js` 的排序写法一致 | — |
| TD-1015 | 字数按字形簇计（`Intl.Segmenter` granularity `grapheme`），首尾空白用 `String.prototype.trim()` 去掉（含全角空格）；“同一原文”的比较键为 `trim()` 后 `normalize('NFC').toLowerCase()`。前后端共用 `src/shared/glossary.ts` | A-1、A-2、假设 1、FR-010、FR-052 | 按 UTF-16 长度计：一个表情或组合字符会算成 2 个以上，与 A-2“看到的字符”不符 |
| TD-1016 | 新增限流：术语表读取每客户端每分钟 600 次，写入（新增、修改、删除合计）每分钟 1200 次，沿用 `TokenBucketLimiter`（容量等于每分钟数） | 规格“现有安全措施对术语表读取与修改同样适用”；写入上限要容得下端到端用例在一分钟内准备并清理到 500 条（§7.3 GL-04），总量本身已受 500 条上限约束 | — |
| TD-1017 | 同源校验：写接口沿用 `isSameOrigin`；读接口用新函数 `isSameOriginRead`：有 `Sec-Fetch-Site` 时必须为 `same-origin`（浏览器的同源 GET 不带 `Origin`），没有时要求 `Origin` 存在且与主机一致 | 规格“只接受本站页面发起的请求”同样适用于读取；浏览器同源 GET 不发送 `Origin`，直接沿用 `isSameOrigin` 会拒绝页面自己的读取 | — |
| TD-1018 | 浏览器端渲染术语一律用 `textContent` / `value`，不用 `innerHTML` | 规格“术语内容按普通文字显示”；现状 §9.1 | — |

## 2. 接口契约

契约的代码位置：类型与常量在 `src/shared/glossary.ts`（新增），错误码并入 `src/shared/contracts.ts` 的 `ApiErrorCode`；路由在 `src/server/http/glossaryRoutes.ts`（新增，由 `app.ts` 注册）。现有接口（`/healthz`、`/api/speech-token`、`/api/translations`）的路径、请求与响应**不变**。所有新接口沿用现有安全响应头、`Cache-Control: no-store`、8 KiB 请求体上限与错误体 `{ "error": <code> }`（现状 §6）。

### 2.1 共用类型（`src/shared/glossary.ts`）

```ts
export const GLOSSARY_MAX_TERMS = 500;        // FR-010 第 4 项
export const GLOSSARY_MAX_CHARS = 100;        // FR-010 第 3 项，按字形簇计（TD-1015）
export interface GlossaryTerm { id: string; source: string; target: string; }
export interface GlossaryResponse { terms: GlossaryTerm[]; maxTerms: 500; maxChars: 100; }
export interface TermInput { source: string; target: string; }
export type TermField = 'source' | 'target';
export type TermProblemReason = 'empty' | 'too_long';
export interface TermProblem { field: TermField; reason: TermProblemReason; length?: number; }
export function trimTermText(s: string): string;          // trim()
export function countChars(s: string): number;            // grapheme 数
export function sourceKey(s: string): string;             // trim → NFC → toLowerCase
export function checkTermInput(input: TermInput): TermProblem[];   // 空白与长度，按 trim 后内容
```

- `id`：服务端生成的 UUID v4（`crypto.randomUUID()`），格式 `^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`。
- `source`、`target`：保存的是去掉首尾空白后的内容（A-1），各 1～100 个字形簇。
- `terms` 的顺序：服务端返回保存顺序（新增追加在末尾），显示顺序由浏览器按 TD-1014 排序；接口使用方不得依赖顺序。

### 2.2 `GET /api/glossary`

| 项 | 内容 |
| --- | --- |
| 前置 | 同源（TD-1017）→ 读取限流（600/分钟） |
| 200 | `GlossaryResponse`：`{ "terms": [{ "id", "source", "target" }...], "maxTerms": 500, "maxChars": 100 }`；文档不存在时 `terms: []` |
| 403 | `{ "error": "forbidden_origin" }` |
| 429 | `{ "error": "rate_limited" }`，带 `Retry-After` |
| 502 | `{ "error": "upstream_unavailable" }`：存储读取失败或超时（5 秒） |

### 2.3 `POST /api/glossary/terms`（新增）

请求体（`application/json`，严格 Schema：`additionalProperties: false`、不做类型转换）：

| 字段 | 类型 | 规则 |
| --- | --- | --- |
| `source` | string | 必填；Schema 层 `maxLength: 400`（码点，粗上限）；业务层按 §2.6 |
| `target` | string | 必填；同上 |

| 状态 | 响应体 | 含义（对应规格） |
| --- | --- | --- |
| 201 | `{ "term": GlossaryTerm, "terms": GlossaryTerm[] }` | 已保存；`terms` 为保存后的整份术语表（FR-007） |
| 400 | `{ "error": "invalid_request" }` | 体不是 JSON、缺字段、类型不对、多余字段、超过 400 码点 |
| 400 | `{ "error": "invalid_term", "problems": [{ "field": "source"\|"target", "reason": "empty"\|"too_long", "length"?: number }] }` | 去掉首尾空白后为空，或超过 100 个字符（`length` 为当前字数，只在 `too_long` 时出现）；两项都有问题时两条都列出（FR-010 第 1、3 项，AC2、AC19） |
| 409 | `{ "error": "duplicate_source", "conflictId": string, "terms": GlossaryTerm[] }` | 与已有条目原文相同（按 `sourceKey`），`conflictId` 为已有条目的 id，`terms` 为最新整份（FR-010 第 2 项；“新增时别人已先保存了相同原文”） |
| 409 | `{ "error": "glossary_full", "terms": GlossaryTerm[] }` | 已有 500 条（FR-010 第 4 项） |
| 403 / 413 / 429 | 现有错误码 | 同源、请求体超过 8 KiB、写入限流（1200/分钟） |
| 502 | `{ "error": "upstream_unavailable" }` | 存储读写失败、超时或连续 3 次条件写冲突（TD-1004）；术语表没有任何改变 |

校验顺序：Schema → 空白与长度（`invalid_term`）→ 条数上限（`glossary_full`）→ 重复（`duplicate_source`）。

### 2.4 `PUT /api/glossary/terms/:id`（修改）

路径参数 `id` 按 §2.1 格式校验，不符合返回 400 `invalid_request`。请求体与 §2.3 相同（两个字段都必填，未改的一项原样提交）。

| 状态 | 响应体 | 含义 |
| --- | --- | --- |
| 200 | `{ "term": GlossaryTerm, "terms": GlossaryTerm[] }` | 已保存（FR-008）；多人先后修改同一条时后保存的覆盖先保存的（FR-013） |
| 400 | `invalid_request` / `invalid_term` | 同 §2.3 |
| 404 | `{ "error": "term_not_found", "terms": GlossaryTerm[] }` | 该条已不存在（已被别人删除），修改未保存，`terms` 为最新整份（FR-013、AC17） |
| 409 | `{ "error": "duplicate_source", "conflictId", "terms" }` | 与**另一条**的原文相同；与自己原来的原文只差大小写或首尾空白不算重复（FR-010 第 2 项） |
| 403 / 413 / 429 / 502 | 同 §2.3 | |

修改不受 500 条上限影响（FR-010 第 4 项）。

### 2.5 `DELETE /api/glossary/terms/:id`（删除）

无请求体。同源校验沿用 `isSameOrigin`（浏览器的 `DELETE` 带 `Origin`）。

| 状态 | 响应体 | 含义 |
| --- | --- | --- |
| 200 | `{ "terms": GlossaryTerm[] }` | 已删除（FR-009、AC3、AC13） |
| 404 | `{ "error": "term_not_found", "terms": GlossaryTerm[] }` | 已被别人删除；界面按原型提示“”X”已被别人删除。术语表已刷新为最新内容。” |
| 400 / 403 / 429 / 502 | 同上 | |

### 2.6 保存规则（服务端统一执行，FR-052）

1. `source`、`target` 各自 `trimTermText` 后：为空 → `empty`；`countChars` > 100 → `too_long`（`length` 为当前字数）。
2. 新增时现有条数 ≥ 500 → `glossary_full`。
3. 存在另一条 `sourceKey(其原文) === sourceKey(本次原文)`（修改时排除自己）→ `duplicate_source`。
4. 通过后保存 trim 后的内容；中间空格原样保留（A-1）。

浏览器端在提交前用同一个 `checkTermInput` 与本地列表做同样的检查并就地提示（LF-006）；服务端的结果为准（例如别人刚保存了相同原文时，浏览器以 409 的 `terms` 找到冲突条目并提示）。

### 2.7 `/api/translations` 的内部变化（对外契约不变）

- 请求体、NDJSON 行与错误码不变（现状 §6）。客户端不传术语，服务端自己取。
- 处理顺序：同源 → Schema → 限流 → **读取术语表（≤1.5 秒，失败按 TD-1006）** → 开始调用模型。A-6 的“开始翻译的时刻”即服务端读取术语表的时刻。
- `Translator.translate(request, { signal, onDelta, glossary })` 新增可选参数 `glossary: MatchedTerm[]`（命中的术语对）；`buildChatRequestBody(deployment, request, glossary?)` 只在 `glossary` 非空时追加 TD-1009 的说明与 `<glossary>` 块，其余与现状逐字相同（为空时请求体与现状完全一致，FR-027）。

### 2.8 存储接口（`src/server/glossary/store.ts`，服务内部）

```ts
export interface GlossaryDocument { schemaVersion: 1; terms: GlossaryTerm[] }
export interface StoredGlossary { doc: GlossaryDocument; etag: string | null }   // etag null = 文档不存在
export interface GlossaryStore {
  read(signal: AbortSignal): Promise<StoredGlossary>;                 // TD-1005 条件读取
  write(doc: GlossaryDocument, expected: string | null, signal: AbortSignal): Promise<string>; // 返回新 etag；冲突抛 GlossaryConflictError
}
export function createBlobGlossaryStore(options: { endpointHost: string; account: string; container: string;
  auth: AuthConfig; blobName?: string /* 默认 'glossary.json'，集成测试用独立名称 */ }): GlossaryStore;
```

- 读到的文档先校验结构（`schemaVersion === 1`、`terms` 为数组、每项三个字符串字段）；不合格时按读取失败处理（记 `upstream_error`，`errorCode: internal_error`），**不覆盖**原文档（写入也随之失败，避免把损坏的数据当成空表覆盖掉）。
- 写入：`uploadData`，`blobHTTPHeaders.blobContentType = 'application/json; charset=utf-8'`，条件 `ifMatch: etag`（`expected === null` 时 `ifNoneMatch: '*'`）。412（`ConditionNotMet`）与 409（`BlobAlreadyExists`）转为 `GlossaryConflictError`。

### 2.9 业务服务（`src/server/glossary/service.ts`，服务内部）

```ts
export interface GlossaryService {
  list(): Promise<GlossaryTerm[]>;
  create(input: TermInput): Promise<MutationResult>;
  update(id: string, input: TermInput): Promise<MutationResult>;
  remove(id: string): Promise<MutationResult>;
  /** 翻译前调用：1.5 秒内取到最新术语表并返回命中的术语对；取不到返回 { ok: false } */
  matchFor(request: TranslationRequest, signal: AbortSignal): Promise<{ ok: true; terms: MatchedTerm[] } | { ok: false; errorCode: 'timeout' | 'upstream_unavailable' | 'internal_error' }>;
}
type MutationResult =
  | { ok: true; term?: GlossaryTerm; terms: GlossaryTerm[] }
  | { ok: false; error: 'invalid_term'; problems: TermProblem[] }
  | { ok: false; error: 'duplicate_source'; conflictId: string; terms: GlossaryTerm[] }
  | { ok: false; error: 'glossary_full' | 'term_not_found'; terms: GlossaryTerm[] };
// 存储失败抛 GlossaryStoreError（带 errorCode 与可选 upstreamStatus），路由转为 502
export interface MatchedTerm { source: string; target: string }
```

## 3. 数据模型

### 3.1 服务端持久数据（新增，本项目第一份服务端业务数据）

位置：依赖 `glossary-store` 的容器（`AIDH_DEP_GLOSSARY_STORE_CONTAINER`）中的 blob `glossary.json`，`Content-Type: application/json; charset=utf-8`。

| 字段 | 类型 | 规则 |
| --- | --- | --- |
| `schemaVersion` | number | 固定 `1` |
| `terms` | array | 0～500 项，保存顺序 |
| `terms[].id` | string | UUID v4，创建时生成，修改不变 |
| `terms[].source` | string | trim 后 1～100 字形簇；`sourceKey` 在 `terms` 中唯一 |
| `terms[].target` | string | trim 后 1～100 字形簇 |

- 新部署时文档不存在，读取视为空表（FR-004“新部署的系统术语表为空”）；不预置任何条目。
- 删除即从数组中移除，不保留删除前内容（意图不做的事“撤销、修改历史”）。
- 服务端内存：最近一次读到的文档与 etag（TD-1005）、按 etag 缓存的命中正则（TD-1007）；不保存任何其他术语副本。

### 3.2 浏览器端

- 面板状态只在内存中：`terms`（最近一次响应）、`search`、`editing`（`{ id | null, source, target }` 与就地错误）、`view`（`loading` / `list` / `empty` / `load-error`）。不写 `localStorage`、`sessionStorage`、IndexedDB（现状 §7.2 不变）。
- 识别提示词只在本次识别会话的 `PhraseListGrammar` 中，不另行保存。
- 字幕段、导出记录、字幕小窗的数据结构不变（现状 §7.1）。按术语表译出的文字就是该段的译文，主页面、小窗与导出沿用同一写入链（现状 §8.7“字幕写入链”），因此一致（FR-026、AC9）；保存术语表不触碰任何已显示的字幕段（FR-024）。

### 3.3 日志（`src/server/logger.ts`）

| 改动 | 内容 |
| --- | --- |
| `upstream` 枚举 | 增加 `'glossary-store'` |
| 新字段 | `glossaryTerms`（number，本次翻译命中的术语条数）、`glossaryMissed`（number，定稿输出中未原样出现的命中译法条数，只在 `kind: final` 时记）；校验器 `isFiniteNumber` |
| 新事件 | 无。术语表接口的请求只有现有的 `request_completed`（`route` 为 `/api/glossary`、`/api/glossary/terms`、`/api/glossary/terms/:id`——Fastify 的 `routeOptions.url` 是路由模板，不含实际 id）；存储失败记 `upstream_error`（warn，`upstream: 'glossary-store'`，`errorCode` 为 `upstream_unavailable` / `timeout` / `internal_error`，可带 `upstreamStatus`） |
| 不记录 | 原文、译法、`id`、查找词、提示词全文、模型输出（FR-051、AC10）。白名单机制本身保证未登记字段被丢弃（现状 §9.2） |

部署声明的错误日志规则**不改**：存储不可用时的 `upstream_error` 由现有规则 `upstream-errors-burst`（5 分钟 10 次）识别；意外异常仍是 `error` 级 `unhandled_error`，由 `app-error-or-fatal` 识别。

## 4. 改动的文件与顺序

按下列顺序实现，每步按 TDD 先写失败的测试；每完成一组验收标准本地提交一次（提交信息带 AC 编号）。

### 步骤 1：共用规则（AC2、AC19、FR-010、FR-052、A-1、A-2、假设 1）

| 文件 | 改动 |
| --- | --- |
| `src/shared/glossary.ts`（新增） | §2.1 的常量、类型、`trimTermText`、`countChars`、`sourceKey`、`checkTermInput` |
| `src/shared/contracts.ts` | `ApiErrorCode` 增加 `invalid_term`、`duplicate_source`、`glossary_full`、`term_not_found` |
| `tests/unit/glossaryRules.test.ts`（新增） | 空白（含全角空格、制表符）、100/101 字形簇、表情与组合字符计 1、`sourceKey` 大小写与首尾空白、NFC |

### 步骤 2：命中与提示词（AC4、AC8、AC15、AC16、FR-021、FR-025、A-5、A-7）

| 文件 | 改动 |
| --- | --- |
| `src/server/glossary/matcher.ts`（新增） | `compileMatcher(terms)` → `match(text): MatchedTerm[]`（按 TD-1007；同一术语多次出现只返回一次；返回顺序按首次出现位置） |
| `src/server/translation/translator.ts` | `TranslateOptions.glossary?`；`buildChatRequestBody` 追加 TD-1009 的说明与 `<glossary>` 块；导出 `isChineseSource(request)`（即 `sourceLangAttribute(request).startsWith('zh')`，TD-1008）；定稿时累计输出并计算 `glossaryMissed`，放进 `TranslateResult` |
| `tests/unit/glossaryMatcher.test.ts`（新增） | Apollo / apollo / APOLLO 命中；Helix 不命中 Helixa、`Helix's`、`Helix-2` 命中（连字符、撇号不是字母）；`Apollo Plus` 优先于 `Apollo`；`C++`、`.NET` 这类首尾非字母原文；汉字与假名原文在连续文字中命中；正则元字符被转义；500 条时编译与匹配一次 < 5 ms |
| `tests/unit/translator.test.ts` | 增加：无命中时请求体与现状逐字相同；命中时系统提示词含规则说明、用户消息含转义后的 `<glossary>`；术语内容中的 `<`、`&` 被转义；`glossaryMissed` 计算 |

### 步骤 3：存储与业务服务（AC1、AC3、AC6、AC17、AC19、FR-013、FR-041、FR-052）

| 文件 | 改动 |
| --- | --- |
| `package.json`、`package-lock.json` | 生产依赖增加 `@azure/storage-blob`（^12，安装时的最新 12.x） |
| `src/server/config.ts` | `AppConfig.glossary = { endpointHost, account, container, auth }`；读取 `AIDH_DEP_GLOSSARY_STORE_ENDPOINT`（必填，`HOST_PATTERN`）、`_ACCOUNT`（必填，`^[a-z0-9]{3,24}$`）、`_CONTAINER`（必填，`^[a-z0-9](?!.*--)[a-z0-9-]{1,61}[a-z0-9]$`）、`_AUTH_MODE` / `_KEY`（沿用 `auth()`）；不合格时与现有变量一样进 `ConfigError.problems`（只有变量名） |
| `src/server/auth/azureAuth.ts` | 导出 `sharedDefaultCredential()`（现有 `defaultCredential` 改名导出，供 Blob SDK 使用同一个实例）；`COGNITIVE_SERVICES_SCOPE` 等现有行为不变 |
| `src/server/glossary/store.ts`（新增） | §2.8；SDK 选项 `retryOptions: { maxTries: 2 }`，每次调用传 `abortSignal` |
| `src/server/glossary/service.ts`（新增） | §2.9；互斥锁（简单的 Promise 链）+ 最多 3 次冲突重试（TD-1004）；`matchFor` 内 1.5 秒超时、`isChineseSource` 时直接返回空命中（TD-1008） |
| `src/server/logger.ts` | §3.3 |
| `tests/unit/glossaryService.test.ts`（新增） | 用内存实现的 `GlossaryStore`（单元层替身，带 etag 语义）：增删改与规则顺序；修改时与自己原文只差大小写不算重复；已删除条目的修改与删除返回 `term_not_found` 与最新 `terms`；第 500 条可加、第 501 条 `glossary_full`、满时仍可修改与删除；条件写冲突时重读重试、3 次后报错；存储失败时不改变内容；`matchFor` 超时返回 `{ ok: false }` |
| `tests/unit/config.test.ts`、`tests/unit/logger.test.ts` | 新变量的必填与格式；新字段与 `glossary-store` 枚举；术语样本字符串不会出现在任何输出中 |
| `tests/integration/glossaryStore.int.test.ts`（新增） | 真实 dev 实例，每个用例用独立 blob 名 `it-<uuid>.json`，结束时删除：不存在时为空；写入后用**新的 store 实例**读到同样内容（模拟服务重启，AC6）；两个 service 实例并发各新增 20 条后共 40 条（ETag，TD-1004）；实例 A 写入后实例 B 的下一次 `read` 立即看到（TD-1005，AC7 多实例情形）；304 条件读取返回缓存；两种认证方式中按注入的 `AIDH_DEP_GLOSSARY_STORE_AUTH_MODE` 运行 |

### 步骤 4：接口（AC1～AC3、AC12、AC17、AC19、FR-050、FR-052）

| 文件 | 改动 |
| --- | --- |
| `src/server/http/glossaryRoutes.ts`（新增） | §2.2～§2.5 的四个路由、Schema、`isSameOriginRead`（TD-1017）、两个限流器（TD-1016）、`GlossaryStoreError` → 502 并记 `upstream_error` |
| `src/server/http/app.ts` | `AppDeps.glossary: GlossaryService`；`RateLimits` 增加 `glossaryReadPerMinute: 600`、`glossaryWritePerMinute: 1200`；注册术语表路由；`/api/translations` 在开始翻译前调用 `glossary.matchFor`，把命中传给 `translator.translate`，在 `translation_completed` 上记 `glossaryTerms` / `glossaryMissed`；取不到时按 TD-1006 记 `upstream_error` 后照常翻译 |
| `src/server/main.ts` | 组装 `createBlobGlossaryStore` 与 `createGlossaryService` 传给 `buildApp` |
| `tests/support/realApp.ts` | 组装真实 glossary service；新增可选参数 `glossaryBlobName`，集成测试用独立 blob 名，不碰真实术语表 |
| `tests/unit/app.test.ts` | 四个路由的成功、全部错误码、Schema（多余字段、非字符串、超过 400 码点）、同源（GET 只有 `Sec-Fetch-Site: same-origin` 时通过、跨站 403、POST 无 Origin 403）、限流 429、存储失败 502；`/api/translations` 在术语表读取失败时仍返回译文、日志无术语内容（AC10） |

### 步骤 5：识别提示词（AC11、FR-030～FR-032、A-8）

| 文件 | 改动 |
| --- | --- |
| `src/web/glossaryClient.ts`（新增） | `fetchGlossary(signal)`、`createTerm`、`updateTerm`、`deleteTerm`：`fetch` 同源、`cache: 'no-store'`；返回判别联合 `{ kind: 'ok', terms, term? } \| { kind: 'invalid', problems } \| { kind: 'duplicate', conflictId, terms } \| { kind: 'full', terms } \| { kind: 'not-found', terms } \| { kind: 'unavailable' }`（网络错误、5xx、429、无法解析都归为 `unavailable`） |
| `src/web/recognition.ts` | `createRecognitionSession(stream, token, handlers, phrases: readonly string[] = [])`，按 TD-1011 加入 `PhraseListGrammar` |
| `src/web/main.ts` | 开始流程：取得采集后，`Promise.all([fetchSpeechToken(...), phrasesForStart()])`；`phrasesForStart` 3 秒超时、任何失败返回 `[]`（实现时放在 `glossaryClient.ts`，便于单元测试）；把 `phrases` 传给 `createRecognitionSession`。不改采集的同步发起、令牌刷新与其他流程 |
| `tests/unit/recognition.test.ts` | 假 SDK 记录 `PhraseListGrammar.fromRecognizer` / `addPhrase`：非空时逐条加入且早于 `startContinuousRecognitionAsync`；为空时不调用 |
| `tests/unit/glossaryClient.test.ts`（新增） | 各状态码到结果的映射；网络失败为 `unavailable` |
| `tests/integration/speechPhraseList.int.test.ts`（新增） | 验证 H2（§9.1）：与浏览器相同的识别配置（universal/v2 + 连续语言识别）加短语列表后，对 `glossary` 素材的识别不出现取消、有识别结果；并记录短语列表实际随哪条 `speech.context` 消息发送、位于哪个 JSON 路径（写进实现报告，供端到端断言使用） |

### 步骤 6：术语表界面（AC1～AC3、AC12～AC14、AC17～AC19、FR-001～FR-015、LF-001～LF-010）

| 文件 | 改动 |
| --- | --- |
| `src/web/index.html` | 顶栏在 `.pip-control` 与 `#guide-open` 之间加入 `<button id="glossary-button" type="button" aria-expanded="false" aria-controls="glossary-panel">术语表</button>`（不带原型中的“新”标记，那是原型标注，LF-001 未要求）；`<main>` 之后加入 `<aside id="glossary-panel" class="glossary-panel" aria-labelledby="glossary-title" hidden>`（结构见 §6.2）、`<dialog id="glossary-delete">`、`<dialog id="glossary-discard">` |
| `src/web/messages.ts` | `GLOSSARY_MESSAGES`：全部面板文案，逐字取自原型第 2 轮（`index.html`、`proto.js`），见 §6.3 |
| `src/web/glossaryModel.ts`（新增，纯函数） | 排序（TD-1014）、查找过滤、条数文字、就地错误文字（`checkTermInput` + 本地重复检查）、保存后提示文字（含“正在听”时追加句）、“有未保存修改”判断 |
| `src/web/glossaryPanel.ts`（新增，DOM） | 面板控制器：打开（读取）、刷新、重试、查找、新增 / 修改行内编辑（同一时间只编辑一行；编辑时“新增术语”不可用，与原型相同）、保存、删除确认、关闭与放弃确认、Esc 关闭（与点关闭相同）、提示条（5 秒后隐藏）；按 409 / 404 的 `terms` 重绘并给出对应提示；只用 `textContent` / `value`（TD-1018）。构造参数 `isListening: () => boolean`（`state === 'running'`）用于 FR-012 的追加提示 |
| `src/web/main.ts` | 创建 `GlossaryPanel`；面板与运行状态互不影响（FR-001）：不调用 `setState`、不碰 `run` |
| `src/web/styles.css` | 面板、表格、行内编辑、计数、提示条、确认框样式（TD-1013）；`#glossary-button` 使用顶栏控件的统一高度、圆角与字号变量（`--control-h` 等），≤ 640 px 时与其他顶栏按钮一样缩小 |
| `tests/unit/glossaryModel.test.ts`（新增） | 排序 `apollo, Helix, Zephyr`、数字与汉字开头的位置；查找大小写；计数文字（含“找到 N 条，”与已达上限说明）；各条错误文字；保存后提示在正在听时多一句 |
| `tests/e2e/topbar.spec.ts` | `TOPBAR_ITEMS` 与 `UNIFORM_CONTROLS` 加入 `#glossary-button`，原有断言（宽屏 1 行、约 480 px 宽最多 2 行、控件高度一致）不变（FR-015）。这是把新控件纳入同样的检查，不放宽任何断言 |

### 步骤 7：端到端用例与测试素材（全部 AC，见 §7）

| 文件 | 改动 |
| --- | --- |
| `tests/fixtures/sentences.en.json` | 新增句子集 `glossary`（6 句英语，每句含“Apollo”一次，第 3、5 句另含“Kubernetes”，第 4 句含“Helixa”；句间停顿 4 秒），新增集 `glossary-short`（2 句，含“Apollo”） |
| `tests/support/tts.ts` | `EnglishSetName` 增加上述两个集合名，支持按集合指定句间停顿 |
| `tests/e2e/fixtures.ts` | worker 级 `server` 夹具：环境变量 `AIDH_SERVICE_WEB_URL` 存在时直接使用该地址（`remote: true`，`readLog` / `readTestLog` 返回空串），否则沿用现有做法启动本地构建产物。（实现时调整：辅助函数 `glossaryApi(baseURL)`、`openGlossary(page)`、`glossaryPanel(page)` 等放在新文件 `tests/e2e/glossaryHelpers.ts`。） |
| `tests/e2e/globalSetup.ts` | 远程模式（有 `AIDH_SERVICE_WEB_URL`）不检查 `dist/`；~~只合成本次需要的素材集~~（验收退回意见调整：远程模式同样合成全部素材集，供既有用例在测试环境运行） |
| `tests/e2e/glossary*.spec.ts`（新增） | §7.3 的 GL-01～GL-13 |
| `playwright.functional.config.ts`（新增） | 与 `playwright.config.ts` 相同的浏览器与超时设置，~~`testMatch: 'glossary*.spec.ts'`~~ `testMatch: '**/*.spec.ts'`（验收退回意见调整：覆盖 `tests/e2e` 下全部用例），供 `functionalTests` 对着测试环境运行 |
| `package.json` | 脚本 `"test:functional": "xvfb-run -a --server-args=\"-screen 0 1920x1080x24\" playwright test -c playwright.functional.config.ts"`；`test:e2e` 不变（本地全量，含新用例） |

### 步骤 8：收尾

- `README.md`：在依赖与环境变量部分补充 `AIDH_DEP_GLOSSARY_STORE_*` 与 `npm run test:functional`（只写事实，不写任何取值）。
- 实现报告 `reports/implementation.md`：进度、实现中自定的事项（面板焦点位置、提示条时长、加载中显示等辅助显示，规格“辅助显示”要求列出）、H1～H3 的验证结果、冒烟用例更新（本次不改老功能，预计无更新）。

已由本计划写出、实现中**不改**的文件：`docs/dependencies.json`、`docs/deployment.json`、`infra/glossary-store/main.tf`、`infra/probes/glossary-store.sh`、`.ai-delivery/features/010-v1/runtime/deployment.json`。实现中如确需改动，提交已做的改动后以 `replan` 结束（`runtime/dependency-declaration.md`）。

不改：`Dockerfile`、`.dockerignore`、`scripts/build.mjs`（新模块由 esbuild 从入口打包，无需改动）、`src/web/captionPipeline.ts`、`captionView.ts`、`captionTranscript.ts`、`mirroredCaptionView.ts`、`pip.ts`、`exportText.ts`、`download.ts`、`preferences.ts`、`guide.ts`（引导 5 条保持不变，规格范围外边界）、`infra/speech/**`、`infra/chat-model/**`、现有探测脚本、现有端到端用例（`topbar.spec.ts` 除上述纳入新按钮外）。

## 5. 依赖与部署声明

### 5.1 依赖（`docs/dependencies.json`，已由本计划写出）

现有 `speech`、`chat-model` 两项不变（沿用现有实例）。新增：

| 项 | 内容 |
| --- | --- |
| `name` / `kind` | `glossary-store` / `azure-storage-blob` |
| 推荐 | `cloud`（理由见 TD-1001）；dev、test 各一个实例（或同一账户的不同容器），test 不与开发共用 |
| `realInstance` | dev `true`、test `true` |
| 接入字段 | `ENDPOINT`（目标，`<account>.blob.core.windows.net:443`）、`ACCOUNT`、`CONTAINER`、`KEY`（机密，仅 `credential` 方式） |
| 注入变量 | `AIDH_DEP_GLOSSARY_STORE_ENDPOINT`、`_ACCOUNT`、`_CONTAINER`、`_KEY`、`_AUTH_MODE`（及平台的 `_KIND`、`_RESOURCE_ID`） |
| IaC | `infra/glossary-store/main.tf`（terraform）：`random_string`、`azurerm_storage_account`（`tags = var.aidh_tags`）、`azurerm_storage_container`（经 `storage_account_id` 在管理面创建）；输出 `resourceId`、`blobHost`、`accountName`、`containerName`、`key`（sensitive）。遵守 T-1～T-11：只用 azurerm 与 random、无 backend / provisioner、只新增、资源组与标签只引用平台变量 |
| 身份访问 | `Storage Blob Data Contributor` → `resourceId`（应用只需读写 blob；不需要管理面权限） |
| 约束 | 无（客户没有对术语表存储提出硬性要求） |
| 探测 | `infra/probes/glossary-store.sh`：bash + `python3`（探测环境可用工具）；可达性 = Blob 端点有 HTTPS 应答；已认证 = 按注入的认证方式写入、读回并删除一个临时 blob `aidh-probe-<随机>.txt`；不碰 `glossary.json`，不输出密钥、令牌或内容 |
| 共享 | 说明：每个使用方必须用自己的容器（术语表全系统一份，共用容器即共用术语表）；无隔离脚本 |
| 应用机密 `secrets` | 仍为空 |

### 5.2 部署声明（`docs/deployment.json`，已由本计划写出）

- 仍是一个服务 `web`（构建、端口 8080、`/healthz`、对外暴露不变）；只更新 `description`，加入术语表与 `/api/glossary`。
- 服务出站多一个已声明的依赖地址（`glossary-store` 的 `ENDPOINT`），由平台按依赖声明放行。
- `operations.errorLogRules` 不改（理由见 §3.3）。
- `testIdentities`：不需要。应用没有登录与测试账号（FR-050），造数通过公开接口进行，不需要造数令牌。
- 健康检查不依赖存储：存储暂时不可用时页面与字幕照常（规格“错误与恢复”），只有术语表的读写返回 502。

### 5.3 开发者命令（`.ai-delivery/features/010-v1/runtime/deployment.json`，已由本计划写出）

| 类别 | 命令 | 全量一次的大致用时 |
| --- | --- | --- |
| setup | `npm ci` | 约 1 分钟 |
| `staticAnalysis` | `npm run lint`、`npm run typecheck` | 约 40 秒 |
| `build` | `npm run build` | 约 10 秒 |
| `developerTests` | `npm test`（单元，含本次新增约 8 个文件） | 约 40 秒 |
| `integrationTests` | `npm run test:integration`（现有 6 个文件 + `glossaryStore`、`translationGlossary`、`speechPhraseList`） | 约 7 分钟（现有约 5 分钟 + 本次约 2 分钟） |
| `functionalTests` | `npm ci --no-audit --no-fund && PLAYWRIGHT_BROWSERS_PATH="${PLAYWRIGHT_BROWSERS_PATH:-/ms-playwright}" npm run test:functional` | 约 45 分钟（验收退回意见调整：`tests/e2e` 下全部用例，既有用例约 30 分钟 + GL-01～GL-13 约 15 分钟；安装约 1 分钟） |

`functionalTests` 在测试环境的全新检出上运行（没有依赖目录与构建产物），因此命令自己先 `npm ci`；用例从 `AIDH_SERVICE_WEB_URL` 取被测地址，用注入的 `AIDH_DEP_SPEECH_*`（test 实例）合成测试语音。本地开发时的全量端到端仍是现有的 `npm run test:e2e`（先构建、启动本地服务，含新用例），约 40 分钟。（验收退回意见调整：`functionalTests` 改为对着测试环境运行 `tests/e2e` 下的全部用例，既有用例在远程模式下的情况见实现报告“既有端到端用例在测试环境运行”。）

## 6. 可测性约定

现状 §11 已有的约定（Playwright + headed Chromium + Xvfb、假麦克风播放 TTS 合成的 WAV、`INSTRUMENTATION` 字幕时间线与 WebSocket 帧记录、`translationOverride.ts` 的浏览器端故障注入、`workers: 1`）全部沿用。本次新增或改变的：

### 6.1 接口契约的位置

本计划 §2；代码中为 `src/shared/glossary.ts`（类型与常量）与 `src/server/http/glossaryRoutes.ts`（Schema 与状态码）。

### 6.2 关键控件的无障碍角色与可见名称

| 控件 | 角色 | 可访问名称 / 可见文字 | 说明 |
| --- | --- | --- | --- |
| 顶栏入口 | `button` | “术语表” | `aria-expanded` 随面板开关为 `true` / `false`，`aria-controls="glossary-panel"` |
| 面板 | `complementary` | “术语表”（`aria-labelledby` 指向标题 `h2`） | 关闭时 `hidden` |
| 刷新 | `button` | “刷新” | `title` 为“重新读取，查看别人刚做的修改” |
| 关闭 | `button` | “关闭术语表” | 可见文字为“×” |
| 查找 | `searchbox` | “查找术语” | 占位文字“按原文或译法查找”；术语表为空时隐藏 |
| 新增 | `button` | “新增术语” | 可见文字“＋ 新增术语”（“＋”为 `aria-hidden`）；已达 500 条或正在编辑时 `disabled` |
| 条数 | — | 文字“共 N 条（最多 500 条）”，查找时前加“找到 M 条，”，满时后加“。已达上限，不能再新增；请先删除不再使用的术语。” | 元素 `#glossary-count` |
| 列表 | `table` | “术语列表”（`aria-label`） | 列头 `columnheader`：“原文 ↑”（`aria-sort="ascending"`）、“中文译法”、“操作”（仅读屏可见）；每条一行 `row`，行内依次为原文、译法 `cell` |
| 行内操作 | `button` | “修改”、“删除” | 测试以所在 `row` 定位 |
| 编辑：原文 | `textbox` | “外语原文” | 下方计数“x / 100”；不合格时 `aria-invalid="true"`，错误文字经 `aria-describedby` 关联 |
| 编辑：译法 | `textbox` | “希望的中文译法” | 同上 |
| 编辑：保存 / 取消 | `button` | “保存”、“取消” | |
| 编辑说明 | — | 原型中的三句说明（不区分大小写、按完整的词匹配、保留原名的写法） | FR-011 |
| 空状态 | `heading` | “术语表还没有术语” | 下方按钮 `button`“新增第一条术语”（可见文字带“＋”） |
| 读取失败 | `heading` | “术语表读取失败” | 说明“网络或服务暂时不可用。字幕照常翻译，不受影响。”，按钮 `button`“重试” |
| 面板内横幅 | `alert` | 保存失败、删除失败、“已被别人删除”等文字 | |
| 提示条 | `status` | 保存 / 删除 / 刷新的结果文字 | 5 秒后隐藏 |
| 删除确认 | `dialog` | “删除这条术语？” | 内容含“”原文 → 译法“”；按钮“取消”、“删除” |
| 放弃确认 | `dialog` | “放弃未保存的修改？” | 按钮“继续编辑”、“放弃并关闭” |

### 6.3 文案

逐字取自原型第 2 轮（`prototype/index.html` 与 `proto.js` 中的产品文字，不含“已定 Rn”标记、原型控制框与字幕下划线标注）。就地错误：
“请填写原文（不能为空或只有空格）”“原文最多 100 个字符，现在是 N 个”“该原文已存在：“X → Y”（英文字母不区分大小写），同一原文只能有一条”“请填写中文译法（不能为空或只有空格）”“中文译法最多 100 个字符，现在是 N 个”。
提示与横幅：
“已保存“X → Y”。之后新出现的字幕按此译法翻译，已显示的字幕不变。”“已删除“X”。之后的新字幕不再按此译法翻译，已显示的字幕不变。”（正在听时都追加一行“识别提示词从下次点击“开始”起按最新术语表设置。”）、“这条术语已被别人删除，你的修改没有保存。术语表已刷新为最新内容。”“保存失败：网络或服务暂时不可用。填写的内容已保留，请再点“保存”重试。”“删除“X”失败：网络或服务暂时不可用，请重试。”“”X”已被别人删除。术语表已刷新为最新内容。”“已刷新，术语表已是最新内容。”“术语表仍然读取失败，请稍后重试。”
“已达上限”这一原型文案之外，规格要求而原型没有的文字：无。

### 6.4 公开观察点

| 观察什么 | 从哪里读 | 取值 |
| --- | --- | --- |
| 当前术语表 | `GET /api/glossary` 的 `terms`（带 `Origin` 或 `Sec-Fetch-Site: same-origin`） | 条目数组；空表为 `[]` |
| 术语表是否影响某句译文 | `POST /api/translations`（公开接口，现状 §6）对给定文字的 NDJSON 输出；或页面字幕 `li.caption[data-status="final"]` 文字、字幕小窗 `#pip-captions`、导出文件 | 译文中是否含译法 |
| 本次识别会话的识别提示词 | 页面与语音服务之间 WebSocket 上 SDK 发送的 `speech.context` 消息（Playwright `page.on('websocket')` → `framesent`，现有夹具已记录全部帧） | 包含每条原文的短语列表；空表时没有短语列表。具体 JSON 路径由 H2 的集成测试确认后写入实现报告 |
| 面板状态 | §6.2 的角色与文字 | 加载中 / 列表 / 空 / 读取失败 |
| 页面运行状态 | 沿用 `body[data-state]`（现状 §8.1） | 打开、编辑术语表不改变它（FR-001） |

产品有意改变行为的状态只有“术语表内容”，已由 `GET /api/glossary` 公开；不为测试新增端点或开关。

### 6.5 造数与清理

- 入口：公开接口 §2.2～§2.5（请求头带 `Origin: <被测地址>`，满足同源校验）。不需要测试专用入口：500 条上限、空表、“已被别人删除”都能经公开接口造出。
- 术语表全系统只有一份，用例之间按约定隔离：
  - 每个用例只创建自己用到的原文（预留词：`Apollo`、`Helix`、`Kubernetes`、`Zephyr` 与 `GLTEST-` 前缀的条目），开始前删除同名残留，结束时（`afterEach`，失败也执行）删除自己创建的条目。
  - 需要空表的用例（GL-01）先读取并备份整份术语表、逐条删除、断言后按备份逐条恢复（恢复后 id 会变，内容相同）；需要 500 条的用例（GL-04）只补足到 500，结束时删除自己补的条目。这两个用例会短时间改变测试环境的共用术语表，只应在测试环境与开发实例上运行。
  - 平台在准备测试环境时串行执行 `functionalTests` 与冒烟，用例之间不并发；`workers: 1`。
- 故障（读取失败、保存失败）只在浏览器端注入：沿用现状 §11 的做法，用 Playwright `page.route('**/api/glossary**', …)` 让请求失败（`route.abort()`），不改服务端。

### 6.6 端到端用例怎么运行

- 对着测试环境：`functionalTests` 命令（§5.3）；被测地址取 `AIDH_SERVICE_WEB_URL`，覆盖 `tests/e2e` 下全部用例（验收退回意见调整）。远程模式下读服务日志的断言（GL-12）跳过；既有用例中读服务日志的断言（captions.spec IQA-009、system.spec IQA-104/105/114/116）按人的决定拆为单独用例，只在本地模式运行、远程模式跳过；isolation.spec IQA-011 按已上线的“导出字幕”更新；ui.spec IQA-119 为既有缺陷（cb184c1 上同样失败），远程模式标为已知失败并跳过（均为人的决定，见实现报告）。
- 本地（编码自测）：`npm run test:e2e`（全量），或 `npm run build && xvfb-run -a --server-args="-screen 0 1920x1080x24" npx playwright test tests/e2e/glossary` 只跑本次用例。

## 7. 怎么证明做对

### 7.1 单元测试（`npm test`）

见 §4 各步骤所列文件：`glossaryRules`、`glossaryMatcher`、`glossaryService`、`glossaryModel`、`glossaryClient`（新增），`translator`、`app`、`config`、`logger`、`recognition`（扩充）。单元层允许用内存替身代替存储；替身不作为任何外部集成的验收证据（宪章“测试与质量”）。

### 7.2 集成测试（`npm run test:integration`，真实 dev 实例）

| 文件 | 证明 | 对应 |
| --- | --- | --- |
| `glossaryStore.int.test.ts` | §4 步骤 3 所列；持久、重启后一致、并发不丢、跨实例立即可见 | AC6、AC7、FR-013、FR-041、TD-1004、TD-1005 |
| `translationGlossary.int.test.ts` | 经 `buildRealApp`（独立 blob 名）的 `/api/translations` 与真实模型：① 12 句（英 6、日 3、韩 3）各含 1～2 个术语，定稿译文都原样含译法（H1）；同句出现两次时两处都是译法；② `apollo`（小写）同样生效；③ “Helixa”句不含 Helix 的译法；④ `Kubernetes → Kubernetes` 时译文含 “Kubernetes” 且仍判定为中文；⑤ 删除术语后同一句不再出现该译法（译法选成模型不会自然译出的词）；⑥ 中文句（`sourceLanguage: zh-CN`）含原文时不出现译法；⑦ 术语表为空时请求体与现状相同（借 `wrapTranslator` 观察）；⑧ 日志中没有任何术语字符串 | AC4、AC8、AC10、AC15、AC16、FR-021、FR-025、FR-027 |
| `speechPhraseList.int.test.ts` | H2：短语列表在 universal/v2 + 连续语言识别下可用；记录 `speech.context` 中短语列表的 JSON 路径 | AC11 |

### 7.3 端到端用例（`tests/e2e/glossary*.spec.ts`，`functionalTests` 对着测试环境运行）

译法一律选模型不会自然译出的词（例如 `Apollo → 日神号`、改为 `日神计划`），使“按术语表翻译”与“模型自己译对”可以区分。

| 编号 | 用例 | 对应 |
| --- | --- | --- |
| GL-01 | 空表：备份并清空 → 打开面板看到“术语表还没有术语”与“新增第一条术语”、无任何条目与示例；点“开始”（假麦克风 `single` 素材），`speech.context` 中没有短语列表、照常出现字幕 → 停止，恢复备份 | AC1、AC11（空表）、FR-004、LF-007 |
| GL-02 | 增改删主路径：新增 `Zephyr → 和风`、`apollo → 日神号`、`Helix → 盘龙` → 列表顺序为 apollo、Helix、Zephyr，条数文字正确；修改 Helix 的译法与原文；删除：先“取消”仍在，再“删除”后消失；每次的提示文字；查找“和”只显示 Zephyr，查找“无此词”显示没有找到的提示；全程不需要登录，`body[data-state]` 不变 | AC1～AC3、AC12、AC13、AC14、FR-002、FR-005、FR-009、FR-012、LF-003～LF-006、LF-009 |
| GL-03 | 保存规则：原文 / 译法为空或只有空格（含全角空格）分别提示；`APOLLO ` 与已有 `Apollo` 重复提示并显示已有条目；修改自己只改大小写可以保存；100 个字符可保存、101 个提示“现在是 101 个”；已填内容保留。再经公开接口直接提交同样的不合规内容，分别得到 `invalid_term` / `duplicate_source`，术语表没有变化 | AC2、AC19、FR-010、FR-052 |
| GL-04 | 上限：经接口补足到 500 条 → 打开面板“新增术语”不可用并显示已达上限说明；接口新增返回 `glossary_full`；仍可修改与删除一条；清理自己补的条目 | AC19、FR-010 第 4 项 |
| GL-05 | 换浏览器一致：上下文 A 新增 / 修改 / 删除；全新浏览器上下文 B（无任何本地存储，等同清除浏览器数据、换一台电脑）打开页面看到相同内容；B 修改后 A 点“刷新”看到 | AC6（浏览器与电脑部分）、AC12、FR-006、FR-041 |
| GL-06 | 别人删除：A 正在修改某条时，B（另一个上下文）删除它；A 点保存 → 提示“这条术语已被别人删除，你的修改没有保存……”，列表已不含该条；A 删除一条已被 B 删除的条目 → 对应提示；A、B 先后修改同一条，以后保存的为准 | AC17、FR-013 |
| GL-07 | 放弃确认：编辑中点关闭 → 出现“放弃未保存的修改？”，“继续编辑”后内容仍在；再关闭选“放弃并关闭” → 面板关闭，术语表无变化；未改动时直接关闭不询问；Esc 与关闭按钮行为相同 | AC18、FR-014、LF-010 |
| GL-08 | 公开翻译接口：对测试环境 `POST /api/translations` 发送固定文字，覆盖 Apollo（含两次出现、小写）、Helixa、Kubernetes、删除后、中文句 | AC4、AC8、AC15、AC16、FR-021、FR-025 |
| GL-08b | 公开翻译接口：拉丁字母原文紧接日文 / 韩文字符（“Apolloの”“はApolloを”“Apollo는”）时按术语表翻（核验反馈修复时补充） | AC4、FR-025 |
| GL-09 | 正在听时修改（主路径）：术语 `Apollo → 日神号`；点“开始”（`glossary` 素材），`speech.context` 的短语列表含 `Apollo`；前两句定稿含“日神号”；在同一页面打开面板把译法改为“日神计划”并保存（提示含“识别提示词从下次……”），不停止；保存之后才出现的句子定稿含“日神计划”，保存前已显示的定稿仍为“日神号”；字幕小窗中同一句文字与主页面相同；停止后导出文件中各行文字与主页面定稿相同；再次“开始”时短语列表为当时的全部原文 | AC4、AC5、AC9、AC11、FR-022～FR-024、FR-026、FR-031 |
| GL-10 | 别人修改、我正在听：上下文 B 正在听（`glossary` 素材）；上下文 A 把 Apollo 的译法改掉；B 不刷新、不重开，之后的新定稿用新译法；之后 A 删除 Apollo，B 之后的定稿不再出现该译法 | AC7、AC8、FR-023 |
| GL-11 | 布局：1366×768 与 1920×1080 顶栏 1 行、480 宽最多 2 行（含“术语表”按钮）；1366 宽打开面板时面板在右侧、字幕区仍可见且两者不重叠超过面板宽度；480 宽面板完整在视口内、无横向滚动。（实现时调整：“按术语翻译的字幕没有标记”（LF-011）的断言放在 GL-09，那里有按术语翻译的真实字幕。） | FR-015、LF-001、LF-002、LF-011 |
| GL-12 | 日志不含术语（仅本地模式，远程跳过）：GL-02、GL-09 的术语字符串都不出现在服务日志中 | AC10 |
| GL-13 | 读取与保存失败：浏览器端让 `/api/glossary` 失败 → 面板显示“术语表读取失败”与“重试”，点“重试”仍失败时提示“仍然读取失败”，恢复后点“重试”显示列表；让一次保存失败 → 提示保存失败、已填内容保留，再点保存成功；读取失败期间字幕照常（开始后出现定稿字幕） | 规格“错误与恢复”、LF-008 |

### 7.4 验收标准覆盖

| AC | 开发者测试 | 端到端（测试环境） | 测试环境中不能直接验证的部分 |
| --- | --- | --- | --- |
| AC1 | glossaryModel | GL-01、GL-02 | — |
| AC2 | glossaryRules、glossaryService、app | GL-02、GL-03 | — |
| AC3 | glossaryService | GL-02 | — |
| AC4 | glossaryMatcher、translator、translationGlossary | GL-08、GL-08b、GL-09 | — |
| AC5 | glossaryStore（跨实例立即可见） | GL-09 | — |
| AC6 | glossaryStore（新实例读到同样内容） | GL-05 | “服务重启后”：测试环境中无法从公开入口重启服务，由集成测试证明（新的存储实例读取同一文档），核验时可作为 `test-gap` |
| AC7 | glossaryStore | GL-10 | — |
| AC8 | translationGlossary | GL-08、GL-10 | — |
| AC9 | — | GL-09 | — |
| AC10 | logger、app、translationGlossary | GL-12（本地） | 测试环境的服务日志不经公开入口提供，由开发者测试与本地端到端证明，核验时可作为 `test-gap` |
| AC11 | recognition、speechPhraseList | GL-01、GL-09 | 识别准确率不作为条件 |
| AC12 | app（无任何认证头） | GL-02、GL-05 | — |
| AC13 | — | GL-02 | — |
| AC14 | glossaryModel | GL-02 | — |
| AC15 | glossaryMatcher、translationGlossary | GL-08 | — |
| AC16 | translationGlossary | GL-08 | — |
| AC17 | glossaryService | GL-06 | — |
| AC18 | glossaryModel | GL-07 | — |
| AC19 | glossaryRules、glossaryService、app | GL-03、GL-04 | — |
| LF-001～LF-011 | — | GL-01、GL-02、GL-07、GL-11、GL-13 | — |

## 8. 宪章对照

| 条款 | 本次做法 |
| --- | --- |
| 保持已批准的业务意图和范围 | 只做规格 FR-001～FR-052；导出、小窗、引导、字幕显示设置不改；不做导入导出、多份术语表、历史、访问限制 |
| 最简单的架构 | 一个 blob 文档 + 条件读写；不加数据库、消息、推送通道；对外翻译接口不变 |
| 凭据保留在服务端，支持时用 managed identity | 存储凭据只在服务端；推荐 `platform-identity`（TD-1002） |
| 验证输入、least privilege、不记录 secret 与客户内容 | 服务端统一执行保存规则（§2.6）；身份只授 Blob 数据读写角色；日志只加数字字段（§3.3） |
| 每项用户可见能力有可独立执行的验收场景 | §7.3 每条用例自造自清、可单独运行 |
| 外部集成针对真实测试服务 | 存储、模型、语音的集成与端到端都走真实实例；内存替身只在单元层 |

## 9. 风险、待验证假设与规格问题

### 9.1 待验证假设（实现中验证；附验证失败时的后备做法）

| 编号 | 假设 | 怎么验证 | 失败时的后备做法 |
| --- | --- | --- | --- |
| H1 | `gpt-5.1`（`reasoning_effort: none`）在提示词中给出命中术语对时，定稿译文能原样写出译法（含英文译法） | `translationGlossary.int.test.ts` ①～⑤（12 句以上，全部通过才算成立）；上线后 `glossaryMissed` 字段持续观察 | 改用**占位替换**：服务端把命中的原文在送给模型的文字中替换为占位符 `⟦T1⟧`…，提示词要求原样保留占位符，流式输出时在服务端缓冲跨分片的占位符并替换为译法后再发给浏览器；对外契约与产品行为不变。仍不能满足 AC4 时以 `asks`（technical）提出 |
| H2 | Speech SDK 1.53 的 `PhraseListGrammar` 在 universal/v2 端点 + 连续语言识别（Continuous LID）下被服务接受，不导致会话取消 | `speechPhraseList.int.test.ts` | 若服务拒绝或取消会话：开始流程不加短语列表（保证识别与字幕不受影响，FR-027 优先），提交已做的改动后以 `asks`（technical，decide）提出：AC11 在当前识别配置下无法满足，选项为“放弃识别提示词”或“改变识别配置（例如不用连续语言识别）——会改变现有行为，需产品负责人决定” |
| H3 | SDK 把短语列表放在 WebSocket `speech.context` 消息中发送，端到端可从帧中读出 | 同上，记录 JSON 路径 | 若帧中读不到：GL-01 / GL-09 的识别提示词断言改为在页面初始化脚本中包装 `PhraseListGrammar.prototype.addPhrase` 记录调用（只在测试中），实现报告说明 |
| H4 | 测试环境的出站网络放行 `glossary-store` 的 `ENDPOINT`，服务能以注入的认证方式访问 | 第 6 步探测；第 8 步部署后的 GL-02 | 属依赖问题，按 `runtime/dependency-declaration.md` 以 `asks`（technical）提出，不写替身 |
| H5 | 平台预装的 azurerm 版本 ≥ 4.9（`azurerm_storage_container.storage_account_id` 需要） | 平台交接时的静态预检与 `terraform plan` | 预装版本更低时改用 `storage_account_name`（需要创建身份有数据面访问），属 IaC 改动，按规则 `replan` |

### 9.2 风险

| 风险 | 影响 | 处理 |
| --- | --- | --- |
| 每个翻译请求多一次存储条件读取（TD-1005） | 翻译首字延迟增加一次同区域往返（通常 < 30 ms）；存储慢时最多 1.5 秒后不带术语翻译 | 并发读取合并；`translation_completed` 的 `ttfbMs` 可观察；规格没有时延要求（“性能、可靠性”无额外要求） |
| GL-01、GL-04 会短时改变测试环境共用的术语表 | 若此时有人在测试环境手工使用，可能看到术语暂时消失或多出 `GLTEST-` 条目 | 用例结束恢复；平台串行执行；依赖建议 test 实例不与开发共用（§5.1） |
| 端到端依赖真实语音识别：术语词可能被识别成别的写法（如 “Apollo” 识别为 “a pollo”） | GL-09 / GL-10 偶发失败 | 素材选常见、发音清楚的词；断言只针对含术语的句子（以译文中出现过的旧 / 新译法判断）；平台失败自动重跑一次；翻译语义另由 GL-08 以固定文字确定性地验证 |
| 新增顶栏按钮可能使约 480 px 宽时顶栏超过 2 行（FR-015） | `topbar.spec.ts` / GL-11 失败 | 第 9 号 Feature 的实验 E-1 已证明在顶栏加一个四字按钮时 1366 宽 1 行、480 宽 2 行仍满足（`.ai-delivery/features/009-v1/design.md` U-1），“术语表”为三字；若仍超出，≤ 640 px 时按钮与“使用引导”一样只缩小内边距，不改可访问名称 |
| `@azure/storage-blob` 增加生产镜像体积 | 镜像略大 | 可接受；Dockerfile 不变 |

### 9.3 规格中需要技术负责人知悉的问题（不阻断，按下列做法实现；如不同意可在批准时退回规格）

1. **韩语的“整词”**（FR-021 第 2 项、A-7）：韩语以空格分词，但助词直接黏在名词后（如“아폴로는”）。若按空格判断整词，韩语发言中的韩文原文几乎永远不会命中。A-7 只举了汉字、日文假名为例。本计划把谚文与汉字、假名同样按连续相同文字匹配（TD-1007），拉丁字母等其他文字按整词。这只影响原文本身是韩文的术语。
2. **译法中含日文假名或韩文**（FR-011）：规格允许译法含英文，没有提到假名或谚文。现有规则“字幕只显示中文”（现状 §8.2、`containsForbiddenScript`）会把含假名或谚文的译文判为非中文，最终显示“（此句未能翻译成中文）”。本计划不新增保存限制（不改变已确认的保存规则），按现有规则处理；需要时可另行增加保存规则。
3. **窄屏时的 LF-002**：约 480 px 宽时面板占满宽度（与原型 `proto.css` 窄屏规则一致），此时字幕区被面板遮住，“字幕区仍在页面上可见”只在较宽的窗口成立。关闭面板即恢复，识别与字幕不中断（FR-001）。

## 10. 拆分建议

不拆分。改动集中在一个服务（服务端约 5 个新模块、浏览器端约 4 个新模块）与一个新依赖；各部分互相依赖（界面要用接口，翻译要用同一份存储），拆开后前一个交付没有完整可验收的用户价值。若技术负责人仍希望拆分，可拆为：① 术语表的保存与界面（步骤 1、3、4、6，AC1～AC3、AC6、AC12～AC14、AC17～AC19）；② 按术语表翻译与识别提示词（步骤 2、5，AC4、AC5、AC7～AC11、AC15、AC16），② 依赖 ①。
