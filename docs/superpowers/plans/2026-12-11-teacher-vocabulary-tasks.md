# 教师背词任务 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让教师从宿主发布有序词书范围，学生以本人身份接收、按日学习、续做补学并查看任务、自主目标与复习进度。

**Architecture:** 宿主负责教师授权、选人、预览及发布，模块接收已授权的同步请求并保存版本化范围与名单。新词开组在同一事务内固定每日批次、词卡来源与任务关系，答题在同一事务内结算任务和共用复习进度，页面读取已保存的状态。

**Tech Stack:** Next.js App Router、React、TypeScript、Prisma 6、SQLite、Node.js 24、node:test、现有浏览器验收脚本。

**Spec:** [教师背词任务 Spec](../../12-11开会改动/教师背词任务-spec.md) · [12-11 改动需求汇总](../../12-11开会改动/12-11改动需求汇总.md)

**合并前复核**　待处理事项见 [审查结果与修改建议](../../12-11开会改动/教师背词任务-审查结果与修改建议.md)。Task 02 下列接口记录原交付。配额规则收敛时，以 `taskQuotaOn` 为共同入口，移除仅供测试调用的 `taskSchedule`，使用实际组卷验证余数分配和逾期末日配额。

## Global Constraints

- 学习日按服务端 `Asia/Shanghai` 的自然日计算，包含开始日和周末。
- 起始位置、总词数和计划天数为正整数，结束位置须在选定版本内，计划天数不得超过总词数。
- 每位学生、每份任务、每个学习日最多生成一份批次。
- 当前组的词卡及归属固定，新任务、启用词书和学习设置变化从下一组生效。
- 保留既有首次学会记录及依赖它的历史统计。沿用现有题型与复习间隔。
- 教师界面、班级管理和选人留在宿主。首期无撤回、删除、原地修改、教师进度报表、领取或推送。
- 正式环境的身份、授权与同步应答以宿主确认的契约为准。开发和集成测试使用受控身份和有序词库。
- 各任务使用临时 SQLite 数据库和可控时间，沿用项目既有迁移及集成测试办法。每个任务结束时运行其指定验证并单独提交对应文件。

## Review Focus

- 无会话或伪造学生 ID 的请求无法读写别人的学习数据。见 01。
- 同 ID 并发同步只发布一次，名单换序允许重试，冲突不修改已经保存的记录。见 02。
- 错答旧复习题与教师答对并发时，教师通过提交后的次日排期保持有效。见 03。
- 上海午夜前两个标签页打开学习，午夜后续做仍使用原组和原批次；新组按实际开组日判断。见 04。
- 已完成的旧批次和主动自学的通过结果，刷新后仍分别用于每日状态与自主计数。见 05。

---

## 文件职责

| 文件 | 职责 |
| --- | --- |
| `lib/student-identity.ts`、`lib/host-teacher-tasks.ts` | 模块学生身份解析、宿主同步边界和请求校验 |
| `prisma/schema.prisma`、`prisma/migrations/` | 词书版本和发布范围、任务及名单、批次和通过记录、词卡来源 |
| `lib/teacher-task-range.ts`、`lib/teacher-tasks.ts`、`lib/teacher-task-batches.ts` | 版本范围与配额、发布与只读查询、开组与任务结算 |
| `app/api/host/teacher-tasks/route.ts`、`app/teacher-tasks/page.tsx`、`lib/routes.ts` | 宿主同步入口、学生任务页及导航 |
| `lib/learn-rounds.ts`、`lib/learn-rounds-contract.ts`、`lib/learning.ts`、`lib/review.ts` | 创建或续做学习组、旧组兼容、答题事务与复习队列 |
| `lib/statistics.ts`、`app/page.tsx`、`app/learn/rounds-card.tsx` | 自主目标、今日计划与学习入口反馈 |
| `tests/teacher-task-*.test.mjs`、`scripts/verify-teacher-tasks-browser.mjs` | 按用户路径验收同步、学习、复习和页面状态 |

