# 审查建议3交互优化 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 调整改名弹窗、词书详情操作和首页统计，并让到期复习支持保存续做、完成确认和按剩余待复习数分流。

**Architecture:** 词书和首页沿用现有数据与路由，以页面局部样式实现调整。到期复习沿用现有活跃组和判题事务，点击「完成」时读取待复习数，由当前复习页切换到结果视图。只有用户选择「下一组复习」时才调用现有组启动接口。

**Tech Stack:** Next.js App Router、React、TypeScript、Prisma、SQLite、Node 测试、仓库现有 Chrome 验收。

**Spec:** [审查建议3](../../审查建议3.md)。

## Global Constraints

- 本计划接续上一轮 Task 09 验收后的工作区。编写计划时 `HEAD=e91f1ed`，上一轮实现包含未提交文件。执行前记录实际 HEAD、工作区及暂存区状态，保存相对 HEAD 的补丁和必需未跟踪文件的副本，生成源码与验收脚本的路径及 SHA-256 清单。改名弹窗和引用它的详情页须同时入快照。各工单使用同一份基础快照并叠加已合入的前置工单。独立工作树也先恢复并核对该快照。06 从包含所有工单的合并快照运行，验收前后核对清单。
- 沿用现有依赖、数据表、迁移、时区、组容量、待复习判定、答题幂等和复习调度。保留默认分轮新词学习、旧学习组续做、词书维护和 Excel 导入确认行为。
- 首页沿用四个入口的顺序、目的地和样式。词书详情沿用逐项保存机制及其返回拦截规则。
- 测试使用隔离数据库。每个工单先跑定向验收，合流后验证根路径和 `/vocabulary`。提交须获得授权。

## Review Focus

1. 改名保存后刷新仍在等待时重开，预填最近成功的名字。快速取消再重开时预填和焦点正常。见 01。
2. 管理按钮移入详情页标题区后，未提交草稿、挂起的写入和正常返回仍走同一个拦截流程。见 02。
3. 首页没有每日目标、已达标、还有待复习和当天从未复习但队列为空时，分别保留原有提示。见 03。
4. 题面和未完成的反馈均可保存退出。答错后重新进入仍是原组、原完成数，错词仍待重测。提交挂起时阻止提前退出。见 04。
5. 完成反馈中的统计失败只允许重读统计。结果页获得标题焦点；队列在点击下一组前被另一窗口清空时，沿用现有空队列状态。见 05。

## 文件职责与工单衔接

| 工单 | 生产文件与职责 | 阻塞项 |
| --- | --- | --- |
| 01 改名弹窗布局 | `app/books/rename-book-dialog.tsx`、`app/books/book-detail.module.css`，弹窗输入和操作样式 | 无 |
| 02 词书详情操作顺序 | `app/books/[id]/page.tsx`、`app/books/book-detail-controls.tsx`，管理区布局和保存返回按钮 | 无 |
| 03 首页统计重排 | `app/page.tsx`、`app/globals.css`，统计标记与首页专用样式 | 无 |
| 04 复习保存并续做 | `app/learn/learning-card.tsx`、`app/review/page.tsx`，复习中途返回 | 无 |
| 05 复习完成后分流 | `app/learn/learning-card.tsx`、`app/api/review/route.ts`，复用 `lib/review.ts` 的只读统计 | 04 |
| 06 双路径联动验收 | 当前快照、现有验收命令和日志 | 01、02、03、05 |

01–04 的业务实现可以独立开发。共享主浏览器脚本的变更按 01 → 03 → 04 → 05 顺序逐次合入，每次同时带上对应实现，先用完整主脚本验收当前集成版本，再接入下一组断言。这是脚本合入顺序。02 可独立合入共用详情断言，并用 `verify:01` 验收。04 向 05 交接复习组件，06 通过 05 间接依赖 04。

单项浏览器验收复用 `scripts/verification-server.mjs` 的 `withTestServer` 和 `runBrowser`。在仓库根目录定义 PowerShell 函数供各项使用。

```powershell
function Invoke-Review3Demo {
@'
import { join } from "node:path";
import { runBrowser, withTestServer } from "./scripts/verification-server.mjs";
await withTestServer({ label: "review-3" }, ({ origin, workspace, database, basePath }) =>
  runBrowser("scripts/verify-demo-acceptance-browser.mjs", origin, workspace, database,
    [basePath, join(workspace, "screenshots")]));
'@ | node --input-type=module -
}
```

