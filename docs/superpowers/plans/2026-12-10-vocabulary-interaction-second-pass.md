# 词书与首页第二轮交互 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 修复系统词移除后无法重新加入的问题，提供已保存自建词书改名，并完成首页、词书详情和 Excel 预览的交互调整。

**Architecture:** 搜索结果按当前词书的真实归属显示状态，由详情页通知搜索面板在成员写入成功后重新读取。改名在现有词书接口增加一项独立写入，直接更新 `Book.title`。其余改动使用页面或组件局部样式，沿用现有路由、导入流程和学习流程。

**Tech Stack:** Next.js App Router、React、TypeScript、Prisma 6、SQLite、Node 测试和仓库现有 Chrome 浏览器验收。

**Spec:** [2-个人交互建议.docx](../../2-个人交互建议.docx)。下表记录本计划采用的审查结论和默认决策。[上一轮计划](2026-12-10-vocabulary-interaction-follow-up.md)提供沿用的验收基线。

## Global Constraints

- 基线为 `e91f1ed`。默认 `/learn` 已进入分轮学习，旧活跃组仍可续做，`/review` 继续独立运行。两条部署路径均须覆盖，即根路径和 `/vocabulary`。
- 沿用共享系统词的 `wordId`、词书 ID、单元归属、启用状态、学习进度和到期复习规则。加入仍按 `bookId + wordId` 幂等。系统词和同拼写的自定义词仍可拥有不同身份。
- 词书详情继续逐项保存。「保存并返回」检查未提交草稿和正在写入的请求。新加的改名纳入该机制，搜索只读请求沿用原有导航规则。
- Excel 预览继续使用原 `previewId`、单元 ID、行 ID、校验、300 词上限和确认幂等规则。已保存词书改名只更新 `Book.title`，导入凭证和草稿指纹继续按原规则处理。
- 沿用现有依赖、数据表和迁移。验收通过隔离数据库执行，录屏库和演示轨迹仅供对照。

## Review Focus

1. 同页加入再移除、请求交错或移除失败时，搜索结果反映已提交归属，迟到响应无法把旧状态写回。见 01。
2. 词条还有本书其他单元归属，或本书内存在不同 ID 的同拼写词时，系统词按钮按精确归属显示。见 01。
3. 改名请求失败、连续确认、取消或重新打开时，草稿和持久化名称符合各操作语义。见 02。
4. 长释义及窄屏下「搜索」「添加」「已添加」可辨识、可操作，详情其他区域布局无回归。见 03。
5. 预览删除行后，同单元剩余错误和词数按原行 ID 正确更新，窄屏下操作文字完整。见 05。

## 建议、审查结论与任务

| 建议 | 审查结论与执行口径 | 任务 |
| --- | --- | --- |
| 移除系统词后允许重新添加 | 已在浏览器复现。现有后端在归属移除后可再次返回 `201`，界面改为使用实际归属。 | 01 |
| 已保存词书改名 | 覆盖手动创建及已确认的 Excel 自建词书。当前允许同名，沿用该规则。推荐「启用／停用 → 修改名称 → 删除词书」，将破坏性操作放在末尾。 | 02 |
| 手动添加区标题与按钮文案 | 标题为「手动添加」，按钮为「添加」。 | 03 |
| 搜索结果添加按钮右对齐 | 桌面端与「搜索」共用右侧操作列，窄屏可换行，保留释义阅读空间。 | 03 |
| 首页两蓝两白 | 建议固定为「学新词 → 到期复习 → 查看词书 → 全部已学」。前两项蓝底白字，后两项白底蓝字，四项采用同形控件并保持现有目的地。 | 04 |
| Excel 预览「删除词条」缩短 | 操作列显示「删除」，按钮文字保持一行。预览表格仍可横向滚动。 | 05 |

## 文件职责与衔接

| 位置 | 计划中的职责 |
| --- | --- |
| `lib/words.ts`、`app/api/words/route.ts` | 提供可选的词书归属查询，保持通用系统词搜索契约。 |
| `app/books/book-detail-controls.tsx`、`book-removal.tsx`、`system-word-search.tsx` | 在详情页协调归属失效通知、刷新和错误状态。03 在 01 合入后调整搜索结果布局。 |
| `lib/books.ts`、`app/api/books/route.ts`、`app/books/[id]/page.tsx`、`app/books/rename-book-dialog.tsx` | 在现有数据模型上完成自建词书改名、新弹窗和详情入口。 |
| `app/books/book-form.tsx`、`app/books/book-detail.module.css` | 添加手动区标题和局部搜索布局。 |
| `app/page.tsx`、`app/home-actions.module.css` | 固定首页入口顺序，声明首页局部按钮样式。 |
| `app/books/import/xlsx/xlsx-preview-form.tsx`、`app/books/import/import.module.css` | 调整预览行操作文案及样式。 |

