# 教师背词任务联调验收

## 本地验收

在独立合并候选中执行。验证脚本使用临时 SQLite 库、测试学生、合成有序词库和可控的上海学习日。测试认证与可控时间只存在于绑定回环地址的临时 Next.js 服务副本中。

```powershell
node scripts/verify-teacher-tasks-browser.mjs
node scripts/verify-teacher-tasks-browser.mjs --http-only
node scripts/verify-teacher-assessment-entry.mjs
node --env-file=tests/demo.env --import tsx --test tests/teacher-task-upgrade.test.mjs
npm.cmd run typecheck
npm.cmd run build
npm.cmd run verify:12
```

默认命令使用 Chrome、Chromium 或 Edge 执行浏览器验收。可用 `VOCAB_BROWSER_PATH` 指定已安装的浏览器路径。`--http-only` 使用相同的本地任务和学生身份检查 HTTP、服务端页面与学习状态，浏览器点击行为仍由默认命令验收。运行完整 `npm test` 时，使用项目现有临时服务工具提供 `TEST_ORIGIN`，使探活与导入切换测试命中本次工作树。

旧学习入口浏览器验收独立运行 `node scripts/verify-teacher-assessment-entry.mjs`。脚本在 `/` 和 `/vocabulary` 各验证两条路径。旧入口新开配置任务时收到专用 `409` 并转入分轮学习，已开启的旧组则先完成原题再进入分轮。两条路径均检查刷新后恢复同一分轮组。`verify:12` 的结果需配合该脚本的四条 `Passed` 记录使用。

本地迁移用例从 01 前的迁移集建立旧数据库，加入进行中的学习与复习、历史提交及旧设置，再使用当前迁移脚本升级。升级后通过公开端点核验会话 ID、题目、作答重放、到期日和容量，通过首页核验自主目标进度。

### 2026-12-15 合并候选结果

验收代码提交为 `4643374b08aa1192845b4b4a4f64565ebede4945`，基于 Task 03 `5bbfa12`，纳入 Task 04 `9fe5d7a`（候选内 `9cf635b`）和 Task 05 `ce496f5`（候选内 `4643374`）。

| 命令 | 同一候选的结果 |
| --- | --- |
| `node scripts/migrate.mjs` | 在临时空 SQLite 库应用全部 15 项迁移，退出 0 |
| `npm.cmd run typecheck`、`npm.cmd run build` | 均退出 0 |
| `node scripts/verify-teacher-tasks-browser.mjs --http-only` | 退出 0。发布、接收、跨日续做、复习重新排期及跨组重试通过 |
| `node scripts/verify-teacher-tasks-browser.mjs` | 退出 0。原有流程和下述响应丢失恢复均通过 |
| `npm.cmd run verify:12` | 重跑退出 0。重置 6 项，根路径和 `/vocabulary` 各 136 项回归，两条路径的 Demo 与 Excel 浏览器场景均通过 |

两词组的首题已在服务端保存时，浏览器仍停在第一题并显示网络错误。页面重提同一答案后恢复到第二题并清除错误，通过数保持 `1 / 2`，首词的到期日、复习阶段和待重测状态保持一致。临时屏蔽页面恢复时，新用例在等待第二题处失败。两条路径的接口回归均执行了 Task 01 的同组重试用例。

回归覆盖首页自主目标、复习完成分流、词书「保存并返回」、私有词书隔离及 Excel 导入。首轮 `verify:12` 在 `/vocabulary` 回归的临时服务预热阶段超时，同一提交重跑后所有本地项通过。独立教师分支 `e67bd5e` 的 133 项历史结果仍保留在原执行计划。

### 2026-12-16 多考核方式修复候选

本机验收代码为 `e3f60448249fb3ea47e8b6c52f7a6928eb5bb365`。独立旧入口脚本的四条场景均输出 `Passed`。

| 基路径 | 旧入口收到专用 409 后进入分轮 | 已开启的旧组完成后进入分轮 |
| --- | --- | --- |
| `/` | 通过，刷新恢复同一分轮组 | 通过，刷新恢复同一分轮组 |
| `/vocabulary` | 通过，刷新恢复同一分轮组 | 通过，刷新恢复同一分轮组 |

| 命令 | 结果 |
| --- | --- |
| `node scripts/verify-teacher-assessment-entry.mjs` | 退出 0，四个旧入口场景通过 |
| `node scripts/verify-teacher-tasks-browser.mjs` | 退出 0，逐题判定、原答案重放、分任务结算和暂停后整页刷新恢复通过 |
| `npm.cmd run verify:12` | 退出 0，类型检查和 6 项重置测试通过。双路径各 156 项回归通过，主流程和 Excel 浏览器阶段均通过 |
| `npm.cmd run build` | 退出 0，生产构建通过 |