## 工单拆分

以下条目是 GitHub 工单草案。以编号表示依赖，批准后发布时换为 GitHub 原生阻塞关系。工单正文使用对应任务的交付结果和验收场景，文件和实现步骤留在本计划中。目标仓库为 `Koushiqin/Yingpao-Practice-vocabulary`，工单使用 `ready-for-agent` 标签。

### Task 01: 学生以独立身份使用现有学习流程

**Blocked by:** 无。

**交付结果：** 两位学生分别打开首页、学新词、复习和已学页，看到并修改自己的数据。已有演示记录和升级前已打开的学习、复习组仍可继续。

**Files:** 新建 `lib/student-identity.ts`、`tests/teacher-task-identity.test.mjs`。修改 `prisma/schema.prisma` 并新增身份映射迁移，修改 `app/page.tsx`、`app/settings/page.tsx`、`app/learned/page.tsx`、`app/review/page.tsx`、`app/api/{learn,review,learned,sessions}/`，以及 `lib/{study-request,sessions,learning,learn-rounds,review,statistics,learned,questions}.ts` 中的用户作用域。

**Interfaces:** `requireStudent(request?: Request): Promise<{ userId: string }>` 在路由或服务端页面边界解析身份。其宿主解析器接受 `request?: Request`，返回 `Promise<{ userId: string } | null>`。业务函数从边界接收明确的 `userId: string`，事务回调沿用同一值。新增 `resolveOrCreateStudent(tx: Prisma.TransactionClient, hostStudentId: string): Promise<{ userId: string }>`，同步和首次登录共用。测试替身由服务端测试配置注入。

- [x] 写隔离回归，断言 `assert.notEqual(aliceGroup.sessionId, bobGroup.sessionId)`、`assert.equal(bobSubmittingAliceQuestion.status, 409)`、`assert.equal(anonymous.status, 401)`。用已有升级测试的数据验证旧组 ID、题目与已保存进度可以延续。并发以同一宿主 ID 解析身份时，断言返回同一模块用户 ID。
- [x] 运行 `node --import tsx --test tests/teacher-task-identity.test.mjs`，预期在学生隔离断言失败。
- [x] 从路由和页面逐个传递身份。固定演示账号只在显式演示模式启用。宿主模式下，缺失或无法验证的宿主身份直接拒绝。已验证的宿主学生 ID 复用现有映射，首次解析时原子建立唯一映射，并发请求复用同一模块用户。保留历史记录关联的用户 ID，禁止从客户端 JSON 或任意身份头直接建立身份。私有词书与导入由 07 迁移。正式验证器接线由 02B 完成。
- [x] 运行 `node --env-file=tests/demo.env --import tsx --test tests/teacher-task-identity.test.mjs tests/learn-rounds.test.mjs tests/session-resume.test.mjs` 和 `npm run typecheck`，退出码均为 0。
- [x] 在本地分支 `codex/teacher-task-01` 提交 `295da57`，提交说明 `refactor: scope vocabulary flows to the current student`。

### Task 02: 宿主发布范围，学生查看本人收到的任务

**Blocked by:** 01。

**交付结果：** 宿主可同步已授权的范围和名单。学生在首页进入任务页，查看本人任务，包括未生效任务的范围与日期。

**Files:** 新建 `lib/teacher-task-range.ts`、`lib/teacher-tasks.ts`、`lib/host-teacher-tasks.ts`、`app/api/host/teacher-tasks/route.ts`、`app/teacher-tasks/page.tsx`、`tests/teacher-task-publish.test.mjs`；修改 `prisma/schema.prisma`、新增迁移，修改 `app/page.tsx`、`lib/routes.ts`。