## 待确认工单与双线安排

| 工单 | 阻塞项 | 可独立验收的交付 |
| --- | --- | --- |
| 01 系统词移除后可重新加入 | 无 | 当前词书搜索准确显示归属，同页移除并再次加入同一系统词。 |
| 02 已保存的自建词书可以改名 | 无 | 手动及 Excel 自建词书可改名，相关页面立即看到新名称。 |
| 03 词书详情区分手动添加与系统词搜索 | 无功能依赖 | 手动区标题、按钮文案与响应式右对齐可直接查看。 |
| 04 首页学习入口与词书入口按样式区分 | 无 | 两种复习状态下均为固定顺序的两蓝两白。 |
| 05 Excel 预览行删除按钮简化 | 无 | 短文案、单行操作按钮与既有预览删除行为。 |

```text
A 线    01 系统词归属 → 03 详情添加区 → 05 Excel 预览删除 ─┐
B 线    02 词书改名   → 04 首页入口 ─────────────────────┴→ 06 联动验收
```

01 和 03 共用 `system-word-search.tsx`，建议先合入 01 再改 03 的布局，避免同文件合并冲突。02 和 04 同线，顺序整合主浏览器验收脚本。03 等待的是文件交接，GitHub 工单无需登记业务阻塞。06 是合并验收关口，只有 01–05 全部合入才能执行。工单拆分确认后按仓库约定发布至 GitHub Issues，使用 `ready-for-agent`。每项通过验收后按任务保留独立变更记录，只在获授权时提交。

---

### Task 01 — 系统词移除后可重新加入

**文件** `lib/words.ts`、`app/api/words/route.ts`、`app/books/book-detail-controls.tsx`、`app/books/book-removal.tsx`、`app/books/system-word-search.tsx`。测试使用 `tests/system-word-search.test.mjs`、`tests/unit-memberships.test.mjs`、`scripts/verify-book-detail.mjs`、`scripts/verify-bilingual-meanings-browser.mjs`。

**接口** `GET /api/words?q=…&page=…` 保持原字段。可选 `bookId` 指定当前账号的自建词书，分页结果沿用 `{ items, page, hasNextPage }`，该模式下每条结果增加 `inBook: boolean`。ID 指向不存在的词书、系统词书或其他账号的自建词书时返回 404，显式空 `bookId` 返回 400。现有 `POST /api/words` 和 `DELETE /api/books` 契约保留。在详情上下文新增 `useBookMembershipChanges(): { revision: number; invalidate: () => void }`，保留 `useDetailWrite` 的现有返回与行为。

- [ ] 扩展系统词查询测试，断言 `system-predict` 初始 `inBook: false`，加入后为 `true`，重复加入为 `200`，移除后为 `false`，再次加入为 `201` 且返回相同 `wordId`。覆盖跨书、同拼写不同 ID、无 `bookId` 的原响应和不允许的词书。用含两个单元归属的系统词夹具断言移除一处仍为 `true`，移除最后一处才变为 `false`。
- [ ] 在共用详情浏览器脚本增加「加入 → 移除 → 当前结果恢复添加 → 再搜索 → 再次加入」场景，以及取消删除、模拟删除失败、延迟旧搜索响应后成功删除的断言。更新两处旧场景，将刷新后尝试重复添加的页面断言改为直接呈现「已添加 predict」。在首次添加时继续使用挂起 POST 的用例验证「保存并返回」会等待写入，保留后端重复写入断言。
- [ ] 运行 `node --import tsx --test tests/system-word-search.test.mjs tests/unit-memberships.test.mjs`，预期现有实现因缺少 `inBook` 无法通过新断言。
- [ ] 在系统词查询中验证指定词书，再用整书 `BookWord` 和精确 `wordId` 为当前页结果查询归属。保留系统词来源过滤、拼写查询、排序和分页。
- [ ] 系统词加入或词条移除成功后通知搜索面板重取原查询、原页。用服务端 `inBook` 替换组件的 `addedIds`。取消或忽略过时请求，刷新期间暂停对过期结果发起添加，失败反馈允许重新搜索。保留「已添加」反馈和现有详情刷新、末页回退及取消删除行为。
- [ ] 复跑定向测试、`npm run verify:01` 和 `npm run verify:12`。要求系统词共享、旧双语手录、移除后已学与到期复习，以及两个部署路径的同页重新添加全部通过。