独立审查发现，移除前序自主词后，教师题反馈可能显示移除前的题号。新增增量迁移保存提交时的显示题号，重放沿用该快照。旧库升级用例验证已有提交的历史字段保持原值，新增题号字段为空。

本次命令日志位于功能工作树的 `.superpowers/sdd/2026-12-15-teacher-task-assessments/`，文件名前缀为 `task-08-accepted-`。截图位于 `.superpowers/verify-12/2026-12-16T05-50-02-064Z-27616/screenshots/`，两个基路径各 9 张。

### 2026-12-16 二次审查修复候选

本机验收代码提交为 `7cb7158bead415f0fd67148aef3b65b05363c32a`，包含 Task 09–11。浏览器使用本机 Edge。

| 命令 | 结果 |
| --- | --- |
| `node --env-file=tests/demo.env --import tsx --test tests/teacher-task-assessments.test.mjs tests/teacher-task-publish.test.mjs tests/teacher-task-upgrade.test.mjs` | 26 项通过，覆盖题型校验、旧题分派、发布与旧库升级 |
| `node scripts/verify-teacher-assessment-entry.mjs` | 退出 0，根路径和 `/vocabulary` 各有两条 `Passed` 记录，刷新恢复同一分轮组 |
| `node scripts/verify-teacher-tasks-browser.mjs` | 退出 0，混合组反馈、原答案重放、身份拒绝和失效快照清理、普通冲突与断线后的原题恢复均通过 |
| `npm.cmd run verify:12` | 8 个阶段全部通过。类型检查、6 项重置测试、两个基路径各 157 项接口回归，以及两个基路径的主流程和 XLSX 浏览器验收均通过 |
| `npm.cmd run build` | 退出 0，生产构建通过 |

全量回归发现分轮测试把带原题归属的作答响应与纯状态响应直接比较。候选提交分别验证原题归属和轮次状态，并在同一提交上重跑四项本机验收命令。独立审查覆盖 `a878774..d86c4a9`，后续候选变更仅涉及上述测试断言。

最终运行日志位于功能工作树的 `.superpowers/sdd/2026-12-15-teacher-task-assessments/`，四项本机验收日志以 `task-11-candidate-` 开头。截图位于 `.superpowers/verify-12/2026-12-16T07-08-49-658Z-31880/screenshots/`，两个基路径各 9 张。

## 中文填空判分服务配置

本机验收默认使用模拟判分。省略 `VOCAB_GRADING_MODE` 或设置为 `mock` 时，模拟判分无需凭据，也不会发出 HTTP 请求。

本机模拟词表覆盖 `apple` 的「苹果」，以及 `bank` 的「银行」「河岸」和已收录的等价表达。模拟词表查找忽略英文词条大小写，因此 `Bank` 可使用同一套中文义项。双栏英文输入仍按题目快照区分大小写，只忽略首尾空格。词书明示的中文义项和别名继续优先走本地精确匹配。进入模拟判分时，单独填写「金融机构」会判错，「办理存贷款的金融机构」可匹配「银行」义项。表外词未命中本地参考时会保留原题和原答案等待重试。使用开放词表的教师环境应配置可用的 `live` 判分服务。

要连接 Chat Completions 兼容服务，请在服务端配置以下变量。

| 变量 | 用途 |
| --- | --- |
| `VOCAB_GRADING_MODE` | 显式设置为 `live` 才会调用 HTTP 服务 |
| `VOCAB_GRADING_URL` | 完整的 Chat Completions HTTPS URL，包含供应商的接口路径。仅本机回环地址可使用 HTTP |
| `VOCAB_GRADING_MODEL` | 判分请求使用的模型名 |
| `VOCAB_GRADING_API_KEY` | 服务端持有的 API Key，通过 Bearer 鉴权头发送 |

请求超时为 10 秒。调用失败或返回不合规时，原题原答案可继续重试。判分请求的题目数据只有英文词、参考义项和学生答案。

运行 `node --env-file=tests/demo.env --import tsx --test tests/assessment-grading.test.mjs tests/teacher-task-fill-ins.test.mjs` 可核验默认模拟判分、两类参考范围下的六组判错与下一轮补考，并通过本机回环假服务验证 `live` 配置、请求、响应和超时。回环验收使用测试凭据和预设响应，覆盖判分接口行为。真实服务的判分效果需在对应环境验收。

## 五题型本机联合验收

四项验收命令使用同一代码候选 `ac507dd921eadfed8270a7bbd825dca87418a964` 和本机 Edge。判分使用本机回环假服务，音频使用测试 MP3。

