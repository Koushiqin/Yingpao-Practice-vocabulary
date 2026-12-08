# 01: 启动本地 Demo 并查看样例词书

**What to build:** 干净检出后可安装依赖、迁移、初始化并启动 Next.js、TypeScript、Prisma 和 SQLite 应用。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**后续前端任务的视觉基准：** 开始开发前登录[宿主网站](https://exam.1mpower.com/)，选取一至两个有代表性的浅蓝页面。记录参考页面及背景、主按钮、卡片、文字和状态反馈的用色与基础样式。宿主有可复用的主题变量时优先沿用，并将共用样式用于首页、词书、学习和复习页面。登录凭据单独获取。

- [x] 记录宿主浅蓝参考页，并建立供后续页面使用的共用主题样式。

- [x] 确定本地 Node.js 和包管理器版本，提供启动和基础检查命令。
- [x] 定义可配置模块入口及首页、词书、学习、复习、已学列表的路径约定。
- [x] 初始化演示账号和可追溯的样例词条，从首页进入词书列表可看到数据库中的数据。

## 执行计划

**目标** 完成本票上述验收条件。

**规格** 参照 `docs/vocabulary-demo-spec.md` 和 `docs/vocabulary-demo-design.md`。沿用 SQLite、Prisma、TypeScript 和服务端 Asia/Shanghai 学习日。

**计划涉及文件** `app/layout.tsx`、`app/page.tsx`、`app/books/page.tsx`、`app/globals.css`、`prisma/schema.prisma`、`prisma/seed.ts`、`package.json`。路径为本计划约定，实施时沿用已有对应文件。

**接口与依赖** 无；提供 Prisma 数据库连接、演示账号、可配置入口和共用浅蓝主题。

- [x] 确定 Node 和包管理器版本，初始化 Next.js、Prisma、SQLite 和基础检查脚本。
- [x] 依据宿主参考页记录配色，建立主题变量与首页、词书列表。
- [x] 定义词书、词条和成员关系，初始化三类词书及可追溯样例。
- [x] 在干净数据库运行迁移和初始化，启动应用，检查首页到词书列表及路径前缀。

- [x] 运行项目类型检查及本票相关测试，确认通过并记录结果。

## 执行结果

- 宿主参考页为 ExamGuru 教学首页，共用浅蓝变量见 docs/vocabulary-demo-theme.md。
- 独立目录验证 npm ci、首次迁移、连续两次初始化、类型检查和生产构建。
- 默认入口和 /vocabulary 前缀各通过一次 HTTP 验收，验证词书内容和样式资源。
- Chrome 在 360px 和 1440px 下通过首页到词书的导航检查。重新初始化保留演示进度、启用设置和自建词书变更，并补齐内置样例成员关系。