**Interfaces:** `resolveTaskRange(tx: Prisma.TransactionClient, input: { bookId: string; version: string; startPosition: number; wordCount: number }): Promise<{ wordIds: string[]; bookTitle: string }>`；`taskSchedule(startDay: string, wordCount: number, plannedDays: number): { deadline: string; quotas: number[] }`；`syncTeacherTask(input: TeacherTaskInput): Promise<{ taskId: string }>`；`listStudentTeacherTasks(userId: string, now: Date): Promise<StudentTeacherTask[]>`。内部同步输入含 `taskId, bookId, version, publishedAt, startDay`（字符串）、`startPosition, wordCount, plannedDays`（整数）、`studentIds: string[]`。学生任务视图含 `taskId, bookTitle, version, startDay, deadline, startPosition, wordCount`，进度字段由 03、04 增补。宿主协议由本任务的宿主验收阶段映射到该输入；开发接口的成功、校验失败、内容冲突分别用 200、400、409。

- [x] 写范围、重试、页面读取测试。断言 `assert.deepEqual(range.wordIds, orderedIds.slice(1, 101))`、`assert.equal(outOfBounds.status, 400)`、`assert.equal(corrected.status, 200)`（100 词从 95 起取 10 或 6 词）、`assert.equal(tooManyDays.status, 400)`（3 词 5 天）。同 ID 并行提交、名单换序断言成功响应相同；改名单、版本、范围或日期断言 409；追加新 ID 后两份任务独立；未选中的学生看不到原任务。使用尚无模块账号的宿主学生 ID 同步，断言首次登录可见同一任务。再覆盖同步与首次登录并发，只有一份接收记录。
- [x] 运行 `node --import tsx --test tests/teacher-task-publish.test.mjs`，观察到同步接口缺失和任务页缺失时的回归失败。
- [x] 建立不可变词书版本顺序及任务选词快照，对可信名单中的学生复用 01 的身份映射，在发布事务中建立尚不存在的模块用户及接收记录；任务与名单均保存后才确认成功。稳定 ID 加唯一约束，按名单集合比较内容；同内容返回原确认，冲突保留原值。日期、范围和配额校验复用同一业务入口。无效的上海自然日和空接收名单返回 400。任务页只读，显示范围、开始日和截止日；进度随 03、04 接入。范围校验反馈给宿主，保留填写项由宿主处理。
- [x] 将 `TEST_ORIGIN` 指向临时演示服务后，运行 `node --import tsx --test tests/teacher-task-publish.test.mjs tests/bootstrap.test.mjs` 和 `npm run typecheck`，退出码均为 0。
- [x] 在本地分支 `codex/teacher-task-01` 提交 `8b5de76`，提交说明 `feat: publish and view teacher vocabulary tasks`。

### Task 02B: 独立验收宿主发布和首次登录接收

**Blocked by:** 02，以及宿主提供真实身份、授权与同步契约、正式有序词库。02 的本地切片通过即可关闭其工单。

**交付结果：** 在受控宿主环境验证教师发布与学生接收，无需等待学习功能。正式对学生开放仍须通过 06。

**Files:** 修改 `lib/student-identity.ts`、`lib/host-teacher-tasks.ts`、`app/api/host/teacher-tasks/route.ts`，按联调契约补充正式版本词库的载入入口。

**Interfaces:** 使用 01 的 `requireStudent`、`resolveOrCreateStudent` 和 02 的 `syncTeacherTask`。按双方确认的接口校验宿主身份与发布权限，映射请求和成功、冲突结果。

- [ ] 受控环境使用现有演示学生及尚无模块身份的测试学生，先交付本地发布与接收切片。正式宿主身份、授权契约与有序词库就绪后，接入真实身份验证、同步认证和正式词库，独立验收班级筛选及选人、预览与实际选词一致、范围越界保留输入、仅指定学生可见、首次登录直接接收和越权发布被拒。重复发送同一任务确认仍为同一份发布记录，名单或范围变化返回冲突。
- [ ] 记录真实宿主的词书版本、任务编号和验收结果。此阶段不等待 05。实际答题后重试仍保留进度的断言，在 03 本地和 06 真实全链路中验证。