### Task 01 — 改名弹窗布局

**接口** 保留 `RenameBookDialog({ endpoint, bookId, title })` 和现有改名响应。

- [ ] 在 `scripts/verify-demo-acceptance-browser.mjs` 改名区增加断言。输入框可访问名称为「词书名称」、可见标签文字为空、清空后显示「请输入词书名称」。在 390px 视口测输入框字号至少 16px、高度至少 44px、与操作行间隔至少 12px，两按钮白底蓝字蓝边。恢复视口并保留延迟刷新、取消、错误重试和快速重开测试。
- [ ] 运行 `Invoke-Review3Demo`，预期旧实现失败于可见标签、输入尺寸或按钮颜色。
- [ ] 给输入框加无障碍名称和占位文案。在详情 CSS 中增加弹窗专用输入、操作行和按钮样式。沿用已有颜色变量、焦点样式与禁用态。保留草稿、最近确认名称和关闭事件的现有逻辑。
- [ ] 复跑 `Invoke-Review3Demo`，预期布局及既有改名场景通过。明确断言打开时焦点在输入框，关闭、取消、Esc 和成功保存后焦点回到「修改名称」入口，快速重开后焦点仍在输入框。

### Task 02 — 词书详情操作顺序

**接口** 在 `book-detail-controls.tsx` 提供 `BookDetailReturnButton(): React.JSX.Element`。现有 `BookDetailControls` 继续提供写入拦截和成员变更上下文，返回按钮消费同一套返回逻辑。保留「正在保存，请稍候。」和「请先处理尚未提交的录入或编辑。」提示及其状态清除时机。

- [ ] 更新 `scripts/verify-book-detail.mjs` 的启用和停用场景，断言自建书四个操作按规格排列；在 `scripts/verify-bilingual-meanings-browser.mjs` 断言系统书仅有启停和返回两个管理按钮。桌面检查操作同行和先后顺序，窄屏检查换行后整页无横向溢出。保留既有详情草稿、并行写入和返回断言。
- [ ] 运行 `npm.cmd run verify:01`，预期旧实现失败于返回按钮的位置。
- [ ] 在详情管理区把返回按钮放到启停表单之后。点击时由原详情上下文检查草稿与写入状态，通过后返回词书列表。草稿须由用户逐项提交。提示放在管理行下方且独占一行，验证提示出现时按钮排列保持原位。沿用管理区现有响应式布局。
- [ ] 复跑 `npm.cmd run verify:01`，预期系统书、自建书及现有返回拦截场景通过。

### Task 03 — 首页统计重排

**接口** `HomePage()` 沿用当前四项统计读取和 `routes`。

- [ ] 扩展 `tests/daily-goals.test.mjs` 和 `tests/due-review.test.mjs`。断言每日新词目标和今日已学在同一段且中间是「·」，待复习和今日已复习在下一段；无目标、达标、待复习归零且当日已复习、待复习归零且当日未复习各保留当前文案或设置入口。
- [ ] 运行 `node --import tsx --test tests/daily-goals.test.mjs tests/due-review.test.mjs`，预期旧实现失败于分组断言。
- [ ] 合并两组统计段落，标题和连续学习使用局部布局。每组空间足够时同排，窄屏自然折行，让间隔点和后面的统计项一起换行。样式置于 `app/globals.css` 的首页专用选择器中，兼容现有 Node 直接渲染测试。
- [ ] 同步修改主浏览器脚本现有的待复习取值逻辑。给「今日已复习」和「待复习」各自的统计容器加 `data-home-stat="reviewed"` 与 `data-home-stat="pending"`，分别读取各自容器的数字。保留原有队列、完成提示和四个入口断言。补测桌面连续学习位于标题右侧、窄屏换行及间隔点的行位置。
- [ ] 复跑定向测试和 `Invoke-Review3Demo`。

### Task 04 — 复习保存并续做

**接口** `LearningCard` 的复习分支继续通过当前 `POST /api/review` 的 `start` 续做活跃组。移除复习页面传入的 `sessionsEndpoint` 和组件中手动结束组的调用。保留独立的 sessions API 及其既有调用者契约。

