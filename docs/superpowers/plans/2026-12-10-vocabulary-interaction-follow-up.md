# 背单词交互调整 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal** 实现词书搜索与创建入口、统一词书详情、简化 Excel 预览，并让新词学习按整组分轮测试和续做。

**Architecture** 词书和 Excel 页面继续使用现有写入接口。新词分轮使用现有学习组、题目与提交记录，额外持久化分轮状态和题序。先通过独立入口验收新流程，再切换默认入口，同时兼容升级前的活跃组。

**Tech Stack** Next.js App Router、React、TypeScript、Prisma、SQLite、Node test runner、Chromium CDP。

**Spec** [确认后的交互需求](../../交互后修改建议.md) · [现有学习设计](../../vocabulary-demo-design.md) · [现有 XLSX 整改与回归](./2026-12-09-vocabulary-module-review-follow-up.md)

## Global Constraints

- `/` 和 `/vocabulary` 均可使用，保持现有可见范围、词书归属、成员权限、详情分页及公开 API 默认字段。系统词可以从自建词书移除归属，释义编辑仍受自建词权限约束。
- 词书详情仍逐项提交。保存并返回只在录入和编辑状态已处理、请求已成功落库后导航。
- 保持 Excel 原模板、三个示例单元、原预览及行归属、失焦重匹配与 503 重试、300 词上限、服务端校验、确认事务和旧指纹兼容。
- 到期复习沿用原抽词、题型、逐题反馈、排期和续做。新词首次通过立即计入已学并安排下一学习日复习。浏览和测试未通过均不记为已学。
- 新词继续从已启用词书抽取未学词，沿用容量、共享词去重、停用仅影响下一组、删除最后一个启用归属时跳过未完成词的规则。演示重置仍限于演示账号。
- 以当前工作树为基线。执行前记录状态和 `verify:08`、`verify:12` 结果。按任务限范围提交已授权差异。

## Review Focus

- 搜索的空白、大小写与所有权边界，见任务 01。
- 正在保存、保存失败和编辑表单取消后的返回，见任务 02。
- 预览移除两列后仍能定位并修正同一原始行，见任务 03。
- 旧接口隔离、丢失作答响应、并发开组、换题及删除归属后的续做，见任务 04。
- 切换默认入口时的旧库活跃组、演示重置及三个浏览器脚本，见任务 05。

---

## 工单拆分与依赖

| 工单 | 阻塞项 | 独立可验收的交付 |
| --- | --- | --- |
| 01 搜索词书与选择创建方式 | 无 | 通过名称找到可见词书，并从同一个创建入口走通手动建书或 Excel 导入 |
| 02 统一详情显示与保存返回 | 无 | 统一四种来源的词条布局，管理词书和词条，保存后安全返回 |
| 03 简化 Excel 导入预览 | 无 | 改名即时可见，错误贴近词条，使用原预览修正后创建词书 |
| 04 新词分轮学习与错词重学 | 无 | 从独立入口完成浏览、测试、错词回学和全对收尾，并恢复各阶段 |
| 05 切换默认学习入口并保留旧组 | 04 | 从首页进入新流程，升级前的活跃组仍可完成，跨词书维护与复习通过回归 |

01–03 和 04 可独立开展。01 与 02 都涉及 `book-form.tsx`，浏览器脚本也有共用场景，合入时先保留两边的断言再复跑对应入口。这些文件重叠不构成业务阻塞。05 合入后进行整体验收，需包含 01–05 的差异。

## 文件分工