### Task 03: 完成一份教师任务并同步更新复习

**Blocked by:** 02。02B 可并行。

**交付结果：** 学生从现有「学新词」入口学习一份已生效任务，答对或自评通过后任务页更新进度；再次通过旧词时，现有复习队列同步调整。

**Files:** 新建 `lib/teacher-task-batches.ts`、`tests/teacher-task-study.test.mjs`，修改 `prisma/schema.prisma`、新增迁移，修改 `lib/{teacher-tasks,learn-rounds,learn-rounds-contract,learning,study-request,review,word-maintenance}.ts`、`app/learn/rounds-card.tsx`、`app/teacher-tasks/page.tsx`。

**Interfaces:** `getTeacherCardsForNewGroup(tx, userId: string, now: Date): Promise<Array<{ wordId: string; batchIds: string[] }>>`；`recordTeacherPass(tx, input: { itemId: string; userId: string; answeredAt: Date }): Promise<boolean>` 返回该卡是否关联教师批次；`resetReviewAfterTeacherPass(tx, userId: string, wordId: string, answeredAt: Date): Promise<void>`。其中 `tx` 为 `Prisma.TransactionClient`。

**任务衔接**　01 提供学生身份与学习事务，02 提供接收名单和发布时固定的词条顺序。03 在两条学习入口共用的 `newLearnItems` 中接入教师词，并保存卡片所归属的批次、原批次日期和实际通过时间。04 在已有记录上扩展多任务合并、跨天与逾期。05 在同一入口接入自主补组及每日状态。07 迁移词书维护的身份时需保留教师来源保护。02B 可并行完成真实发布联调，06 再验收发布、接收、学习与复习的完整流程。

- [x] 写完整答题路径测试。断言浏览、答错后任务通过数为 0，释义通过或揭晓自评通过后为 1，重复提交答题或重新同步相同任务后仍为 1。旧词断言 `assert.equal(after.firstLearnedAt, before.firstLearnedAt)`、`assert.equal(after.dueOn, "2026-12-12")`（上海 12 月 11 日通过）。分别覆盖尚未出题、已出题未答、答错待重测、移除最后一词、旧题首次提交被拒和已保存错答原样重试。并发教师答对与复习错答后，次日排期仍有效。
- [x] 写单任务的开组与兼容测试。断言只看首页和任务页不会创建批次，首次开组才生成；同日并发首次开组返回同一组与同一批，刷新或续做仍返回原组。升级前的组保留原题和进度，旧入口仍能新建组时按相同规则优先选教师词。进入下一组后重试上一组最后一题，返回原答题结果，当前卡、任务进度和复习排期保持不变；改答案、换学生则拒绝。
- [x] 验收教师任务的同日多组学习。两个算例各只发布一份教师任务，当天没有旧批次待续做，组内没有自主补词，学生每组容量为 10 且每组全部通过。老师布置 500 词、计划 5 天时，当天 100 词沿用同一份批次，按发布时固定的词书顺序分 10 组完成，进度依次为 10 / 100、20 / 100，直至 100 / 100。当天配额为 50 词时，同一组容量下分 5 组完成。两个算例均验证批次完成后当天再学一组，该任务当天不再出词。
- [x] 运行 `node --import tsx --test tests/teacher-task-study.test.mjs`，先观察到批次视图缺失、旧复习排期未重置和跨组重试返回 409，再逐项修复。
- [x] 将教师批次选择用于分轮入口及旧入口的实际新组创建，两条路径共用开组事务约束。首页和任务页只查询；实际首次开组才保存批次，以学生、任务、学习日唯一约束处理竞争，返回已提交的有效组。续做时返回原组，同日开后续组时按学生设置的组容量从已保存的当日批次继续取尚未通过的词。保存词卡到批次的关联，以学生、任务、词条约束重复完成。答题、原批次进度、首次学会、复习排期和待答词移除使用同一事务，复习提交同时检查待答项仍有效，先校验用户、题目和提交标识，再检查是否有同答案的已保存提交；对新提交才校验原组活跃及题目有效。分轮响应携带已保存的答题结果，界面不把历史响应当成当前组游标。最后一个待答项移除时结束复习组。移除个人词书来源时，保留已有教师来源的待学卡。已存在的分轮组和旧版组继续按原题及原进度续做，缺少任务关联的旧卡按自主来源处理。
- [x] 运行 `node --env-file=tests/demo.env --import tsx --test tests/teacher-task-study.test.mjs tests/due-review.test.mjs tests/self-assessment.test.mjs tests/learn-rounds.test.mjs tests/edit-and-remove.test.mjs` 和 `npm run typecheck`，退出码均为 0。临时演示服务的全量回归通过 118 项，生产构建通过。
- [x] 在本地分支 `codex/teacher-task-01` 提交 `ad897f5`，提交说明 `feat: complete teacher words and reschedule review atomically`。

