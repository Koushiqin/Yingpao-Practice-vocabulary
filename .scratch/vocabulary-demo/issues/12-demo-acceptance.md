# 12: 初始化、重置和验收本地 Demo

**What to build:** 单人可在开发机从可配置入口完整演示背词流程。

**依赖** 07 查找并添加系统词条、XLSX 模板上传与预览确认、10 编辑释义、移除词条与删除词书、11 设置每日目标并查看连续学习天数

**Status:** complete

- [x] 对照任务 01 记录的宿主浅蓝参考页，检查 Demo 首页、词书、学习和复习页面的背景、按钮、卡片、文字及状态反馈，确认延续宿主视觉风格。

- [x] 预置待学、今日到期和逾期场景。
- [x] 普通重跑补齐内置样例并保留进度。显式重置只恢复演示账号并按当天生成到期数据。
- [x] 浏览器验收选词书、学习、复习、XLSX 模板上传与确认、续做和词书整理。
- [x] 搜索系统词条并加入自建词书，验证同一词条跨书共享进度。
- [x] 让进行中的新词组包含一个只属于待停用词书的未完成词，并保留另一本词书为启用状态。停用该词书后离开并重新进入，确认续做的是原组，该词仍在原组中且可完成。下一组只从仍启用的词书抽取。

## 执行计划

**目标** 完成本票上述验收条件。

**规格** 参照 `docs/vocabulary-demo-spec.md` 和 `docs/vocabulary-demo-design.md`。沿用 SQLite、Prisma、TypeScript 和服务端 Asia/Shanghai 学习日。

**实施文件** `prisma/seed.ts`、`scripts/reset-demo.ts`、`scripts/verify-demo-acceptance.mjs`、`scripts/verify-demo-acceptance-browser.mjs`、`tests/demo-reset.test.mjs` 和 `tests/demo-acceptance-runner.test.mjs`。

**接口与依赖** 提供可重复初始化、演示账号重置和最终验收，复用 07、XLSX 导入、10 和 11 的功能。

- [x] 实现普通初始化补齐样例且保留进度，显式重置仅恢复演示账号并生成今日到期和逾期数据。
- [x] 编写浏览器验收，覆盖学习、复习、XLSX 导入、搜索加入和跨书共享。
- [x] 用只属于被停用词书的未完成词验证原组续做及下一组来源。
- [x] 对照 01 的宿主浅蓝参考页检查首页、词书、学习和复习，并验证重置与普通重跑。

- [x] 运行项目类型检查及本票相关测试，确认通过并记录结果。

## 验收记录

2026-12-09 在当前工作区执行 `npm.cmd run verify:12`，退出码为 0。临时数据库上的重置集成测试 5/5 通过，覆盖两条跨账号级联冲突、事务回滚、固定上海学习日和重复重置。默认入口及 `/vocabulary` 各通过 86 项回归，Chrome 的 Demo 与 XLSX 场景均通过。

- [完整验收日志](../../../.superpowers/sdd/13-demo-reset-and-acceptance/verify12.log)
- [默认入口复习反馈截图](../../../.superpowers/verify-12/2026-12-09T11-35-33-058Z-48188/screenshots/root/review-feedback.png)
- [路径前缀移动端学习截图](../../../.superpowers/verify-12/2026-12-09T11-35-33-058Z-48188/screenshots/vocabulary/learn-360.png)

同一截图目录还保存了两个入口的四页移动端与桌面截图。日志与截图为本地验收产物。