### Task 02 — 已保存的自建词书可以改名

**文件** `lib/books.ts`、`app/api/books/route.ts`、`app/books/[id]/page.tsx`，新建 `app/books/rename-book-dialog.tsx`。测试使用 `tests/custom-books.test.mjs` 与 `scripts/verify-demo-acceptance-browser.mjs`。

**接口** 在现有 `POST /api/books` 增加 `{ action: "rename", bookId: string, title: string }`。成功返回 HTTP 200 和 `{ id: string, title: string }`。无效 ID 或空白名称返回 400，提示「请选择词书并输入词书名称。」。不存在、系统词书或非当前账号自建词书返回 404，提示「找不到自建词书。」。`renameDemoBook(bookId: string, title: string): Promise<{ id: string; title: string } | null>` 对自建归属和 ID 进行同一次限定更新。`RenameBookDialog` 接受 `{ endpoint: string; bookId: string; title: string }`，复用 `useDetailWrite`。

- [ ] 加入 API 测试「改名只更新自建词书名称」。检查首尾空白、重复提交同一名称、同名允许、系统书与其他账号词书拒绝、空白拒绝，以及原 ID、启用状态、词条和进度保持。用已确认的 Excel 词书验证单元归属保持，同稿重试仍返回同一词书 ID 和当前新名称可从详情读取。
- [ ] 增加浏览器场景，分别创建手动词书和确认 Excel 词书。检查预填、右上角关闭、取消、Esc、失败保留输入、挂起期间防重复提交、成功后同路径显示新标题。列表按新名称能搜到，按唯一旧名称搜不到，「全部已学」的筛选项显示新名称且仍用原 ID。
- [ ] 运行 `node --import tsx --test tests/custom-books.test.mjs`，预期旧实现返回「无法识别词书操作」。
- [ ] 实现改名 API 分支及限定更新，只写 `Book.title`。复用现有读路径，保持系统书、创建、启停、删书和导入确认接口。
- [ ] 在自建词书管理区增加「修改名称」，放在删除前。复用详情保存状态和现有原生 `dialog` 交互模式。打开对焦输入，关闭后焦点回入口，确认成功刷新当前页，确认失败留在弹窗并显示错误。进行中的提交禁止关闭和重复确认。
- [ ] 复跑定向测试和 `npm run verify:12`。要求改名后同一 ID 可打开、筛选和继续原学习路径，原详情维护及删除验收仍通过。

### Task 03 — 区分手动添加与搜索系统词

**文件** `app/books/book-form.tsx`、`app/books/system-word-search.tsx`、`app/books/book-detail.module.css`。测试使用 `scripts/verify-book-detail.mjs`、`scripts/verify-bilingual-meanings-browser.mjs`。合入 01 后以其 `inBook` 状态为准。

- [ ] 在现有详情场景增加手动区 `h2` 等于「手动添加」、表单内提交按钮可见文字等于「添加」的断言。旧浏览器用例按手动表单或保留的无障碍名称定位提交按钮。搜索结果场景验证约 1280px 下「搜索」「添加」「已添加」按钮右边缘差不超过 2px，约 390px 下长释义和操作不造成整页横向溢出。
- [ ] 运行 `npm run verify:01`，预期当前版本缺少标题或未按上述方式对齐。
- [ ] 在 `BookForm` 的 `add-word` 分支增加标题和短按钮文案，保留可区分的无障碍名称以及创建、启停分支。搜索表单和结果行使用同一列宽及右对齐规则，在窄屏允许结果操作下移。保留系统词按钮按词拼写生成的名称以及 01 的归属、分页和反馈。
- [ ] 复跑 `npm run verify:01` 和 `npm run verify:12`，要求布局、请求中和失败时反馈、手动添加和释义编辑仍通过。

### Task 04 — 首页四个入口固定顺序与样式

**文件** `app/page.tsx`、新建 `app/home-actions.module.css`。测试使用 `scripts/verify-demo-acceptance-browser.mjs`。复用 `lib/routes.ts` 与现有 `.button` 尺寸和配色变量。