### Task 04: 合并多份任务并支持跨天与逾期补学

**Blocked by:** 03。

**交付结果：** 每份任务独立续做旧批次，重叠词一张卡可以结算多个批次。任务页可查看今日计划、旧批次和逾期余量，浏览页面不会开批次。

**Files:** 修改 `lib/{teacher-task-range,teacher-tasks,teacher-task-batches,learning-day,learn-rounds}.ts`、`app/teacher-tasks/page.tsx`；新建 `tests/teacher-task-batches.test.mjs`。

**Interfaces:** 扩展 03 的 `getTeacherCardsForNewGroup`，继续返回有序词卡及全部批次 ID。新增只读 `readTeacherDay(tx, userId: string, now: Date): Promise<TeacherDay>`，其中 `TeacherDay` 含 `hasPlan: boolean`、`hasPending: boolean` 和各任务的日期化批次视图。任务视图携带计划数、实际抽取数、通过数、旧批次日期和剩余词数。

- [x] 写学习和只读页面场景。断言 100/10 配额为十个 10；103/10 为 `[11,11,11,10,10,10,10,10,10,10]`。12 月 11 日开始的 10 天计划截止 12 月 20 日并包含周末。A、B 各取 10、重叠 3 时断言卡数 17，两份各通过 10；同拼写不同 ID 分别出卡。首日缺席时次日仍抽 10，逾期余 12 按 10、2 补完。A 昨日待学 4 词与 B 今日批次并存，旧组归属保持原样，A 补完后下一组方可生成今日批次。首屏显示「今日计划 10 词，尚未开始」或「先续做昨日剩余 4 词」。上海午夜后继续原卡仍归原批次，多任务并发开组不产生重复批次。
- [x] 运行 `node --env-file=tests/demo.env --import tsx --test tests/teacher-task-batches.test.mjs`，先观察到任务页缺少今日计划及学习统计未切换到上海学习日，再逐项修复。
- [x] 实际新建组时为所有符合条件的任务生成或重用批次，沿用 03 的批次唯一约束与开组事务。用截止日、发布时间排序，二者相同以任务 ID 固定顺序。每任务先按正式顺序取尚未通过词，共享词按最先出现的位置入组并保留全部适用批次 ID。当天已开、可开、待续或今天补完的旧批次均进入只读视图。正式任务的学习日固定上海时区，和同一宿主环境下的自主及复习日期口径保持一致。
- [x] 运行 `node --env-file=tests/demo.env --import tsx --test tests/teacher-task-batches.test.mjs tests/teacher-task-study.test.mjs tests/teacher-task-publish.test.mjs` 和 `npm.cmd run typecheck`，18 项定向测试全部通过，类型检查退出码 0。
- [x] 在本地分支 `codex/teacher-task-01` 提交 `da72aa3`，提交说明 `feat: merge and resume teacher task batches`。

### Task 05: 自主补组及今日学习状态

