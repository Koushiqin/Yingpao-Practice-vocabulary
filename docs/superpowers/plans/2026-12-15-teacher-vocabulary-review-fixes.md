# 教师背词任务审查修订 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 修复教师任务的答题重试和开组行为，整合已完成的首页、复习与词书交互，并用同一个合并候选完成本地验收。

**Architecture:** 先在教师分支修复学习接口与页面，再把修复后的教师分支与 `feat/session-resume` 整合到独立候选。维护性任务各自验收。真实宿主联调沿用原计划的 Task 02B 和 Task 06。

**Tech Stack:** Next.js App Router、React、TypeScript、Prisma、SQLite、Node.js 24、`node:test`、项目现有浏览器脚本。

**Spec:** [审查结果与修改建议](../../12-11开会改动/教师背词任务-审查结果与修改建议.md) · [教师背词任务 Spec](../../12-11开会改动/教师背词任务-spec.md) · [原执行计划](2026-12-11-teacher-vocabulary-tasks.md)

## Global Constraints

- 教师代码基线为 `codex/teacher-task-01` 的 `e67bd5e`，交互基线为 `feat/session-resume` 的 `ec9629b`，共同祖先为 `a587e3f`。执行时记录实际纳入的提交，保留工作区已有文档和未跟踪文件。
- 学习日按服务端 `Asia/Shanghai` 的自然日计算，包含开始日和周末。每位学生、每份任务、每个学习日最多生成一份批次。任务页读取批次，实际开组才生成批次。
- 宿主普通开始使用计划模式。主动继续自主学习沿用分轮入口，已开学习组沿原题续做，本地 Demo 保留原有体验。
- 正式验收使用新建验证库和当前版本生成的数据。旧账号、旧组和旧作答迁移已移出本阶段正式验收，原本地升级记录留存。
- 候选提交先通过本地验收，再进入真实宿主验收。宿主接入若改变候选代码，按 Task 07 重跑构建和受影响的本地回归，并重新确认正式发布与接收。合并前修复答题重试。验收脚本重构作为后续维护，候选验收继续使用现有脚本。

## Review Focus

- 提交已保存且响应丢失时，页面用当前游标恢复。重发较早的答案仍取回该题结果。见 01。
- 没有计划但有启用词书时，宿主旧入口普通开始保持空组，Demo 仍可试学。见 02。
- 教师词首次通过后，首页首次学会数增加，自主目标保持原值。复习结果页只读取当前学生的队列。见 03。
- A 留有旧批次时 B 能开今天的批次，A 续完后的当日配额与任务页一致。见 04。
- 身份字段改名后，发布与首次登录并发仍指向同一个本地用户，浏览器夹具仍能接收任务。见 05。

---

## 文件职责

| 文件 | 职责 |
| --- | --- |
| `lib/learn-rounds.ts`、`lib/learn-rounds-contract.ts`、`app/learn/rounds-card.tsx` | 返回历史答题结果，恢复当前学习界面 |
| `lib/learning.ts`、`lib/learning-contract.ts`、`lib/study-request.ts` | 使旧入口普通开始遵循相同计划规则，保留复习和续做合同 |
| `app/page.tsx`、`app/api/review/route.ts`、`app/review/page.tsx`、`app/learn/learning-card.tsx` | 衔接首页统计和复习完成分流 |
| `lib/teacher-task-batches.ts`、`lib/teacher-tasks.ts`、`lib/teacher-task-range.ts` | 共用既有批次的阻塞判断和每日配额计算 |
| `lib/student-identity.ts`、`tests/teacher-task-*.test.mjs`、`scripts/verify-teacher-tasks-browser.mjs` | 明确宿主与模块的身份边界，回归教师任务和测试夹具 |
| `scripts/verify-demo-acceptance.mjs`、`scripts/verify-book-detail.mjs`、`docs/teacher-task-acceptance.md` | 验证候选原有功能，记录本地和真实环境验收 |

## 工单拆分