- [ ] 在主浏览器验收增加同一断言，分别在待复习数为零和大于零时确认四个入口的顺序、链接目标及两蓝两白样式。确认手机宽度能自然换行且键盘焦点可见，复习完成或暂无待复习提示仍匹配各自数据状态。
- [ ] 运行 `npm run verify:12`，预期至少一个入口顺序或样式断言失败。
- [ ] 把四个现有链接各渲染一次，按计划顺序固定。两个学习入口用蓝底白字，两个词书入口用白底蓝字、边框与相同圆角，白底样式限定在首页。保留 `routes.learn`、`routes.review`、`routes.books`、`routes.learned` 和全部统计逻辑。
- [ ] 复跑 `npm run verify:12`，要求两个部署路径的导航、学习续做、到期复习和布局通过。

### Task 05 — Excel 预览行操作显示「删除」

**文件** `app/books/import/xlsx/xlsx-preview-form.tsx`、`app/books/import/import.module.css`。测试使用 `scripts/verify-xlsx-acceptance-browser.mjs`。

- [ ] 将现有两个预览删除场景定位到目标单元或原行 ID，再点击可见文字「删除」。增加窄屏操作文字单行、预览表仍可横向滚动、删除后词数和剩余校验错误保持准确的断言。
- [ ] 运行 `npm run verify:08`，预期旧版本的短文案断言失败。
- [ ] 将可见按钮文案改为「删除」，无障碍名称补充词拼写，缺失拼写时沿用「删除词条」。用局部样式让编辑和删除按钮文字保持一行。沿用 `updateRow(row.id)`、原确认序列和导入预览状态。
- [ ] 复跑 `npm run verify:08`，要求两条路径的行编辑删除、容量、确认重试及独立旧双语手录浏览器阶段都通过。

### Task 06 — 两线合并后的联动验收

**前置** 01–05 已合入。使用仓库现有验收入口和隔离数据库。

- [ ] 检查合并差异，确认仅包含计划中的界面、查询、改名及对应回归。检查基准测试的断言仍覆盖学习、复习、词书启停、编辑、删除、分页、导入确认和同稿重试。
- [ ] 执行 `git diff --check`、`npm run typecheck`、`npm run verify:01`、`npm run verify:08`、`npm run verify:12`，要求退出码均为 0。记录根路径和 `/vocabulary` 的测试和浏览器结果，注明任何跳过项及其原因。浏览器阶段无法运行时，记录已验证的 API 及仍待补验的浏览器路径。
- [ ] 核对主联动场景「搜索并加入 → 移除后同页重加 → 改名 → 按新名查找 → 从首页继续学习或复习」以及「Excel 预览编辑和删除 → 确认保存 → 改名 → 同稿重试返回原词书」。在本计划登记验收结果后勾选对应步骤。

---

## 复审补充计划（2026-12-10）

Task 01–06 的完成状态以[执行记录](../../../.superpowers/sdd/2026-12-10-vocabulary-interaction-second-pass/progress.md)为准。Task 06 的[最终验收日志](../../../.superpowers/sdd/2026-12-10-vocabulary-interaction-second-pass/task-06-verify-12-accepted.log)记录了根路径和 `/vocabulary` 各 101 项回归通过，两条路径的主流程和 Excel 浏览器验收均通过。补充计划沿用隔离数据库和现有接口、数据表、学习与导入流程。