| 命令 | 结果 |
| --- | --- |
| `node scripts/verify-teacher-tasks-browser.mjs` | 退出 0。同组完成五题型和自主词，验证固定选项恢复、听力答案隔离、判分失败后刷新恢复原答案、音频永久不可用后自动换题、错词去重、次轮补考、五项任务结算及次日复习 |
| `node scripts/verify-teacher-assessment-entry.mjs` | 退出 0。根路径和 `/vocabulary` 各通过旧入口跳转、已开旧组继续作答两项 |
| `npm.cmd run verify:12` | 八个阶段全部通过。类型检查、6 项重置测试、两条基路径各 176 项回归，以及两条基路径的主流程与 XLSX 浏览器验收均通过。两组回归均覆盖已发布旧选择题升级后新开组仍使用动态选项 |
| `npm.cmd run build` | 退出 0，生产构建通过 |

在临时服务副本中屏蔽联合场景的待判分恢复数据时，浏览器在「刷新后恢复原答案」断言处失败。最终候选已移除故障注入。独立终审发现超长输入可能锁住原答案，以及远程明文 HTTP 可能暴露凭据。最终候选在保存前限制填空每栏最多 500 个字符，并要求远程判分 URL 使用 HTTPS。两项回归均先失败后通过。

功能工作树的 `.superpowers/sdd/2026-12-16-teacher-task-five-assessment-methods/` 保存四份 `task-06-final-*.log`，以及联合场景截图 `task-06-final-five-methods.png`。双路径截图保存于 `.superpowers/verify-12/2026-12-16T12-40-58-097Z-54788/screenshots/`。

## 教师考核审查修复联合验收

四项命令均在 `codex/teacher-five-assessments` 的代码候选 `d3486636edf1eb543c0aa9ed83ec57b75fa7532b` 上运行。浏览器使用本机 Edge，判分使用本机回环假服务，听力使用测试 MP3。

| 命令 | 结果 | 日志文件 |
| --- | --- | --- |
| `node scripts/verify-teacher-tasks-browser.mjs` | 退出 0。同组五题型、判分失败后的原答案恢复和重试、永久缺素材后换题、错词回看和次轮结算均通过。音译中播放与换题在 `/` 和 `/vocabulary` 下均通过 | `task-6-teacher-browser.log` |
| `node scripts/verify-teacher-assessment-entry.mjs` | 退出 0。`/` 和 `/vocabulary` 各通过旧入口跳转和旧组恢复两项 | `task-6-legacy-entry.log` |
| `npm.cmd run verify:12` | 退出 0，全部 8 个阶段通过。类型检查和 6 项重置测试通过，两个基路径各通过 194 项回归，主流程和 XLSX 浏览器验收均通过 | `task-6-verify-12.log` |
| `npm.cmd run build` | 退出 0，生产构建通过 | `task-6-build.log` |

两条基路径的回归日志均记录了四字节伪头、截断末帧换题、两种参考范围下的六组中文判错与补考，以及结算响应丢失后的结果重放。

日志和五题型完成截图 `task-6-five-methods.png` 保存在教师工作树的 `.superpowers/sdd/2026-12-17-teacher-assessment-review-fixes/`。双路径主流程截图保存在 `.superpowers/verify-12/2026-12-17T06-57-17-722Z-21468/screenshots/`，其中 `root/` 和 `vocabulary/` 各有 9 张 PNG。

## 真实宿主验收

等 Task 02B 留下真实验收记录后，使用其宿主版本、身份和授权契约、同步响应契约及经核对的正式词书版本。约定目标数据库、测试环境和迁移方式后，在验证库内演练。保留经过脱敏的环境、版本及结果记录。

1. 在宿主发布带起止范围的任务并选择甲，保留乙为非接收人。记录任务编号、词书版本、预览顺序与同步结果。用真实宿主登录查看两名学生的任务页。
2. 甲从任务页进入学习，浏览并通过第一组，核对原批次、总进度和答题时间。刷新、返回首页并重新进入，确认组状态可以恢复。重复同步原请求后核对任务仍为同一份且已保存进度有效。
3. 乙的本人与作答入口只返回自己的信息。甲跨上海午夜续做原批次，核对教师任务中的旧词重排到次日，旧复习题无法推进，新组开始后重试已保存答题返回原结果。
4. 按宿主批准的流程初始化新建验证库。用当前版本生成的组、作答和复习安排验证刷新、重入与重试，记录验证库版本、初始化结果和两个账号的隔离结果。

真实宿主验收由审查修订计划的 Task 07 和 Task 08 继续，结果齐备后更新原执行计划 Task 06 的正式验收记录。