| 工单 | 交付 | 阻塞 | 对应审查 |
| --- | --- | --- | --- |
| 01 | 同组和跨组重试返回历史答题结果 | 无 | 4 |
| 02 | 宿主两条学习入口统一普通开组规则 | 无 | 5 |
| 03 | 整合首页、复习、词书交互与 Demo 启动 | 01、02 | 1–3 |
| 04 | 批次展示和组卷共用批次判断及配额 | 无 | 6、7 |
| 05 | 明确宿主身份字段并回归首次接收 | 无 | 8 |
| 06 | 同一合并候选完成本地自动验收 | 03 | 本地验收 |
| 07 | 用真实宿主独立验收发布与首次接收 | 06、宿主契约和正式词库 | 原 Task 02B |
| 08 | 在真实宿主验收当前版本完整流程 | 07、宿主新库初始化方式 | 原 Task 06 正式验收 |
| 09 | 降低浏览器验收脚本对源码文本的依赖 | 无，后续维护 | 9 |

04 和 05 可先独立交付。若纳入首个候选，06 以包含这些改动的提交为准。若在 06 通过后纳入，更新候选提交并重跑受影响回归和合并验收。05 因字段改名而修正已有脚本匹配时，在 05 内完成。07、08 对接原 Task 02B、Task 06 的记录，既有工单可直接复用。下面的详细实现步骤留在计划中，发布工单时使用交付、阻塞和验收场景。

工单拆分确认后，按仓库约定处理 GitHub Issues，使用 `ready-for-agent` 和原生阻塞关系。07、08 优先更新对应验收工单的执行记录，避免重复创建同一验收事项。

### Task 01: 同组和跨组重试返回历史答题结果

**Files:** `lib/learn-rounds.ts`、`lib/learn-rounds-contract.ts`、`app/learn/rounds-card.tsx`、`tests/teacher-task-study.test.mjs`、`tests/teacher-task-daily-plan.test.mjs`。

**Interfaces:** `LearnRoundResponse` 的重试分支为 `{ phase: "replayed-answer"; result: AnswerResult; state?: LearnRoundState }`。原组仍活跃时，`state` 是当前轮次与游标。原组已关闭时，返回 `result`，由当前界面保留现有状态。

- [x] 扩展同组答题测试。答完第二题后重发第一题，断言 `assert.equal(replay.phase, "replayed-answer")`、`assert.deepEqual(replay.result, expectedFirstAnswer)`、`assert.deepEqual(replay.state, current)`。增加首次请求已保存但客户端需要重试的场景，并保留跨组、改答案和换学生的断言。
- [x] 运行 `node --env-file=tests/demo.env --import tsx --test tests/teacher-task-study.test.mjs tests/teacher-task-daily-plan.test.mjs`，确认新增同组场景因历史结果缺失而失败。
- [x] 在 `actOnQuestion` 的已保存提交分支返回历史结果，原组活跃时附上当前 `readState`。`RoundsCard` 只在重放带 `state` 时用它恢复界面。调整现有直接读取重试响应 `dailyPlan` 的断言为读取 `state.dailyPlan`，首次答题继续返回普通分轮状态。
- [x] 重跑第 2 步和 `npm.cmd run typecheck`，确认同组及跨组重试均通过，任务进度和复习排期只结算一次。将这项修复独立提交。

### Task 02: 宿主两条学习入口统一普通开组规则

**Files:** `lib/learning.ts`、`lib/learning-contract.ts`、`lib/learn-rounds.ts`、`tests/teacher-task-daily-plan.test.mjs`、`tests/session-resume.test.mjs`。

**Interfaces:** 保留 `startLearning(userId: string, kind?: StudyKind, expectedSessionId?: string): Promise<LearningState>`。给 `LearningState` 增加可选 `dailyPlan?: DailyLearningPlan`，宿主旧入口普通开始且无可开的组时返回空状态及当日计划。主动继续使用现有 `/api/learn/rounds` 的 `continue-autonomous`。