| 工单 | 阻塞项 | 可独立验收的交付 |
| --- | --- | --- |
| [Task 07 · 改名后立即重开显示已保存名称](https://github.com/Koushiqin/Yingpao-Practice-vocabulary/issues/2) | 无 | 详情刷新未返回时，重开仍显示最近一次成功保存的名称。 |
| [Task 08 · 新搜索与移除词条交错时保留查询](https://github.com/Koushiqin/Yingpao-Practice-vocabulary/issues/3) | 无 | 自动重查沿用最新查询，失败后保留的旧结果不可操作，重试能恢复。 |
| [Task 09 · 复审补充项联动验收](https://github.com/Koushiqin/Yingpao-Practice-vocabulary/issues/4) | 07、08 | 从同一快照验证双路径及原有流程。 |

三张工单均已标记 `ready-for-agent`，Task 09 的 GitHub 原生依赖已核实。优先处理已复现的 07。07 和 08 可以并行。

### Task 07 — 改名后立即重开显示已保存名称

**文件** `app/books/rename-book-dialog.tsx`、`scripts/verify-demo-acceptance-browser.mjs`。使用现有改名成功响应 `{ id: string; title: string }`。

- [x] 增加「改名成功、详情刷新未完成时立即重开」场景。自建词书初始名为 `Before`，提交 `  After  ` 并延迟详情刷新。页头仍为 `Before` 时重开，断言弹窗预填 `After`，详情 API 返回原 ID 和 `After`。恢复刷新后，页头显示新名，用户已开始编辑的草稿仍保留。在 `finally` 中释放挂起的响应或恢复网络设置。
- [x] 增加「连续改名、旧刷新迟到」场景。暂扣返回 `After` 的首次详情刷新响应，再把名称改为 `Latest`。第二次保存成功并关闭弹窗后释放旧响应，断言重开和持久化名称都是 `Latest`，词书 ID 不变。最后放行最新刷新，确认页头显示 `Latest`。按请求和写入事件控制时序。
- [x] 使用仓库主浏览器验收复现立即重开预填 `Before` 的问题。改名成功时以服务端返回的名称作为重开预填和草稿比较基准，详情属性追上该名称后恢复使用属性值。旧刷新不得覆盖最近成功的名称，属性变化不得覆盖正在编辑的草稿。沿用取消清除草稿与失败保留输入的行为。
- [x] 复跑主浏览器验收和 `node --import tsx --test tests/custom-books.test.mjs`，核对两种时序以及原有取消、失败、查找和 Excel 原稿重试场景。

验收记录：根路径 Chrome 主流程通过，覆盖两种刷新时序。修复前立即重开断言为实际 Before、预期 After。词书 API 7 项与类型检查通过。执行详见计划工作区中的 task-07-red-browser.log 和 task-07-final-browser.log。

### Task 08 — 新搜索与移除词条交错时保留查询

**文件** `scripts/verify-book-detail.mjs`。若测试暴露回归，对 `app/books/system-word-search.tsx` 作最小修正。

- [x] 当前词书含 `predict` 且已显示其搜索结果时，提交 `sustain` 并挂起 `q=sustain&page=1`。移除 `predict` 后，断言自动重查仍请求同一词书的 `sustain` 第 1 页。先放行重查，再释放可辨别的旧响应，断言新结果及添加状态均保留。
- [x] 补测归属版本未改变时新查询失败。先展示有可用添加按钮和下一页入口的旧结果，再让 `sustain` 第 1 页返回 `503`。检查上一组结果标为「结果待更新」，旧添加和翻页均不可用。「重试」仍请求同一词书的 `sustain` 第 1 页，成功后恢复新结果的操作。若复现旧按钮重新启用，同时按结果归属版本、查询和页码判断结果是否可操作。
- [x] 运行 `npm run verify:01`，确认新增场景以及既有翻页交错、迟到失败、重查失败后重试全部通过。新增测试若直接通过，记录补测结果。

验收记录：根路径 `npm run verify:01` 通过，`/vocabulary` 下共享词书详情 Chrome 验收通过。首个交错场景在原实现上即通过；第二个场景复现了旧结果可操作，修复后两个新增场景及现有翻页、迟到响应和重试场景均通过。

### Task 09 — 复审补充项联动验收

- [x] 在验收实际使用的快照中核对 `app/books/[id]/page.tsx` 的导入和 `app/books/rename-book-dialog.tsx` 同时存在。复审时后者仍未跟踪。若从暂存区或提交交接，检查对应 Git 快照中的两个文件。
- [x] 核对差异范围及工作区、暂存区的 `git diff --check`、`git diff --cached --check`。有提交时增查 `git diff --check e91f1ed HEAD`。
- [x] 运行 `npm run verify:01`、`npm run verify:08 -- --capacity-only`、`npm run verify:12`。核对 07、08 的四个新增浏览器场景在根路径和 `/vocabulary` 均实际执行，并复验 Task 06 的同词书重加、改名、继续学习与 Excel 原稿重试。记录结果后勾选。浏览器无法运行时记录待补验路径。

验收记录：三条命令均退出 0。根路径与 /vocabulary 各 101 项通过，零失败、零跳过。两条路径的 Chrome 主流程与 Excel 验收、四个补充场景和原有联动均通过。首轮捕获了取消后快速重开导致的焦点和预填竞态，修复后在同一工作区快照重跑了三条命令。验收快照包含详情页和仍未跟踪的改名弹窗。日志见计划工作区中的 task-09-final-verify-01.log、task-09-final-verify-08.log 和 task-09-final-verify-12.log。

### 后续维护建议

自建词书归属规则下次调整时可考虑共享 Prisma 查询条件，保留改名原子更新。创建和改名弹窗下次共同调整键盘行为时可考虑复用焦点恢复和 Escape 处理。两项均不阻塞 07–09。