**Blocked by:** 04。

**交付结果：** 首页和学习页展示相同的自主目标进度。学生可按目标补组，并能区分本组完成、今日学习完成、今日无学习计划和自主词不足。

**Files:** 修改 `prisma/schema.prisma`（现有历史卡缺少来源字段时新增可兼容迁移）、`lib/{statistics,learning,learn-rounds,learn-rounds-contract}.ts`（两条新开组路径共用补组规则）、`app/page.tsx`、`app/learn/rounds-card.tsx`；新建 `tests/teacher-task-daily-plan.test.mjs`。

**Interfaces:** `readDailyLearningPlan(tx, userId: string, now: Date): Promise<{ status: "pending" | "complete" | "no-plan" | "insufficient"; autonomousGoal: number | null; autonomousPassed: number; canContinueAutonomous: boolean }>`。分轮学习的状态响应新增今日计划视图；`continue-autonomous` 为显式请求动作，与现有组游标的所有权检查共用。

- [x] 写混合组和状态测试。断言容量 20、教师余 8、自主余 4 时共 12 卡；目标 5、通过 5 个教师新词时首次学会为 5、自主通过为 0；目标留空时教师组只有 8 词，主动自学才选自主词。覆盖重复自主答题不增加计数、候选不足保留未达标、在途组遇新任务或设置变更仍使用原词卡。当天做完最后一批或只补完昨日批次时，答题后、刷新后及从首页重入都断言「今日学习完成」。
- [x] 运行 `node --env-file=tests/demo.env --import tsx --test tests/teacher-task-daily-plan.test.mjs`，先观察到混合组只有 8 张卡、学习响应缺少每日计划，再逐项修复。
- [x] 按教师卡优先、当日自主余量及已启用词书未学词补组，按词条 ID 排除重叠。通过记录以入组来源和实际通过日计算，同词同日只计一次；旧版自主通过记录按既有 LEARN 提交回读，无需改写首次学会时间。首页和学习页复用今日计划查询，按 04 的教师视图判断待学与完成。保留现有学习组续做及单组结果，提供有候选词时的「继续自主学习」。
- [x] 运行 `node --env-file=tests/demo.env --import tsx --test tests/teacher-task-daily-plan.test.mjs tests/daily-goals.test.mjs tests/learn-rounds.test.mjs tests/session-resume.test.mjs` 和 `npm.cmd run typecheck`。扩展定向回归通过 36 项，隔离演示服务的全量回归通过 129 项，类型检查及生产构建通过。
- [x] 在本地分支 `codex/teacher-task-01` 提交 `9b89261`，提交说明 `feat: show daily learning plan and fill autonomous goals`。

### Task 07: 私有词书与导入按学生身份隔离

**Blocked by:** 01。可与 02–05 并行。

**交付结果：** 两位学生各自管理、启用及导入词书。另一位学生无法读取或修改对方的私有词书，也无法使用对方的导入预览或确认记录。

**Files:** 修改 `app/books/`、`app/api/{books,words,import}/` 及 `lib/{books,words,word-maintenance,xlsx-preview,xlsx-confirm}.ts`。新建 `tests/teacher-task-book-isolation.test.mjs`。与 03 在词条维护处汇合时，保留教师来源保护和用户作用域。

**Interfaces:** 复用 01 的 `requireStudent(request?: Request): Promise<{ userId: string }>`，各词书和导入入口接受边界解析出的 `userId`。