- [ ] 在主浏览器脚本使用至少两个待复习词。验证作答请求挂起时「保存进度并返回」不可触发；放行后返回首页，通过「到期复习」重进，检查响应中的 `sessionId` 和 `completed` 对应原组及已提交进度。再核对未答的题仍可继续。
- [ ] 增加「答错 → 看反馈 → 保存进度并返回 → 重进」验收。断言 `sessionId` 与 `completed` 保持一致，继续作答并确认原错词仍需重测。另验证答对非末题的反馈仍提供相同退出按钮。
- [ ] 运行 `Invoke-Review3Demo`，预期旧实现因显示「结束本组」且不会直接返回首页而失败。
- [ ] 复习组未完成时，题面和作答反馈共用一个受忙碌状态保护的「保存进度并返回」，用 `routes.home` 导航。反馈区移除独立的「返回首页」链接，手动结束组的状态与界面一并移除。最后一题答对后的主按钮行为由 05 接手，完成反馈经主按钮进入结果页，结果页提供「返回首页」。
- [ ] 复跑 `Invoke-Review3Demo` 与 `node --import tsx --test tests/session-resume.test.mjs tests/due-review.test.mjs`，预期复习续做、默认新词分轮和旧学习组通过。

### Task 05 — 复习完成后分流

**接口** 04 交付的复习组件继续使用当前 `endpoint`。新增同地址 `GET /api/review`，由现有 `reviewSummary()` 返回 `{ pending: number }`，响应使用 `Cache-Control: no-store`。现有 POST 请求形状及返回字段沿用。

- [ ] 在 `tests/due-review.test.mjs` 验证 GET 按现有口径返回在途重测和到期词数量，重复 GET 后下一次 POST 仍能按原容量与抽样规则创建组。主浏览器脚本覆盖容量外仍有到期词和完成后零到期词两种夹具。最后一词先答错再答对，检查答错时主按钮为「继续本组」，仍可保存退出；答对后保留反馈，主按钮为「完成」。
- [ ] 浏览器在「完成」时模拟一次统计读取失败。检查最后的反馈仍在，页面上唯一重试入口「完成」只发 GET，点击「下一组复习」前累计零次 `POST start`。另模拟下一组启动失败，断言结果页保留，并可用「重试下一组」再发一次 `POST start`。
- [ ] 两种结果视图均检查焦点落在结果标题，页面按钮和去向符合规范。另测 GET 返回仍有待复习词，点击「下一组复习」后 POST 返回空队列的情况，断言显示现有空队列状态。
- [ ] 运行 `node --import tsx --test tests/due-review.test.mjs` 和 `Invoke-Review3Demo`，分别预期缺少 GET 和「完成」按钮的失败。
- [ ] 在复习 route 增加只读 GET。组件在 `review && result.finished` 时用「完成」读取待复习数，期间防重复。按失败操作绑定重试入口：统计失败留在反馈，显示错误并用「完成」重读 GET，隐藏通用「重新载入题目」；下一组失败留在结果页，通过「重试下一组」调用组启动。其余状态沿用原有错误恢复行为。
- [ ] 成功读取后切换结果视图并聚焦标题，使用规范中的两套标题与按钮。启动下一组时沿用现有 `load`。服务端返回空卡片时走现有空队列分支，结束结果视图。保留旧学习组完成反馈分支。
- [ ] 复跑定向测试和 `Invoke-Review3Demo`，预期两种结果、刷新失败重试、最后一词答错及旧学习组均通过。

### Task 06 — 双路径联动验收

- [ ] 核对 01–05 在同一快照，检查详情新旧依赖文件齐全。检查工作区和暂存区差异，运行 `git diff --check`、`git diff --cached --check`。已有提交时增查从执行基线到 HEAD 的差异。
- [ ] 运行 `npm.cmd run verify:01`、`npm.cmd run verify:08 -- --capacity-only`、`npm.cmd run verify:12`，要求均退出 0。记录根路径和 `/vocabulary` 的通过数、浏览器结果与日志。
- [ ] 01–05 的新增浏览器场景通过后输出带工单号、路径与场景名的日志。06 按根路径和 `/vocabulary` 分别核对这些实际执行记录，确认原有新词分轮、旧组续做、复习日期与抽样、词书管理和移除重加、改名慢刷新、Excel 预览及原稿重试仍通过。浏览器缺失或验收失败时记录对应路径并保持待完成。

## 工单发布

本节及上表为待确认的 GitHub 工单拆分。确认后逐张发布，应用 `ready-for-agent` 并设置原生依赖。工单描述使用用户行为和验收条件。