- [x] 在每日计划用例启用一本有待学词的书，给宿主学生留空目标且不发布任务。先调用分轮普通 `resume`，再调用旧入口普通 `start`，断言后者 `sessionId === null`、`card === null`、`dailyPlan.status === "no-plan"`。主动继续后确认有词卡。有教师计划时复用两入口的教师优先场景。保留旧组续做和 Demo 默认试学测试。
- [x] 运行 `node --env-file=tests/demo.env --import tsx --test tests/teacher-task-daily-plan.test.mjs tests/session-resume.test.mjs`，确认宿主旧入口普通开始目前自动创建组。
- [x] 让两个学习入口使用相同的普通开组模式选择，显式主动继续仍用 `autonomous`。在旧入口宿主 LEARN 空结果附上计划状态。已开组续做、复习接口的空结果和 Demo 默认抽词沿用现有行为。
- [x] 重跑第 2 步和 `npm.cmd run typecheck`，确认宿主开组差异消除。将这一行为独立提交。

### Task 03: 整合首页、复习、词书交互与 Demo 启动

**Files:** `app/page.tsx`、`app/api/review/route.ts`、`app/review/page.tsx`、`app/learn/learning-card.tsx`、`app/books/[id]/page.tsx`、`app/books/book-detail-controls.tsx`、`.env.example`、`README.md`、`tests/daily-goals.test.mjs`、`tests/due-review.test.mjs`、`tests/teacher-task-daily-plan.test.mjs`、`tests/teacher-task-identity.test.mjs`、`scripts/verify-demo-acceptance-browser.mjs`。

**Interfaces:** `reviewSummary(userId: string, now?: Date)`、`withStudent(request: Request | undefined, work: (userId: string) => Promise<Response>)`。`GET /api/review` 返回 `{ pending: number }`，成功响应使用 `Cache-Control: private, no-store`。

- [x] 在独立候选中整合 01、02 的教师分支与交互基线。记录双方提交，保留两边现有测试断言的业务含义。
- [x] 在教师目标用例断言仅首次通过 5 个教师新词时，渲染首页显示「今日已学 5」及自主目标 `0 / 5`，并且没有达标提示。给两个宿主学生分别准备 1 和 0 个到期词，断言 GET 分别返回 `{ pending: 1 }`、`{ pending: 0 }`，匿名请求返回 401。
- [x] 运行 `npm.cmd run typecheck`，核对候选中 `reviewSummary` 旧调用产生的签名错误。在候选保留工作区统计布局的情况下，用新增首页测试确认 `todayLearned` 用于目标会造成断言失败。
- [x] 保留交互分支首页布局、复习统计标记和到期复习流程。首页用 `todayLearned` 显示首次学会数，用 `autonomousPassed` 显示目标与达标状态。GET 使用 `withStudent` 后再查复习数。合并词书详情时保留保存返回组件和所有权检查。
- [x] 在用于本地 Demo 的环境确认 `VOCAB_IDENTITY_MODE=demo`，缺失时补入该本地环境。仓库只跟踪模板与使用说明。用 `node --env-file=tests/demo.env --import tsx --test tests/daily-goals.test.mjs tests/due-review.test.mjs tests/teacher-task-daily-plan.test.mjs tests/teacher-task-identity.test.mjs` 和 `npm.cmd run typecheck` 验证定向场景，再保留一个可追溯的整合提交。

### Task 04: 批次展示和组卷共用批次判断及配额

**Files:** `lib/teacher-task-batches.ts`、`lib/teacher-tasks.ts`、`lib/teacher-task-range.ts`、`tests/teacher-task-batches.test.mjs`、`tests/teacher-task-publish.test.mjs`。

**Interfaces:** 两处统一使用 `taskQuotaOn(task: { startDay: string; wordCount: number; plannedDays: number }, day: string): number`。批次规则可共用 `blocksNewTeacherBatch(batch: { day: string; remaining: number }, today: string): boolean`，在数据库查询仍保留按学生、任务和日期过滤。

