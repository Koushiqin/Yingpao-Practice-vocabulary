# 05: 创建自建词书并手动加词

**What to build:** 创建空词书、手动加词并控制新词来源。

**Blocked by:** 02 从内置词书学会第一个词

**Status:** ready-for-agent

- [x] 验证同书自定义词去重、同拼写不同释义及系统词与自定义词共存。
- [x] 启用后可抽取新词，停用后新建组按其余已启用词书抽取。停用后续做原组的联动由任务 12 验收。

## 执行计划

**目标** 完成本票上述验收条件。

**规格** 参照 `docs/vocabulary-demo-spec.md` 和 `docs/vocabulary-demo-design.md`。沿用 SQLite、Prisma、TypeScript 和服务端 Asia/Shanghai 学习日。

**计划涉及文件** `app/books/page.tsx`、`app/books/[id]/page.tsx`、`app/api/books/route.ts`、`lib/books.ts`。路径为本计划约定，实施时沿用已有对应文件。

**接口与依赖** 使用 01 词书模型及 02 新词抽取；提供自建词书、手动添加和启停。

- [x] 编写同书大小写去重、不同释义共存和停用影响下一组的测试。
- [x] 实现创建空词书、手动录词、归一化去重与启停。
- [x] 连接新词抽取的启用来源；停用后原组联动由 12 验收。
- [x] 运行测试并通过页面创建和启用词书。

- [x] 运行项目类型检查及本票相关测试，确认通过并记录结果。
