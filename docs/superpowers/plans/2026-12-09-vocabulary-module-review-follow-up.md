# 背单词模块审查后续整改 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal** 在离开拼写框时确认重匹配，统一例句配对和键盘焦点，并补齐双入口验收及独立维护项。

**Architecture** 行编辑弹窗持有候选拼写和编辑草稿，表单接收明确保存后的整行。上传解析和弹窗修正共用原始文本配对函数。浏览器通过公开词书接口和页面验证落库结果，学习规则提取继续由现有事务入口编排。

**Tech Stack** Node.js 24.x、npm 11.x、Next.js、React、TypeScript、Prisma、SQLite、Node test runner、Chromium DevTools Protocol。

**Spec** [模块审查的整改范围和顺序](../../vocabulary-module-code-review.md#编写下一轮修改计划) · [上传审查及复核](../../custom-wordbook-upload-code-review.md) · [上传产品规则](../../custom-wordbook-upload-revision.md#预览修改与保存) · [已有 XLSX 整改计划](./2026-12-09-custom-wordbook-upload-review.md#任务-3共用上传和行编辑的例句分组) · [主题约定](../../vocabulary-demo-theme.md) · [学习设计](../../vocabulary-demo-design.md)

## Global Constraints

- 默认路径和 `/vocabulary` 均须可用。保留公开入口、请求和响应字段及数据库 schema。
- 保留原版三张工作表、七列表头和模板网址。每单元最多 300 词，拼写最多 50 字符，Excel 默认 2,097,152 字节，确认请求默认 4,194,304 字节。
- 保留跨单元同内容复用词条、同单元同拼写不同内容可分别保存、服务端原始行归属校验、确认事务、同稿重试和改稿 `409`。
- 保留已有词书和历史题快照、学习及复习规则、事务与并发控制。已有计划任务 1、2 作为回归基线。
- 以当前工作树为执行基线。`a2ec402` 是审查起点。执行前记录 `git status --short`、`git diff --cached --stat` 和 `npm run verify:08` 各阶段结果。逐项核对差异，提交时只暂存本项获授权的改动。

## Review Focus

- 从拼写框直接点保存可能同时触发失焦和提交。任务 1 用真实鼠标检查一次请求及独立保存。
- 失败后再次离开拼写框可能误触发重复请求。任务 1 检查保留原拼写和候选值，由「重试匹配」发起第二次请求。
- 只有译文或译文组数不足时，原始文本仍能修正。任务 2 同时锁定原始行号和修正后的配对。
- 表格在窄视口可能裁切焦点描边。任务 3 检查描边空间、真实横向滚动及 Tab 离开。
- 复习答错后跨学习日才通过。任务 5 检查保留首次学习日期，并以实际通过日重新开始排期。

---

## 任务与依赖

| 任务 | 审查条目及来源 | 阻塞项 | 可独立验收的结果 |
| --- | --- | --- | --- |
| 1. 离开拼写框时提示重匹配 | 第 1、5 项，原任务 4 的重匹配验收 | 无 | 双入口取消、首次 503、重试并保留预览、原始行与单元标识建书 |
| 2. 统一例句和译文分组 | 第 2 项，原任务 3 | 无 | 三种换行符在上传及弹窗修正后得到同样的配对 |
| 3. 补齐键盘焦点 | 第 3 项，原任务 5 | 任务 1（弹窗最终复验） | 五类控件都能以真实 Tab 验收，表格可横向滚动并离开 |
| 4. 独立验证模板下载 | 第 4、6 项，原任务 4 的模板验收及脚本收尾 | 无 | 两个实际下载均与原版一致，下载件可上传建书，公开接口可核对共享词条与双语释义 |
| 5. 提取学习计算规则 | 第 7 项 | 无 | 新词抽样、判题和复习排期行为可独立验证 |
| 6. 收拢确认草稿字段 | 第 8 项，原任务 6 | 无 | 旧指纹兼容，逐字段改稿冲突，同稿并发只建一本 |
| 7. 使用词书查询具名选项 | 第 9 项，原任务 7 | 无 | 详情页和公开 API 的筛选、字段及分页契约一致 |

优先做任务 1、2。任务 3 的样式与其他控件验收可独立开展，弹窗焦点在任务 1 合入后按最终交互复验。任务 4 可独立插入，任务 5–7 单独排期。任务 1、2 共用行编辑文件，任务 1–4 共用验收脚本，合入时核对共享差异并保留各自场景。最终验收覆盖所有纳入本轮交付的改动。

## 文件分工

| 文件 | 本轮职责 |
| --- | --- |
| `app/books/import/xlsx/row-editor.tsx`、`app/books/import/xlsx/xlsx-preview-form.tsx` | 行编辑交互与确认草稿投影 |
| 新建 `lib/xlsx-examples.ts`、修改 `lib/xlsx-preview.ts` | 原始例句配对和上传调用 |
| `app/books/import/import.module.css`、`app/globals.css` | 导入控件及手录控件的局部焦点样式 |
| `scripts/verify-xlsx-acceptance-browser.mjs` | 双入口下载、编辑、失败重试、焦点和公开接口验收 |
| 新建 `lib/study-rules.ts`、`tests/study-rules.test.mjs`，修改 `lib/learning.ts`、`lib/review.ts` | 学习纯计算测试及原事务入口接线 |
| `lib/xlsx-preview-contract.ts`、`lib/xlsx-confirm.ts`、`tests/xlsx-preview.test.mjs` | 确认草稿类型、旧指纹兼容和上传配对回归 |
| `lib/books.ts`、`app/books/[id]/page.tsx`、`app/api/books/route.ts`、`tests/unit-memberships.test.mjs` | 词书详情查询选项及行为回归 |

### 任务 1：离开拼写框时提示重匹配

失焦确认和 503 重试已验收。双语释义均空时的行保存校验见下方「任务 1 收尾」。

**文件** `app/books/import/xlsx/row-editor.tsx`、`scripts/verify-xlsx-acceptance-browser.mjs`。复用 `tests/xlsx-fixtures.mjs`、`scripts/verification-browser.mjs` 和现有 `/api/import/xlsx/match`。

**接口** 保留 `RowEditor({ row, endpoint, save, close })`。弹窗内部用 `requestSpellingMatch(spelling: string): Promise<void>` 请求音标和双语解释，`save(row: XlsxPreviewRow): void` 只用于明确保存整行。

- [x] 在浏览器脚本中替换原来从「保存修改」打开确认的断言。使用带旧例句和译文的独立行，先填手工中英文解释，再输入 `predict`。用 CDP `Input.dispatchKeyEvent` 发出真实 Tab，通过 `respondToDialog(false, …)` 取消。断言匹配请求数为 0、拼写框回到上一次已采用的值、手工释义及例句和表格行快照均保留。只改大小写或首尾空格也断言无提示、无请求及内容保留。
- [x] 在同一场景重新输入 `predict`，用 Tab 离开并接受确认。临时包装页面 `window.fetch`，仅拦截当前 basePath 且查询拼写为 `predict` 的首次 `/api/import/xlsx/match`，返回 `503`，其余交给原 fetch。断言请求数为 1、弹窗打开、原拼写和手工释义及旧例句仍在，提示提供重试且保留候选 `predict`，表格整行等于请求前快照。
- [x] 点击弹窗的「重试匹配」，第二次请求交给真实接口。断言请求总数为 2，弹窗内新拼写为 `predict`、中文解释为「预测」，两种音标和英文解释等于该次接口响应，旧例句和译文已清空。断言表格仍等于原快照。补填解释、添加例句和译文，再明确保存，断言同一行只更新一次且展示补填值。记录上传响应与确认请求体，断言 `previewId`、行 `id`、单元 `id` 一致，使用该预览确认并进入新书详情。用 `finally` 恢复 fetch。
- [x] 增加无命中和直接点保存场景。从拼写框用 CDP `Input.dispatchMouseEvent` 真实按下并释放「保存修改」，接受确认后断言只发起一次匹配、弹窗保留、表格未变。用无匹配拼写 `unmatched-preview-word` 断言新拼写保留、四个匹配字段为空、旧例句清空且提示补填解释，手工补齐后明确保存可更新该行。空拼写或超过 50 字符的失焦及保存均不得发匹配请求。保留原任务 2 的 300/301 演示，明确保存补齐的拼写后才断言即时超限。
- [x] 运行 `npm run verify:08`。前置阶段正常时，当前实现应在 Tab 触发确认处失败，记录该断言和路径。
- [x] 将去首尾空格和忽略大小写后的比较移到拼写框失焦，基准为当前弹窗最后一次已采用的拼写。区分输入框候选和已采用拼写。拒绝确认时恢复已采用值，保留其余手工内容。确认后先锁定整行保存并查询。请求失败时恢复原拼写显示、保留其余内容和独立的重试目标；「重试匹配」对该目标再次请求。输入新的候选时清除旧重试状态。
- [x] 成功时一次更新弹窗草稿的拼写、四个匹配字段、例句和译文。无命中显示补填提醒；沿用现有草稿即时诊断和确认校验。用同步状态保护失焦与同一次鼠标提交或 Enter 提交的交界，挂起或待重试的候选不得被整行提交。失败后用户可重试或重新编辑候选。等匹配完成并再次明确保存，调用原 `save` 回调。
- [x] 复跑 `npm run verify:08`，以两个路径均通过新场景、原学习与复习用例为验收条件。获授权提交时可用 `fix: prompt for Excel spelling rematch on blur`。

### 任务 2：统一例句和译文分组

**文件** `lib/xlsx-examples.ts`（新建）、`lib/xlsx-preview.ts`、`app/books/import/xlsx/row-editor.tsx`、`tests/xlsx-preview.test.mjs`、`scripts/verify-xlsx-acceptance-browser.mjs`。

**接口** `pairXlsxExamples(rawExamples: string, rawTranslations: string): XlsxPreviewRow["examples"]`。合法结果为 `{ sentence: string; translation: string }[]`，无法按位置配对时返回 `null`。

- [x] 增加「例句分组跨换行格式一致」用例。对 `"\n"`、`"\r\n"`、`"\r"` 分别构造两组 `First.`、`Second.`，中间一行含空格，配译文 `第一句`、`-`。用 `assert.deepEqual` 比较 `[{ sentence: "First.", translation: "第一句" }, { sentence: "Second.", translation: "" }]`。全空或全 `-` 译文应得到两个空译文。只有一组译文或只有译文时断言 `null`。
- [x] 经公开上传接口验证三种换行的配对和错误反馈。默认路径和 `/vocabulary` 均完成合法样本的真实 HTTP 验收，以及错配反馈和弹窗修正。结果见下方「任务 2 收尾」和「收尾复验」。
- [x] 运行 `node --import tsx --test tests/xlsx-preview.test.mjs`，确认新增测试因共享函数缺失而失败。
- [x] 在浏览器脚本用 `tests/xlsx-fixtures.mjs` 以同样的 XML 写法生成各换行格式的错误行。打开弹窗前，从上传响应断言纯 CR 行的 `rawExamples === "First.\r\rSecond."` 及原始行号，再核对页面配对反馈。弹窗内只修正原始译文，保存后断言两组例句和译文与接口用例相同。已拆分输入框只填译文时，断言空例句仍拦截保存并保留输入。
- [x] 从上传解析提取分组及配对到共享函数，统一换行再分组，保留 `-` 和空译文的等价处理。上传和原始文本修正分支各调用一次。已拆成数组的输入仍逐项裁剪及校验，配对失败保留原文及行号。
- [x] 已复跑 `node --import tsx --test tests/xlsx-preview.test.mjs`、`npm run typecheck` 和 `npm run verify:08`。进程内配对用例、双入口错配上传和弹窗修正均通过。获授权提交时可用 `refactor: share Excel example pairing`。

### 任务 3：补齐五类控件的键盘焦点

**文件** `app/books/import/import.module.css`、`app/books/import/xlsx/xlsx-preview-form.tsx`、`app/globals.css`、`scripts/verify-xlsx-acceptance-browser.mjs`。弹窗焦点最终复验依赖任务 1 合入。

- [x] 在脚本中从页面导航或弹窗打开后用真实 Tab，到达文件输入 `#xlsx-upload`、预览词书名称 `input[name=title]`、滚动表格 `[role=region]`、弹窗里的拼写框和文本框、手录 `input[name=meaningZh]` 和 `input[name=meaningEn]`。对每个目标检查 `document.activeElement`、`:focus-visible`、计算样式 `outlineWidth === "3px"`、`outlineStyle === "solid"`，颜色与 `--color-primary` 的解析值相同。用键盘向表格发 ArrowRight，确认窄视口下 `scrollLeft` 增加且 Tab 可离开；检查描边空间，弹窗验证可通过键盘输入。
- [x] 运行 `npm run verify:08`，预期新增焦点断言能指出现有宽度或颜色差异。可在两条入口的窄视口保留表格焦点截图作描边可见性检查。
- [x] 在导入样式用局部 `:focus-visible` 覆盖文件输入、词书名称、表格容器及弹窗输入和文本框。使用 `3px solid var(--color-primary)`，容器保留 `tabIndex={0}`，确保描边有可见空间。将 `.book-form-fields input:focus-visible` 从 2px 改为 3px，沿用按钮焦点样式。
- [x] 任务 1 合入后复跑 `npm run verify:08`，双入口全部焦点检查及弹窗填写通过。获授权提交时可用 `fix: align wordbook keyboard focus styles`。

### 任务 4：独立校验原版模板下载

**文件** `scripts/verify-xlsx-acceptance-browser.mjs`，基准读取 `docs/新增词表模板.xlsx`。保留浏览器脚本的 `origin workspace database basePath` 参数。

- [x] 用 `Get-FileHash -Algorithm SHA256 -Path 'docs/新增词表模板.xlsx','public/templates/wordbook.xlsx'` 记录两个文件的摘要，预期相同。
- [x] 在脚本从 `new URL("../docs/新增词表模板.xlsx", import.meta.url)` 读期望内容。保留 `Browser.setDownloadBehavior` 和下载链接的 basePath 检查，等待真实下载完成并用 `assert.deepEqual(downloaded, originalTemplate)` 比较。上传临时下载文件，断言三个示例单元并沿用 `hello` 编辑、确认和跨单元复用检查。
- [x] 将下载件建书后的 SQLite 联查改为现有 `GET /api/books?id=…&view=units` 断言。按 `units[].members[].word` 各取一条 `hello`，核对三个单元名称、三个相同词条 ID、每条双语释义等于输入。保留详情页的双语及译文断言，以及通过临时库布置到期复习数据的步骤。
- [x] 运行 `npm run verify:08`，要求两条入口各实际下载、逐字节比对、上传实际下载件并保存三个示例单元。获授权提交时可用 `test: compare Excel downloads with original template`。

### 任务 5：提取学习计算规则

**文件** 新建 `lib/study-rules.ts`、`tests/study-rules.test.mjs`，修改 `lib/learning.ts`、`lib/review.ts`。复用 `lib/shuffle.ts`、`lib/learning-day.ts`。

**接口** 在新模块定义 `sampleNewWords<T extends { id: string }>(words: T[], capacity: number, shuffleWords?: (words: T[]) => T[]): T[]`、`isCorrectStudyAnswer(input: AnswerInput, expectedMeaning: string): boolean`、`nextPassedReview(progress: { stage: number; pendingRetest: boolean }, now: Date): { stage: number; pendingRetest: false; dueOn: string | null }`。现有事务入口签名保持原样。

- [x] 先运行以下行为回归建立基线。涉及 HTTP 的场景以最终双入口隔离运行结果为准。
  ```powershell
  node --import tsx --test tests/first-word.test.mjs tests/session-resume.test.mjs tests/due-review.test.mjs tests/self-assessment.test.mjs tests/study-answer-snapshots.test.mjs
  ```
- [x] 新增 `study-rules.test.mjs`。注入倒序洗牌，断言 `sampleNewWords([{id:"a"},{id:"b"},{id:"c"}], 2, reverse).map(word => word.id)` 得到 `["c", "b"]`，原数组仍为 `["a", "b", "c"]` 且空候选返回空数组。对存储答案「预测」覆盖选择正确、选择错误、自评通过和不通过。固定日期用例执行前将 `VOCAB_LEARNING_TIME_ZONE` 设为 `Asia/Shanghai`，用测试清理钩子恢复原值。对固定时间 `2026-12-09T16:30:00Z` 断言未重测时 stage 从 0–4 推进到 1–5，`dueOn` 依次为 `2026-12-12`、`2026-12-14`、`2026-12-17`、`2026-12-25`、`null`，重测通过回到 stage 0、到期日为 `2026-12-11`。运行 `node --import tsx --test tests/study-rules.test.mjs`，预期因缺少模块失败。
- [x] 在 `activeSession` 先用原查询读取候选，把洗牌与截断交给 `sampleNewWords`，默认使用现有洗牌并对副本操作。保留启用词书过滤、已学排除和活跃组优先读取。复习候选查询及同到期日抽组沿用当前路径。
- [x] 在 `submitLearningAnswer` 完成原快照、选项及揭晓校验后调用 `isCorrectStudyAnswer`。保留重复提交检查、错题移到队尾、通过时更新进度和写入作答的顺序。
- [x] 在 `reviewProgress` 的通过分支交由 `nextPassedReview` 计算排期。首次学习次日复习及答错时重置 stage、设置待重测并保留旧到期日的写入沿用当前路径。沿用原事务和查询顺序。
- [x] 在 `tests/due-review.test.mjs` 增加或复用跨上海午夜后的重测断言，核对首次学习日期不变，重测通过后的下一次复习为实际通过日次日。复跑纯规则用例、上述行为回归、`npm run typecheck` 和 `npm run verify:12`。核对随机组范围、停用及跨天续做、重复作答、五档复习和答错重测。获授权提交时可用 `refactor: extract vocabulary study rules`。

### 任务 6：收拢确认草稿字段并兼容旧指纹

**文件** `lib/xlsx-preview-contract.ts`、`lib/xlsx-confirm.ts`、`app/books/import/xlsx/xlsx-preview-form.tsx`、`tests/xlsx-preview.test.mjs`。

**接口** `XlsxConfirmDraft` 包含 `previewId`、`title`、`units`，单元保留 `id` 和 `rows`。行用 `Pick<XlsxPreviewRow, "id" | "spelling" | "phoneticUk" | "phoneticUs" | "meaningZh" | "meaningEn" | "examples">` 派生，例句允许空数组及待服务端校验的 `null`。保留 `confirmXlsx(input: unknown, timing?: XlsxTiming)`。

- [x] 扩展「模板确认并发重试只建一本」测试。确认并发只建一本；将原稿各层 JSON 属性重排后断言 `200` 和同一个 `bookId`。分别独立修改标题、拼写、两个音标、两种解释、例句原文和译文，逐项断言 `409`。从临时库取 `confirmedHash`，单独以改动前白名单及顺序和 `createHash("sha256")` 计算参考值，两者必须相等。先运行 `node --import tsx --test tests/xlsx-preview.test.mjs` 建立兼容基线。
- [x] 导出 `XlsxConfirmDraft` 并在客户端显式构造提交字段。将指纹白名单与草稿各层键建立编译期完整性约束，仍用 `JSON.stringify(draft, whitelist)`。白名单顺序为 `title, units, rows, id, spelling, phoneticUk, phoneticUs, meaningZh, meaningEn, examples, sentence, translation`，`previewId` 继续用于查询记录。保留对 unknown 的运行时校验、序列化顺序和 SHA-256。
- [x] 复跑 `node --import tsx --test tests/xlsx-preview.test.mjs` 和 `npm run typecheck`，确认旧哈希及重试测试通过。获授权提交时可用 `refactor: type the Excel confirmation draft`。

### 任务 7：使用词书查询具名选项

**文件** `lib/books.ts`、`app/books/[id]/page.tsx`、`app/api/books/route.ts`、`tests/unit-memberships.test.mjs`。

**接口** `getDemoBook(id: string, page = 1, { ungroupedOnly = false, includeMeanings = false }: { ungroupedOnly?: boolean; includeMeanings?: boolean } = {})`。

- [x] 扩展未分单元分页测试。对同书已导入单元词、手录仅英文词 `manual／by hand` 和已加入且未分组的系统词，断言整书包含三类，未分单元只包含后两类，305 条未分单元旧词仍为 8 页，第 8 页为 25 条。开启 `includeMeanings` 时手录词的 `meaningEn === "by hand"`、`meaningZh === null`；公开 API 默认成员词字段仍为 `id`、`spelling`、`meaning`，而 `view=units` 的单元词包含双语字段。
- [x] 一起迁移签名与两个调用点。详情页传 `{ ungroupedOnly: true, includeMeanings: true }`，API 传 `{ ungroupedOnly: searchParams.get("view") === "ungrouped" }`。用 `rg -n 'getDemoBook\(' app lib tests` 检查调用点。
- [x] 运行 `node --import tsx --test tests/unit-memberships.test.mjs` 和 `npm run typecheck`，确认整书、未分单元、双语、默认字段及分页测试通过，详情展示由最终浏览器验收确认。获授权提交时可用 `refactor: name book detail query options`。

## 回归基线与提交整理

- [x] 已有任务 1 的旧词候选、同语种选择题及历史快照，用 `node --import tsx --test tests/study-answer-snapshots.test.mjs tests/xlsx-study-snapshots.test.mjs tests/bilingual-meanings-upgrade.test.mjs` 回归。独立命令退出 0，通过 10 项，失败 0 项，跳过 0 项。
- [x] 已有任务 2 的缺释义、重复和 300/301 词提示保留在 `tests/xlsx-preview.test.mjs` 和双入口 XLSX 浏览器验收。2026-12-10 两条入口均通过，修正后的草稿沿用原预览确认。
- [x] 用 `git diff -- .scratch/vocabulary-demo/issues/03-due-review.md` 和 `git show --stat 1f6bde2` 核对旧复习记录范围。提交 `fd53414` 单独归档该文档，保留 2026-12-09 的历史验证范围。用 `git show --name-only --format= HEAD` 确认提交仅含该文件。三个 Git 命令均退出 0。复习行为继续由本轮验收覆盖。

## 复核后收尾

按任务 1、任务 2 的顺序落入同一浏览器脚本，最后执行收尾复验。任务 1 修改行保存校验及其浏览器断言。任务 2 扩展上传夹具和响应断言，复用现有的 `exampleLineEndings` 和响应捕获。两项沿用原任务编号。

### 任务 1 收尾：双语释义均空时阻止行保存

**文件** `app/books/import/xlsx/row-editor.tsx` 的 `submit(event: FormEvent)`；`scripts/verify-xlsx-acceptance-browser.mjs` 的无命中场景。验收依据见[预览、修改与保存](../../custom-wordbook-upload-revision.md#预览修改与保存)。

- [x] 在无命中提示出现后、补填释义前，填写英式音标 `/kept/`，将中文解释设为三个空格，英文解释留空。用 `dialogValues()` 保存当前弹窗快照，点击「保存修改」，断言弹窗仍开、快照不变、表格第 5 行仍等于 `originalUnmatched`，匹配请求仍为 `["predict", "predict", "unmatched-preview-word"]`。断言有「请填写中文解释或英文解释。」的行保存反馈。
- [x] 扩展现有仅中文场景。补填「手工补齐」后保存，核对预览第 5 行的拼写、中文释义、音标，并确认英文仍空。重新打开第 5 行，将中文清空、英文填为 `manual definition` 后保存，核对英文落到原行且中文仍空。保留后续原 `previewId`、行 ID、单元 ID 的建书断言。
- [x] 运行 `npm run verify:08`，预期默认入口的 XLSX 浏览器阶段在弹窗保留断言处失败。记录断言和退出码。
- [x] 在 `submit` 完成拼写处理、调用 `save(...)` 之前，检查 `!draft.meaningZh.trim() && !draft.meaningEn.trim()`。命中时通过现有 `setError` 显示上述反馈并返回。提交错误显示期间避免同时显示同义的无命中提醒。沿用现有例句校验和服务端确认校验。
- [x] 复跑 `npm run verify:08`，预期退出 0 并输出 `08 acceptance passed.`。两条入口均通过空释义拦截、单语保存、503 重试和原预览建书。

### 任务 2 收尾：通过真实 HTTP 验证合法的三种换行

**文件** `scripts/verify-xlsx-acceptance-browser.mjs` 的例句配对上传场景。复用 `tests/xlsx-fixtures.mjs` 的 `exampleLineEndings`、`workbook`、`sheet`、`row` 和 `inline`。

- [x] 在现有配对工作簿的 LF、CRLF 和 CR 工作表中各保留第 5 行的错配样本，新增第 6 行合法样本。第 6 行用拼写 `valid-example-word`、中文释义「已填释义」。例句用 `"First." + xml.repeat(2) + "Second."`，译文用 `"第一句" + xml.repeat(2) + "-"`。使用夹具中的 XML 字符引用保留 CR。
- [x] 用现有 `uploadFile(pairingFile)` 向当前 basePath 的 `/api/import/xlsx` 发送工作簿。沿用包裹原始 `fetch` 的响应捕获，核对实际响应为 200。在打开弹窗前，按工作表名和行号找到合法行。对三种格式各验证 `rawExamples === "First." + text.repeat(2) + "Second."`、`rawTranslations === "第一句" + text.repeat(2) + "-"`、`errors` 为空，并断言 `examples` 深度等于下列结果。保留第 5 行原始字段、错配反馈及仅修正译文后保存的检查，将编辑按钮限定到该行。

  ```js
  [
    { sentence: "First.", translation: "第一句" },
    { sentence: "Second.", translation: "" },
  ]
  ```

- [x] 运行 `npm run verify:08`，预期退出 0。记录两条入口的实际上传状态和三种合法响应断言结果，通过后将原任务 2 的公开上传接口验收项打勾。

### 收尾复验

- [x] 运行 `npm run verify:12`，预期退出 0，类型检查、演示重置、双入口全套测试、主流程与 XLSX 浏览器阶段全部通过。核对两条入口各 9 张截图。与收尾后 `verify:08` 的结果一起记录实际执行的入口、阶段、退出码、全套测试通过／失败／跳过数，以及真实 HTTP 场景。两条入口均须完成新增浏览器断言，方可关闭收尾验收。
- [x] 运行 `git diff --check`，预期退出 0。提交按原计划的授权范围整理，共用浏览器脚本只纳入对应任务的差异。

#### 2026-12-10 收尾验收记录

| 命令与阶段 | 入口 | 结果 | 退出码 |
| --- | --- | --- | --- |
| `verify:08` 基线 | `/`、`/vocabulary` | 各 91 通过、0 失败、0 跳过。类型检查、容量边界及浏览器验收通过 | 0 |
| `verify:08` 任务 1 修复前 | `/` | 默认入口回归 91 通过。XLSX 浏览器断言「双语释义均空时弹窗应保留编辑」得到 `null`，复现弹窗误关闭 | 1 |
| `verify:08` 任务 1 修复后 | `/`、`/vocabulary` | 各 91 通过、0 失败、0 跳过。空释义拦截、单独保存中英文释义、503 重试及原预览建书均通过 | 0 |
| `verify:08` 任务 2 完成后 | `/`、`/vocabulary` | 各 91 通过、0 失败、0 跳过。类型检查、容量边界、两套 XLSX 浏览器及旧手录浏览器通过 | 0 |
| `verify:12` 收尾复验 | `/`、`/vocabulary` | 类型检查通过。重置 5 通过、0 失败、0 跳过。每个入口全套回归 91 通过、0 失败、0 跳过，主流程和 XLSX 浏览器均通过 | 0 |
| `git diff --check` | 工作树 | 通过。本轮改动保持未暂存 | 0 |

收尾后的专项与演示复验均记录了实际 `POST /api/import/xlsx` 和 `POST /vocabulary/api/import/xlsx` 返回 200。三个工作表的第 6 行保留 LF、CRLF、CR 原始换行，配对结果一致且无行错误。第 5 行继续验证错配反馈及修正译文后保存。

已核对 `.superpowers/verify-12/2026-12-09T17-36-49-061Z-37736/screenshots` 下的 `root/` 与 `vocabulary/`，每个入口各有 9 张可读取的 PNG。首页、词书、学习和复习截图各有 360×900 与 1440×900 两种尺寸，复习反馈为 1440×900。

收尾原始日志保存在 `.superpowers/sdd/2026-12-09-vocabulary-module-review-follow-up/` 下的 `closeout-baseline.log`、`closeout-task-1-red.log`、`closeout-task-1-green.log`、`closeout-verify08.log` 和 `closeout-verify12.log`。

## 最终验收

以下勾选和执行记录对应 2026-12-10 已执行的验收。复核发现的缺口及复跑结果按「收尾复验」登记。

- [x] 每项验收记录写明实际执行的命令、入口（默认路径 `/`、`/vocabulary` 或独立命令）、阶段、结果及退出码。接口回归记录通过、失败和跳过数，浏览器记录实际执行的场景。受阻或尚未运行的阶段标明原因及待验收范围。
- [x] 运行 `npm run verify:08`，要求退出码 0 及 `08 acceptance passed.`。记录默认路径和 `/vocabulary` 的测试数及浏览器阶段结果，核对下载和上传、匹配和重试、预览编辑删除、重传取消和失败、原标识确认建书、确认重试、单元和未分单元、旧手录词书编辑、学习和到期复习、历史题续做和已学释义编辑。容量阶段核对两个默认字节上限成功及各加 1 字节返回 `413`。
- [x] 运行 `npm run verify:12`，要求退出码 0，`Task 12 acceptance summary` 的类型检查、重置测试、双入口接口回归、双入口主流程及双入口 XLSX 浏览器阶段全部通过。记录测试数和脚本输出的截图目录，两个入口各检查 9 张截图。

以下三项是浏览器启动受阻时的回退步骤。本轮两条完整验收命令均通过，回退未触发。

- [ ] Chrome 或 Edge 启动失败时，设置 `VOCAB_BROWSER_PATH` 指向可运行的 Chromium，再执行两条完整验收命令。若启动仍受阻，独立运行 `npm run typecheck` 和 `npm run verify:08 -- --capacity-only`，分别要求退出码 0，容量阶段同时要求 `08 capacity passed.`。
- [ ] 浏览器受阻时，按已有计划使用以下 PowerShell 命令分别跑两条入口的接口回归。即使第一套失败也跑第二套。每套以实际启动临时 Next 服务和 SQLite、执行公开 HTTP 测试且退出码 0 为准。

  ```powershell
  $xlsxApiRegression = @'
  import { run, withTestServer } from "./scripts/verification-server.mjs";
  import { capacityLimits } from "./scripts/verify-xlsx-capacity.mjs";

  const target = process.argv[2];
  if (target !== "default" && target !== "/vocabulary") {
    throw new Error("Expected default or /vocabulary");
  }
  const basePath = target === "default" ? "" : target;
  const overrides = Object.fromEntries(Object.keys(capacityLimits).map(name => [name, undefined]));
  await withTestServer({ label: "08-api", basePath, overrides }, ({ origin }) => {
    run("08 public regression suite " + target, ["--import", "tsx", "--test", "tests/*.test.mjs"], {
      TEST_ORIGIN: origin,
      VOCAB_BASE_PATH: basePath,
    });
  });
  '@

  $xlsxApiRegression | node --input-type=module - default
  $xlsxApiRegression | node --input-type=module - /vocabulary
  ```

- [ ] 分别记录类型、容量、两套接口回归及重置结果。接口登记退出码、通过数、失败数和跳过数。记录受阻的入口、场景及启动错误，将浏览器标为待验收，待补跑通过后关闭对应验收项。
- [x] 运行 `git diff --check`，逐项对照计划文件和原有工作树差异，用本轮实际输出填写验收记录。

### 2026-12-10 执行记录

三条命令的原始日志保存在 `.superpowers/sdd/2026-12-09-vocabulary-module-review-follow-up/`，文件名分别为 `final-baseline.log`、`final-verify08.log` 和 `final-verify12.log`。

| 执行命令 | 入口 | 阶段 | 结果 | 退出码 |
| --- | --- | --- | --- | --- |
| 回归基线所列 `node --import tsx --test` 命令 | 独立命令 | 旧候选、同语种出题、历史快照及旧库升级 | 10 通过，0 失败，0 跳过 | 0 |
| `npm run verify:08` | `/` | 类型检查及容量 | 类型检查通过。上传 2,097,152 字节和确认 4,194,304 字节均返回 200，各加 1 字节返回 413 | 0 |
| `npm run verify:08` | `/` | 全套回归、XLSX Chromium、旧手录 Chromium | 全套 91 通过，0 失败，0 跳过。两项浏览器验收通过 | 0 |
| `npm run verify:08` | `/vocabulary` | 全套回归、XLSX Chromium | 全套 91 通过，0 失败，0 跳过。浏览器验收通过，整条命令输出 `08 acceptance passed.` | 0 |
| `npm run verify:12` | 独立阶段 | 类型检查、演示重置 | 类型检查通过，重置 5 通过，0 失败，0 跳过 | 0 |
| `npm run verify:12` | `/` | 全套回归、主流程 Chromium、XLSX Chromium | 全套 91 通过，0 失败，0 跳过。两个浏览器阶段通过 | 0 |
| `npm run verify:12` | `/vocabulary` | 全套回归、主流程 Chromium、XLSX Chromium | 全套 91 通过，0 失败，0 跳过。两个浏览器阶段通过，整条命令输出 `Task 12 acceptance summary` | 0 |
| `git diff --check` | 独立命令 | 差异空白检查 | 通过。提交内容单独核对，计划文件也核对了行末空白 | 0 |

`verify:08` 两条入口实际完成原模板下载与逐字节比对、下载件上传建书、失焦重匹配及首次 503 后重试、缺释义和 300/301 词提示、三种换行错配的上传和弹窗修正、预览编辑及删除、重传取消及失败、原标识确认及确认重试、单元和未分单元、键盘焦点和表格滚动、学习与到期复习及释义编辑。历史题续做由全套回归覆盖。默认入口的独立旧手录浏览器阶段也验证了旧释义编辑、学习与复习。

`verify:12` 两条入口实际完成浅蓝主题及移动端、桌面端布局，选词书并搜索加入、跨书共享词条、学习与到期复习，停用词书后续做及下一组抽取，修改释义、移除词条归属及删除词书后继续复习，并各跑一次 XLSX 全流程。

截图目录为 `.superpowers/verify-12/2026-12-09T16-11-13-495Z-39288/screenshots/`。已打开 `root/` 和 `vocabulary/` 的全部 PNG，确认每处各 9 张。首页、词书、学习和复习页面均有 360×900 和 1440×900 两种尺寸，复习反馈为 1440×900。