- 01 修改 `app/books/page.tsx`、`app/books/book-form.tsx`、`lib/books.ts`，新增 `app/books/create-book-dialog.tsx`。同步调整主流程和 XLSX 浏览器脚本的创建入口。
- 02 修改 `app/books/[id]/page.tsx`、`app/books/book-form.tsx`、`app/books/system-word-search.tsx`、`app/books/book-removal.tsx`、`app/learned/meaning-editor.tsx`、`lib/books.ts`。新增 `app/books/book-detail-controls.tsx` 和详情局部样式 `app/books/book-detail.module.css`。扩展主流程、XLSX 和旧双语释义浏览器验收及 `tests/unit-memberships.test.mjs`。
- 03 修改 `app/books/import/xlsx/xlsx-preview-form.tsx`、`app/books/import/import.module.css` 和 `scripts/verify-xlsx-acceptance-browser.mjs`。
- 04 扩展 `prisma/schema.prisma` 和对应 SQLite 迁移，新增 `lib/learn-rounds.ts`、`lib/learn-rounds-contract.ts`、`app/api/learn/rounds/route.ts`、`app/learn/rounds-card.tsx` 和临时入口 `app/learn/rounds/page.tsx`。在 `lib/learning.ts`、`lib/sessions.ts` 加入旧接口隔离，在 `lib/word-maintenance.ts` 接入分轮维护。复用 `lib/questions.ts`、`lib/study-rules.ts`。新增 `tests/learn-rounds.test.mjs`，扩展主流程浏览器脚本。
- 05 修改 `app/learn/page.tsx` 和旧组续做界面 `app/learn/learning-card.tsx`，收敛 04 的临时入口。扩展 `tests/learn-rounds.test.mjs`、`tests/demo-reset.test.mjs` 并同步迁移三个直接访问 `/learn` 的浏览器脚本。

### 任务 01 搜索词书与选择创建方式

**接口** `listDemoBooks(query?: string)`，空查询保持原有结果。列表页使用 GET 参数 `q`。创建弹窗复用 `BookForm` 的 `action="create"` 和现有 Excel 导入路由。

- [x] 在主流程浏览器脚本先加入搜索和弹窗断言。准备内置 SAT、名为「SAT 手录」的当前账号词书及另一账号的「SAT 私有」。输入 `" sat "` 后按 Enter，断言前两本出现、私有词书和雅思不出现。点击「搜索」再验证同样结果。空查询恢复原列表，无命中显示空结果。点击创建后分别核对 Escape 取消、手动创建进入详情、Excel 进入已有导入页。
- [x] 运行 `npm run verify:12`，预期新增断言先在词书搜索输入不存在处失败。
- [x] 在列表查询的原可见条件上追加标题部分匹配，沿用原排序和预览词条数量。SQLite 验证 ASCII 大小写、中文书名以及 `%`、`_` 字面搜索。将旧创建表单放进选择弹窗的手动方式，弹窗取消后焦点回到创建按钮。
- [x] 更新 `scripts/verify-xlsx-acceptance-browser.mjs`，从词书列表点击「创建词书」，再从弹窗进入「上传 Excel 文档」，保留路径前缀检查和后续下载、上传验收。主流程脚本保留手动建书和进入详情的验收。
- [x] 复跑 `npm run verify:08` 和 `npm run verify:12`，预期两条入口通过搜索、手动建书及弹窗进入 Excel 的完整流程。获授权时仅提交本项。

验收记录：任务 01 的搜索断言先在双路径缺少输入框处失败。评审补测了慢请求期间的弹窗取消和失败后关闭。含任务 02、03 的隔离副本通过 `verify:08`、`verify:12`，每条路径 91 项回归均通过，浏览器验收和截图检查通过。任务 04 正在独立开发。

### 任务 02 统一详情显示与保存返回

**接口** 为详情页增加具名查询选项 `includeWordContent?: boolean`，用于未分单元及内置详情。原 `includeMeanings` 和默认结果保留。详情页局部控制保存状态，`BookForm` 与 `MeaningEditor` 接受可选状态回调或消费详情页局部上下文。

