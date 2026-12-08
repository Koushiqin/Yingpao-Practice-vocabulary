# 07: 查找并添加系统词条

**What to build:** 分页搜索系统词条并添加到指定自建词书。

**Blocked by:** 05 创建自建词书并手动加词

**Status:** ready-for-agent

- [x] 重复添加同一系统词条时跳过。
- [x] 跨书复用释义、标注和进度，抽组和统计只计一次。

## 执行计划

**目标** 完成本票上述验收条件。

**规格** 参照 `docs/vocabulary-demo-spec.md` 和 `docs/vocabulary-demo-design.md`。沿用 SQLite、Prisma、TypeScript 和服务端 Asia/Shanghai 学习日。

**计划涉及文件** `app/books/[id]/page.tsx`、`app/api/words/route.ts`、`lib/words.ts`。路径为本计划约定，实施时沿用已有对应文件。

**接口与依赖** 消费 05 自建词书；提供分页系统词搜索和成员添加。

- [x] 编写分页、重复添加及同一词跨书共享进度的测试。
- [x] 实现按拼写搜索系统词并加入指定自建词书，复用系统词 ID。
- [x] 确认新词抽组和首页统计对同一词只计一次。
- [x] 运行测试并从页面添加跨书词条。

- [x] 运行项目类型检查及本票相关测试，确认通过并记录结果。