- [x] 写双学生集成测试。断言乙看不到甲的私有词书，且无法改名、启用、删词或确认甲的导入预览；两位学生各自的导入、启用和学习仍可完成。
- [x] 运行 `node --env-file=tests/demo.env --import tsx --test tests/teacher-task-book-isolation.test.mjs`，先观察到另一位学生的私有词书在列表可见，以及外部账号提交他人导入预览成功，再分别修复。
- [x] 给词书、词条与导入路径传入验证后的身份，校验所有权与可见范围，再执行读取、修改和导入重放。保留系统词书共享与显式演示模式。
- [x] 运行 `node --env-file=tests/demo.env --import tsx --test tests/teacher-task-book-isolation.test.mjs tests/custom-books.test.mjs tests/xlsx-study-snapshots.test.mjs tests/edit-and-remove.test.mjs` 和 `npm.cmd run typecheck`。扩展定向回归通过 30 项，隔离演示服务的全量回归通过 132 项，类型检查及生产构建通过。
- [x] 在本地分支 `codex/teacher-task-01` 提交 `e2e3c71`，提交说明 `refactor: isolate private books and imports by student`。

### Task 06: 正式环境当前版本全链路验收

**Blocked by:** 05、07、02B。正式验收需确认宿主验证环境及新建数据库的初始化方式。

**交付结果：** 在空验证库初始化当前版本表结构，使用真实宿主身份与正式词库，验证学生接收、学习、复习与重新进入的完整流程。验收数据由当前版本生成。旧账号、旧组和旧作答迁移移出本阶段正式验收范围。

**Files:** `scripts/verify-teacher-tasks-browser.mjs`、`docs/teacher-task-acceptance.md`。浏览器验收继续使用现有脚本，随合并修正失效的匹配。

**Interfaces:** 使用 02B 验收过的宿主响应、认证和词书版本。使用 03–05 提供的学习、复习和计划入口，以及 07 的私有词书及导入入口。

- [x] 编写完整本地浏览器场景。甲从任务页开组、答对、刷新并从首页重入，核验进度和学习状态；同 ID 同内容重新同步后进度一致；乙看不到任务且不能提交甲的题目。覆盖跨天补学、旧复习词重排和已保存答题重放。
- [x] 教师任务分支在受控环境通过浏览器和 HTTP 全链路验收。Task 05、07 已交付。测试认证仅在临时回环服务的代码副本生效。
- [x] 在临时 SQLite 库复跑 01 前的迁移和旧数据场景，验证升级后继续旧学习组、复习题和答题重放，保留设置及到期进度。
- [x] 教师任务分支完成全量测试、`npm.cmd run typecheck`、`npm.cmd run build` 及 `node scripts/verify-teacher-tasks-browser.mjs`。隔离服务全量测试 133 项通过，类型检查、生产构建及本地浏览器验收均退出 0。
- [x] 在同一个合并候选上执行本地验收。验证空库初始化、类型检查、生产构建及新数据全链路，复跑首页自主目标、复习完成分流、词书「保存并返回」、私有词书隔离与 Excel 导入。 候选提交 `4643374`。
- [ ] Task 02B 通过后，在宿主验证环境初始化新库。使用真实宿主身份和正式词库运行当前版本的完整场景，核对新建学习组、答题和复习安排在刷新、重入及重试后的结果，并记录两名学生的隔离结果。
- [ ] 合并候选的本地验收与真实宿主全链路均通过后，登记正式验收结果并关闭联调工单。
- [x] 在本地分支 `codex/teacher-task-01` 提交本地验收脚本、迁移用例和任务页修复，提交 `e67bd5e`。

## 需求覆盖索引

| Spec | 任务 |
| --- | --- |
| Stories 1–13，发布、授权、范围与版本 | 01、02、06 |
| Stories 14–23，批次展示、选择、容量和去重 | 02、03、04 |
| Stories 24–30，自主目标和持久状态 | 05 |
| Stories 31–35，缺席、跨天与逾期 | 04、05 |
| Stories 36–42，在途组、结算、复习和重试 | 03、04、05 |
| 正式身份、词库与宿主发布接收 | 02B |
| 私有词书及导入的身份隔离 | 07 |
| 正式环境当前版本全链路验收 | 06 |

**执行顺序**　01 → 02 → 03 → 04 → 05。01 后可并行推进 07，02 后可在外部前置条件齐备时启动 02B。05、07、02B 齐备后进入 06。
