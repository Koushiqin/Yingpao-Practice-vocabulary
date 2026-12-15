# 背单词 Demo

本地 Demo 使用 Next.js App Router、TypeScript、Prisma 和 SQLite。首页可进入词书列表，查看 SAT、雅思、托福和演示账号的自建词书及样例词条，也可以从已启用的内置词书学新词。

## 本地启动

使用 Node.js 24.x 和 npm 11.x。本项目的版本基准为 Node.js 24.18.0 和 npm 11.16.0。

```sh
npm ci
cp .env.example .env
npm run db:migrate
npm run db:seed
npm run dev
```

Windows PowerShell 可用 `Copy-Item .env.example .env`。如果 PowerShell 阻止加载 `npm.ps1`，请使用 `npm.cmd`。默认访问 `http://localhost:3000`。

本地演示使用 `VOCAB_IDENTITY_MODE=demo`。已有的本地 `.env` 可补上该配置。

`DATABASE_URL` 默认指向 `prisma/demo.db`。首次初始化创建演示账号、预选 SAT 词书，并准备待学、今日到期和逾期词条。重新运行初始化会补齐缺失的内置样例和成员关系，并保留已有学习进度、自建词书和词书启用设置。学习日默认按服务端 `Asia/Shanghai` 计算，可通过 `VOCAB_LEARNING_TIME_ZONE` 设置。

需要重新演示时，运行 `npm run db:reset-demo -- --confirm`。命令恢复当前 `DATABASE_URL` 中演示账号的默认词书及当日样例，并清除该账号的试学进度、词书、组、设置及导入记录。共享系统词库和其他账号的数据保留。若系统样例缺失，按命令提示先运行 `npm run db:seed`。

## 路径约定

| 页面 | 模块内路径 |
| --- | --- |
| 首页 | `/` |
| 词书 | `/books` |
| 学习 | `/learn` |
| 复习（后续票） | `/review` |
| 已学列表（后续票） | `/learned` |

在 `.env` 设置 `VOCAB_BASE_PATH=/vocabulary` 后，入口变为 `/vocabulary/`，词书变为 `/vocabulary/books`。应用内链接和静态资源路径由 Next.js 自动应用前缀。修改前缀后重启开发服务器，生产构建需要重新执行 `npm run build`。

## 检查

- `npm run typecheck` 检查路由类型和 TypeScript。
- `npm run verify:12` 使用临时数据库执行重置集成测试、默认路径和 `/vocabulary` 的接口回归，以及 Chrome 浏览器中的 Demo 和 XLSX 流程。可设置 `VOCAB_BROWSER_PATH` 指定 Chrome、Chromium 或 Edge。浏览器无法启动时，对应阶段显示「待验收」，命令返回非零。截图保存到终端输出的 `.superpowers/verify-12/` 子目录。
- `npm run build` 验证生产构建。
- `npm run test:learning` 使用临时 SQLite 数据库验证首次通过、重复提交和答错重测，无需手动启动应用。
- 开发服务器运行时，在另一个终端执行 `npm test`，运行学习集成测试并验证首页、词书和学习入口。默认检查 `http://127.0.0.1:3000`。使用路径前缀或其他端口时，在测试终端也设置对应的 `VOCAB_BASE_PATH` 和 `TEST_ORIGIN`。

样例清单见 [prisma/samples.ts](prisma/samples.ts)。词书归类和中文释义为项目演示自编内容。`predict` 的词根词缀标注参考 [American Heritage Dictionary](https://ahdictionary.com/word/search.html?id=P5560100)。