- [x] 在浏览器脚本覆盖内置、导入、仅英文手录和搜索加入的系统词。断言拼写位于音标上方、字号更大且加粗、两种音标同行，释义与例句各占一列，编辑和移除按钮分开且位于右侧。窄屏验证信息可读且操作可触达。验证无双语字段的旧词仍展示原释义，系统词的编辑权限保持原规则。
- [x] 增加「保存并返回」断言。填入未提交词条后点击返回，原地址与输入保留并有提示。保存请求挂起或失败时也不导航，成功后才可返回。打开释义编辑、修改后尝试返回，再分别验证取消后可返回、保存后返回且重新打开可看到新释义。核对状态在名称后、删除与启停同排，取消删除保留词书。
- [x] 补测并行编辑和其他写入。两行都有草稿时取消其中一行，另一行仍阻止返回。系统词搜索输入与查询本身可以离开，添加请求挂起时留在详情，已存在的重复添加响应完成后可返回。启停、移除及删书请求挂起时也阻止额外导航。移除分页最后一项后，仅在成功时沿用现有回退页。复跑已学列表的释义保存、取消和反馈。
- [x] 运行 `npm run verify:08` 和 `npm run verify:12`，预期新增断言在原双列布局或旧返回入口处失败。
- [x] 详情视图在查询中显式选取音标、双语释义及例句，已有单元查询继续使用。按三列展示内容，管理按钮独立布局。按编辑器实例登记草稿，按写入请求登记挂起，状态分别清除。失败后有草稿的表单仍保留草稿，无草稿的管理操作保留错误反馈并解除挂起。共享的 `MeaningEditor` 在已学列表无详情上下文时沿用原交互。保留删除确认、单元归属及分页回退。
- [x] 运行 `node --import tsx --test tests/unit-memberships.test.mjs tests/custom-books.test.mjs tests/edit-and-remove.test.mjs`、`npm run verify:08` 和 `npm run verify:12`。预期公开接口默认字段、40 条分页、共享词条与两条入口的新详情场景通过。获授权时仅提交本项。

### 任务 03 简化 Excel 导入预览

**接口** 复用 `XlsxPreviewForm` 的 `preview.title`、`units`、`row.errors` 和 `validation.rowErrors`。错误行提示与该词条关联，组级超限提示继续在对应单元。

- [x] 在现有 XLSX 浏览器场景断言「解析预览」后显示大标题和「共 3 个单元」，「编辑名称」输入修改后即时更新标题。断言表头不再有「Excel 行号」或「行校验」。从上传响应按单元和原始行号取得原始 `row.id`，用 `data-row-id` 定位主行和对应错误提示。将按首列行号及固定列下标取值的快照改为按行 ID 和明确字段定位。用同一单元内的重复拼写验证仅修正目标行，原始行号继续由响应断言。
- [x] 运行 `npm run verify:08`，预期新增断言在旧名称标签或旧表头处失败。
- [x] 更新预览 JSX 和局部样式。逐条合并原解析和草稿错误，仅在有错误时显示，沿用可聚焦的滚动表格及错误提示。提交内容、原行号、校验和重试沿用现有实现。
- [x] 复跑 `npm run verify:08`，要求双入口成功。修正问题后提示消失，用原 `previewId`、行和单元 ID 创建词书，书名等于编辑结果。已有 503、三种换行、容量与同稿重试仍通过。获授权时仅提交本项。

### 任务 04 新词分轮学习与错词重学

**接口** `POST /api/learn/rounds`。在 `lib/learn-rounds-contract.ts` 定义请求联合类型 `LearnRoundAction`，包含 `resume`、`visit`、`start-test`、`reveal`、`answer`、`self-assess`、`continue`、`next-group`。导航和阶段变更携带 `sessionId`、`round` 和 `revision`，`visit` 另带 `itemId`。作答和揭晓沿用现有题目、提交标识。响应 `LearnRoundState` 按 `empty | study | test | mistakes | complete | legacy` 区分，仅返回当前阶段所需字段。完成或错词页面只由明确的推进请求切换。

**交接 1｜会话生命周期。** `mistakes` 和 `complete` 持久化，分轮组保留 `active: true`，即便最后一题已提交或最后一个待学词被跳过。若还有有效错词，进入 `mistakes`；无有效待学项时进入稳定的 `complete`，跳过项不计为通过。 `continue` 仅用于 `mistakes`。 `next-group` 仅由处于 `complete` 的组接受，在同一个 `inStudyTransaction` 内关闭旧组、按当前词书与容量抽取并记录唯一后继。旧组记录推进结果，包含「无待学词」；并发或重试同一推进只返回已记录的新组当前状态或同一空结果。若记录的后继已经结束，返回 409 并要求重新读取当前状态，避免旧请求再抽一组。

