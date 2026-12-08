# 09: 查看和筛选已学词

**What to build:** 从全部已学和词书筛选视图回顾已学词。

**Blocked by:** 02 从内置词书学会第一个词

**Status:** ready-for-agent

- [x] 默认按首次完成时间倒序，可按正序或字母排序。
- [x] 全部视图按词条去重，查看不改变排期及统计。

## 执行计划

**目标** 完成本票上述验收条件。

**规格** 参照 `docs/vocabulary-demo-spec.md` 和 `docs/vocabulary-demo-design.md`。沿用 SQLite、Prisma、TypeScript 和服务端 Asia/Shanghai 学习日。

**计划涉及文件** `app/learned/page.tsx`、`app/api/learned/route.ts`、`lib/learned.ts`。路径为本计划约定，实施时沿用已有对应文件。

**接口与依赖** 消费 02 首次学习记录和词书成员关系；提供分页已学列表。

- [x] 编写跨书去重、词书筛选、时间正倒序和字母排序测试。
- [x] 实现查询及页面，默认首次完成时间倒序。
- [x] 检查查看前后复习排期及统计一致，运行测试。

- [x] 运行项目类型检查及本票相关测试，确认通过并记录结果。