- [x] 把 `103 / 10` 的配额断言移到 `teacher-task-batches.test.mjs` 的真实开组路径。给独立测试学生发布一份任务，连续 10 个上海学习日实际开组并全部通过，断言配额为 `[11, 11, 11, 10, 10, 10, 10, 10, 10, 10]`，截止时已通过 103 词。
- [x] 保留另一名学生的缺席与逾期用例。任务仍为 `103 / 10`，缺席前两个计划日共 22 词，其余计划日全部通过。断言缺席日没有生成批次，首次开组仍从任务词表第一个词开始，截止时剩余 22 词。逾期首日通过 10 词后剩余 12 词，再按 `10 + 2` 补完，原截止日保持不变。沿用 A 续旧批次、B 开新批次、A 补完后下一组才生成当日批次的回归。
- [x] 收敛两处批次阻塞判断。当天批次即使已完成也阻塞同日再开同任务批次，旧批次仅在有待通过词时阻塞该任务。保持任务页只读。移除仅供算例使用的 `taskSchedule` 及其测试引用。
- [x] 运行 `node --env-file=tests/demo.env --import tsx --test tests/teacher-task-batches.test.mjs tests/teacher-task-publish.test.mjs` 和 `npm.cmd run typecheck`，验证显示与实际开组一致后独立提交。

### Task 05: 明确宿主身份字段并回归首次接收

**Files:** `lib/student-identity.ts`、`tests/teacher-task-identity.test.mjs`、`tests/teacher-task-publish.test.mjs`、`tests/teacher-task-study.test.mjs`、`tests/teacher-task-daily-plan.test.mjs`、`tests/teacher-task-batches.test.mjs`、`tests/teacher-task-book-isolation.test.mjs`、`scripts/verify-teacher-tasks-browser.mjs`。

**Interfaces:** `HostStudentResolver = (request?: Request) => Promise<{ hostStudentId: string } | null>`，`requireStudent(request?: Request): Promise<{ userId: string }>`。

- [x] 将身份测试及夹具的宿主解析返回改为 `{ hostStudentId }`，断言同一宿主 ID 同时首次登录和接收时映射为同一 `userId`，另一个学生使用独立的本地 ID。
- [x] 运行 `node --env-file=tests/demo.env --import tsx --test tests/teacher-task-identity.test.mjs tests/teacher-task-publish.test.mjs`，确认字段尚未迁移时已验证宿主身份无法通过预期路径。
- [x] 在身份边界读取 `identity.hostStudentId`，映射后的 `{ userId }` 和数据库结构沿用现有接口。用 `rg -n 'withHostStudentResolver|identity\.userId' lib app tests scripts` 找齐调用与验收脚本的源码匹配点并同步修改。
- [x] 运行 `node --env-file=tests/demo.env --import tsx --test tests/teacher-task-identity.test.mjs tests/teacher-task-publish.test.mjs tests/teacher-task-study.test.mjs tests/teacher-task-daily-plan.test.mjs tests/teacher-task-batches.test.mjs tests/teacher-task-book-isolation.test.mjs`、`node scripts/verify-teacher-tasks-browser.mjs --http-only` 和 `npm.cmd run typecheck`。解析和首次接收均通过后独立提交。

### Task 06: 同一合并候选完成本地自动验收

**Files:** `docs/teacher-task-acceptance.md`、`scripts/verify-teacher-tasks-browser.mjs`。使用 `scripts/verify-demo-acceptance.mjs` 及后者浏览器入口加载的 `scripts/verify-book-detail.mjs`。

**Interfaces:** 以 `git rev-parse HEAD` 的结果绑定所有验收记录。HTTP 测试所需的 `TEST_ORIGIN` 由临时服务提供。

- [x] 记录候选提交并用临时 SQLite 初始化空库。运行 `npm.cmd run typecheck` 与 `npm.cmd run build`，两项退出码为 0。
- [x] 在 `scripts/verify-teacher-tasks-browser.mjs` 的浏览器路径增加独立的两词学习组。浏览器第一次提交第 1 题时，把请求发到临时服务，确认服务端成功保存，再让浏览器端收到一次网络错误。在重试前，通过同一学生身份查询当前题为第 2 题，浏览器仍显示第 1 题和错误提示。随即在页面重提第 1 题的同一答案，断言恢复为第 2 题并清除错误，教师任务通过数仍为 `1 / 2`，第 1 词的复习排期与重试前一致。
- [x] 在同一候选运行 `node scripts/verify-teacher-tasks-browser.mjs --http-only` 和 `node scripts/verify-teacher-tasks-browser.mjs`。保留原单词组的发布、接收、跨日、复习与跨组重试场景。单列新增的浏览器响应丢失恢复结果。若候选改动导致现有脚本的匹配失效，同步修相应匹配。
- [x] 在同一候选运行 `npm.cmd run verify:12`。以该命令运行的 Task 01 集成用例作为同组重试的接口证据，以新增浏览器场景作为页面恢复证据。该命令也运行引用 `verifyDetailWrites` 的 Demo 浏览器脚本。核对首页自主目标、复习完成分流、词书「保存并返回」、私有词书隔离和 Excel 导入，并保留根路径与 `/vocabulary` 的旧功能结果。
- [x] 记录命令、候选提交、结果及尚未通过的场景。候选的所有本地验收通过后更新原 Task 06 本地待办。保留先前独立分支的 133 项测试记录。