**交接 2｜接口隔离。** 以会话是否关联分轮状态区分组类型，并在读题、揭晓、判题、重放成功提交和结束组之前校验账号、组类型及业务归属。旧 `/api/learn` 的 `start` 遇到活跃分轮组返回 409；`reveal`、`answer` 和 `self-assess` 指向任何分轮组时均返回 409，包括成功提交的重放。旧 `/api/sessions` 的 LEARN `end` 指向分轮组时返回 409。「请刷新后继续学习」作为冲突反馈，响应不带题目解析。旧组仍由原接口推进，分轮 `resume` 对旧活跃组返回 `legacy`，其他分轮动作指向旧组时拒绝。REVIEW 行为沿用原逻辑。

**交接 3｜维护与续做。** 每次翻卡、开始测试、揭晓、提交、进入错词学习及开启下一组均在服务端事务提交后更新界面；请求失败保留上一次确认状态，刷新以数据库已提交的状态为准。保存返回等待在途写入完成。释义更新与未答题替换在同一事务内更新分轮成员的题目引用，保留题序和其他作答；已有自评题按原规则重建为未揭晓自评。已答题保留原快照，失效题的迟到提交返回 409。停用词书只影响下一组；删除最后一个启用归属时，同事务标记跳过，重算浏览门槛、当前游标、待测试和待重学范围，保留剩余成员相对顺序及已保存作答。跳过当前项时选下一有效项，无下一项时按阶段回退到有效项或落到轮末。

- [x] 在 `tests/learn-rounds.test.mjs` 用固定两词组和可控洗牌断言访问首卡后不能开考，访问齐全再返回首卡仍可开考。首轮让 A 错、B 对，验证测试响应隐藏选择题正确释义与逐题判分，B 立即写入已学并安排次日复习，轮末只有 A。继续后用新题目和提交 ID 测 A，答对后返回 `complete`，下一组只在 `next-group` 后产生。另测自评揭晓后刷新或重新进入、重复及并发提交和过期阶段推进，断言本轮题序、选项和计数不重复变化。
- [x] 增加直接调用两个学习接口及结束接口的交叉用例。分轮组分别执行旧开始、揭晓、作答、自评、成功提交重放及结束，断言 409、不返回解析、数据库状态无变化。验证旧活跃组只经旧接口推进，复习仍能正常揭晓、答题与结束。覆盖末题已落库但响应丢失后重进、移除最后一个待学项后重进，以及双标签页并发 `next-group` 后唯一后继；另覆盖无候选、重复推进及后继已结束。
- [x] 增加维护用例。修改未答选择题或已揭晓但未答自评题的释义后，当前题换 ID、题序不变、原题迟到提交被拒绝、其他答案及快照保留。覆盖浏览、测试、错词汇总各阶段移除归属，核对门槛和游标、已答记录、错词范围及退出重进；保留停用词书及仍有其他启用来源的对照用例。
- [x] 在 `scripts/verify-demo-acceptance-browser.mjs` 从 `/learn/rounds` 走通上述流程，检查「保存进度并返回」在学习、测试和错词汇总均可恢复。核对学习卡各内容分区、选择题无逐题答案、错词页按钮「继续学习」和完成页按钮「再学一组」。在「本组完成」刷新后仍显示原组的完成页，再打开第二标签页同时点击「再学一组」，验证两边进入同一新组。
- [x] 运行 `node --import tsx --test tests/learn-rounds.test.mjs`，预期因新端点及状态尚未实现而失败。
- [x] 采用增量迁移。为 `StudySession` 增设可选的一对一分轮状态，记录当前轮号、阶段、学习游标、修订号和推进结果。每轮有序成员记录关联 `StudyItem`，保存浏览标记、测试序号和该轮 `StudyQuestion` 引用。由现有 `StudySubmission` 还原结果。分轮记录关联现有会话并级联清理。按三项交接规则实现隔离、维护和事务推进。
- [x] 在 `inStudyTransaction` 内写入导航、阶段和作答。沿用原候选、题目快照、干扰项、自评、进度写入和提交去重。先识别已接受的重复作答，再校验阶段、题目与版本，重复请求返回当前阶段。学习卡仅返回当前词的内容。测试题仅在自评揭晓后返回所需释义。轮末以已保存题目快照和错题结果汇总。在退出前等当前写入确认成功，再返回首页。
- [x] 先运行 `node --import tsx --test tests/learn-rounds.test.mjs tests/due-review.test.mjs tests/session-resume.test.mjs tests/edit-and-remove.test.mjs` 及 `npm run typecheck`，要求交叉接口、会话生命周期和维护回归全部通过，才将临时入口纳入双入口浏览器验收。
- [x] 运行 `npm run verify:12`，要求双入口从独立入口完成分轮与续做，旧默认入口和到期复习仍通过。获授权时仅提交本项。