### Task 07: 用真实宿主独立验收发布与首次接收

**Files:** `lib/student-identity.ts`、`lib/host-teacher-tasks.ts`、`app/api/host/teacher-tasks/route.ts`、`docs/teacher-task-acceptance.md`。实际宿主适配文件按获确认的宿主契约定位。

**Interfaces:** 沿用原 Task 02B 的身份、授权、同步应答及词书编号和版本契约。向 08 交接最终候选提交、宿主与外部配置版本、词书版本以及该组合的发布和接收结果。

- [ ] 在候选本地通过后，确认真实宿主登录、教师选人授权、同步应答和正式有序词库。用本阶段新建测试学生和正式词书预览记录开展验收。
- [ ] 若新增或修改候选中的宿主适配代码，记录更新后的候选提交，在该提交上重跑 06 的类型检查、构建和受影响的回归。若本次仅更新候选之外的宿主配置，保留 06 验收过的提交并记录实际配置版本。
- [ ] 在宿主验证发布成功及首次接收。核对选择范围与实际词条顺序、越界保留填写值、未选学生不可见、越权发布被拒、同任务重试保留原记录和变更冲突。
- [ ] 在有代码更新时，确认发布和首次接收均由更新后的候选完成。记录脱敏任务编号、最终候选提交、构建和回归结果、宿主配置与词书版本。通过后更新原 Task 02B 的待办，并将该组合交给 08。

### Task 08: 在真实宿主验收当前版本完整流程

**Files:** `docs/teacher-task-acceptance.md`、`docs/superpowers/plans/2026-12-11-teacher-vocabulary-tasks.md`。

**Interfaces:** 使用 07 最终确认的候选提交、宿主与外部配置版本、身份授权契约和词书版本。以宿主验证库当前版本的初始化方式为准。

- [ ] 核对实际部署与 07 交接的提交和配置版本一致。在宿主验证环境创建空库并初始化当前结构。用新建学生和真实宿主身份完成发布、接收和第一组学习，记录原批次、任务进度、首次学会和自主进度。
- [ ] 验证刷新、返回首页重入、跨日续做、复习重新排期和答题重试。核对同组及跨组重试取回历史结果，当前游标和进度正确。用第二名学生核对任务、答题与复习隔离。
- [ ] 记录最终候选提交、宿主及外部配置版本、词库版本、验证库初始化方式和结果。按原 Task 06 的正式验收项登记结果。

### Task 09: 降低浏览器验收脚本对源码文本的依赖

**Files:** `scripts/verify-teacher-tasks-browser.mjs`、`scripts/verification-server.mjs`。复用 `lib/student-identity.ts` 和 `lib/host-teacher-tasks.ts` 的测试可调用入口。

**Interfaces:** 现有 `node scripts/verify-teacher-tasks-browser.mjs` 和 `--http-only` 命令保持可用。

- [ ] 盘点临时副本里身份、授权和时间的文本匹配，选择一处可通过现有注入入口覆盖的匹配点，保持正式代码的身份边界。
- [ ] 在临时回环验证服务内集中该处的测试注入和可控时间。其余已能运行的匹配按同样方式逐步处理。
- [ ] 运行现有 HTTP 和浏览器入口，确认两名学生、跨日及重试断言仍通过。独立提交该维护改动。