### 任务 05 切换默认学习入口并保留旧组

**接口** `/learn` 根据 04 的 `LearnRoundState` 显示分轮界面或旧组续做界面。旧组继续使用原题和提交动作，返回入口显示「保存进度并返回」，只导航，不调用结束组接口。旧组完成后可用「再学一组」进入分轮流程。临时入口重定向到 `/learn`。

- [x] 增加升级用例。使用无分轮记录的旧库活跃组，留一题未答且设定选项顺序或已揭晓状态。迁移后从 `/learn` 恢复原组、题目、提交 ID 和状态。保存返回后该组保持活跃，完成该组并点击「再学一组」后进入新流程。用已有已学词和复习组验证排期与旧题无损。
- [x] 增加演示重置用例，核对分轮子记录随会话清理，其他账号记录保留。默认入口切换回归复用 04 的会话、词条维护和续做用例。
- [x] 运行 `node --import tsx --test tests/learn-rounds.test.mjs tests/edit-and-remove.test.mjs tests/demo-reset.test.mjs` 和 `npm run verify:12`，预期新增默认入口或旧组迁移断言暴露待实现项。
- [x] 在默认入口接入分轮恢复，旧组沿用原题和接续。旧组完成后的「再学一组」进入分轮入口，所有进入默认入口的分轮组使用 04 的接口契约。
- [x] 同步更新 `scripts/verify-demo-acceptance-browser.mjs`、`scripts/verify-xlsx-acceptance-browser.mjs` 和 `scripts/verify-bilingual-meanings-browser.mjs` 中直接访问 `/learn` 的旧逐词操作。保留停用、移除、删书、跨书共享、Excel 建书后学习与到期复习、旧手录及已学释义编辑断言。
- [x] 在本任务内运行 `npm run verify:08` 和 `npm run verify:12`。两条入口的实际浏览器及全套回归均须通过，`verify:08` 还须完成独立旧手录浏览器阶段。获授权时仅提交本项。

## 整体验收

- [x] 合入 01–05 后复跑 `npm run typecheck`、`npm run verify:08`、`npm run verify:12` 和 `git diff --check`。预期退出码均为 0。记录两条入口的测试通过、失败、跳过数，实际 HTTP 与浏览器场景，以及各 9 张截图的目录。浏览器无法启动时按已有计划执行回退检查，并标明浏览器待验收。
- [x] 在隔离 SQLite 样例中走一遍搜索并手动建书、Excel 导入并修正、启用后学习一组、测试中保存返回、答错后继续学习、全对再学一组、到期复习。核查旧库升级和初次迁移结果。演示重置使用专用临时数据库。

验收记录：任务 05 的迁移、维护和重置定向测试通过 18 项。合入任务 01–05 的隔离副本通过 `typecheck`、`verify:08` 和 `verify:12`，根路径和 `/vocabulary` 各 98 项通过、0 项失败和跳过；独立旧双语手录浏览器阶段通过。每条路径各 9 张截图，路径记录在 `task-05-verify-12.log`；两个验收日志均位于计划工作目录。共享工作区未提交。
