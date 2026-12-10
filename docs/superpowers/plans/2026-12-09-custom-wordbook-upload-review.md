# 自定义词书上传审查整改 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 修复旧词选择题混入已归类释义和上传预览提示滞后，并完成审查列出的验收补充与局部整理。

**Architecture:** 在现有学习题生成入口过滤候选，并在 Excel 预览表单根据当前草稿呈现校验提示。服务端继续负责确认请求校验与落库。验收沿用隔离 SQLite、现有接口测试和 Chromium 脚本。

**Tech Stack:** Node.js 24.x、npm 11.x、Next.js、React、TypeScript、Prisma、SQLite、Node test runner、Chromium DevTools Protocol。

**Spec:** [上传规格](../../custom-wordbook-upload-spec.md)、[审查意见](../../custom-wordbook-upload-code-review.md)、[主题约定](../../vocabulary-demo-theme.md)。

## Global Constraints

- 只改本计划列出的文件及其对应审查事项。保持公开入口、请求及响应字段、数据库 schema、已存词书、学习排期和历史题快照兼容。
- 默认路径和 `/vocabulary` 均须可用。保留原版三张工作表、七列表头和模板网址。保留每单元最多 300 词、拼写最多 50 字符、Excel 默认 2,097,152 字节、确认请求默认 4,194,304 字节及原有解析保护。
- 保留跨单元同内容复用词条、同单元同拼写不同内容可分别保存、服务端原始行归属校验、确认事务、同稿重试和改稿 `409`。
- 基线是当前包含上传功能的工作树。`3e14b2b` 用于查看历史差异。开始执行时先记录 `git status --short` 与已有暂存内容，并运行 `npm run verify:08` 记录各阶段结果。每项通过后独立检查 diff。获授权提交时仅暂存属于该项的差异。跟已有未提交工作重叠且无法独立暂存时，保留工作树并记录对应路径。

## Review Focus

- 已有旧词题存在时，继续使用已保存的选项和释义。新出的旧词题可继续使用其他未归类旧词作候选。任务 1。
- 单元有 300 个拼写和一条缺拼写行时可预览。补齐第 301 个拼写后立即提示超限，删除一行后消失。任务 2。
- 自动补齐后释义已有效的行及时显示为可用。同单元重复和缺释义能同时定位到各自原始行。任务 2。
- 原始配对文本含 CR、CRLF、LF 或 `-` 时，上传与编辑的配对结果一致，配对失败的原文仍可编辑。任务 3。
- 首次重匹配失败后，弹窗和表格分别保留编辑稿和上一次保存的行。重试成功后原始行标识及单元归属仍可用于建书。任务 4。

---

### 任务 1：修复旧词出题，并共用主释义选择

**文件** `lib/questions.ts`、`tests/study-answer-snapshots.test.mjs`。借现有测试保护 `lib/learning.ts` 和 `lib/word-maintenance.ts` 的调用。

**接口** 在 `lib/questions.ts` 内增加 `selectAnswer(word: WordMeanings): { language: keyof WordMeanings; meaning: string }`。现有 `primaryMeaning`、`questionContent`、`questionOptions` 签名保持原样。

- [ ] 增加测试「旧通用释义候选排除已归类词」。隔离词书内放旧词 `predict／预测` 和仅英文词 `foresee／to know beforehand`，只让 `predict` 处于待复习状态。经复习入口断言 `card.wordId === legacyId`、`card.mode === "self-assessment"`、`assert.deepEqual(card.options, [])`。另起一组加未归类词 `anticipate／预料`，断言选项集合恰为 `["预测", "预料"]`。
- [ ] 运行 `node --import tsx --test tests/study-answer-snapshots.test.mjs`，确认第一组原先返回选择题并包含英文干扰项。
- [ ] 让 `selectAnswer` 按非空中文、非空英文、旧通用释义依序选取，前两项裁剪首尾空白，旧释义保留原文。让主释义和选项生成共用这一判断。
- [ ] 将候选过滤限于 `language === "meaning"` 分支。只接受中英字段都为空的旧词，空值判定与选择主释义一致，包含 `null`、空串及纯空白。过滤应在确定可用候选数量前生效。同拼写排除、去重、已归类候选来源和已存题读取走原路径。
- [ ] 运行 `node --import tsx --test tests/study-answer-snapshots.test.mjs tests/xlsx-study-snapshots.test.mjs tests/bilingual-meanings-upgrade.test.mjs`。要求所有断言通过，覆盖中英选择题、自评、旧库续做、快照和重复作答。
- [ ] 核对本项差异。提交名可用 `fix: keep classified meanings out of legacy choices`。

### 任务 2：在预览标记缺释义、同单元重复和超限

**文件** 新建 `lib/word-content.ts` 和 `lib/xlsx-draft-validation.ts`。修改 `lib/custom-word.ts`、`app/books/import/xlsx/xlsx-preview-form.tsx`、`tests/xlsx-preview.test.mjs`、`scripts/verify-xlsx-acceptance-browser.mjs`。

**接口** `validateXlsxDraft(units: XlsxPreview["units"]): { rowErrors: Map<string, string[]>; unitErrors: Map<string, string> }`。以现有行和单元 ID 为键。预览及服务端使用相同的 `importedWordContentKey`。原 `custom-word.ts` 导出保留。

- [ ] 在接口测试增加「预览草稿即时诊断」用例。使用自动补齐得到「预测」的 `predict`、一个找不到释义的词、同单元两条内容相同且拼写大小写不同的词、另一单元的同内容词。断言缺释义只出现在对应行 ID，重复只出现在重复行 ID，自动补齐行和跨单元同内容行无提示。用 `assert.equal(result.unitErrors.has(unitId), false)`、补拼写后为 `true`、删除一条后恢复 `false` 锁定 300/301 边界。移除重复、补齐释义后，提交同一 `previewId` 应返回 200。
- [ ] 运行 `node --import tsx --test tests/xlsx-preview.test.mjs`，确认诊断用例因缺少实现失败。
- [ ] 将 `WordContent`、`normalizedContent(word: WordContent)` 和 `importedWordContentKey(word: WordContent): string` 原规则移入浏览器可导入的 `lib/word-content.ts`。`custom-word.ts` 继续负责 UUID 和手录兼容判重，并从新文件导入归一化、重新导出上传判重函数。保留例句顺序、首尾裁剪及空译文和 `-` 等价。
- [ ] 实现 `validateXlsxDraft`。以裁剪后的双语值判定缺释义，对可比较的有效行按各单元独立判重，将重复提示放在后出现的行。按已有拼写的当前行数给单元提示。原解析错误由表单同时展示，未配对或缺拼写行仍可编辑。服务端确认继续检查所有保留行。
- [ ] 在预览表单以当前 `preview.units` 派生诊断，将行级提示加入「行校验」列，单元提示放在对应表格旁。上传完成、保存行编辑和删除行都应刷新提示。保留确认接口及现有失败重试行为。
- [ ] 在浏览器脚本增加「确认前可修正草稿问题」场景。以测试工作簿生成同时缺释义和重复的两处提示，断言位于对应 Excel 行且尚未发起确认。保存补填的释义、删除重复行后断言提示消失，使用原预览创建词书成功。用带 300 个拼写及一条缺拼写行的工作簿验证补齐后出现单元提示、删除后消失。测试书使用独立名称，原 `hello` 下载、建书和学习场景继续使用原模板。
- [ ] 运行 `node --import tsx --test tests/xlsx-preview.test.mjs tests/bilingual-meanings.test.mjs tests/edit-saved-meanings.test.mjs`。要求诊断、服务端确认、旧手录兼容判重全部通过。浏览器场景由本项运行 `npm run verify:08` 验收。
- [ ] 核对本项差异。提交名可用 `fix: surface Excel draft errors before confirmation`。

### 任务 3：共用上传和行编辑的例句分组

**文件** 新建 `lib/xlsx-examples.ts`。修改 `lib/xlsx-preview.ts`、`app/books/import/xlsx/row-editor.tsx`、`tests/xlsx-preview.test.mjs`。

**接口** `pairXlsxExamples(rawExamples: string, rawTranslations: string): XlsxPreviewRow["examples"]`。配对失败返回 `null`。合法结果包含每项 `sentence` 和 `translation`。

- [ ] 增加「Excel 例句分组跨换行格式一致」用例。对 LF、CRLF、CR 三种输入，用两组例句 `First.`、`Second.` 配对 `第一句`、`-`，断言返回 `[{ sentence: "First.", translation: "第一句" }, { sentence: "Second.", translation: "" }]`。全空译文生成两个空译文字段；仅一组译文返回 `null`。用公开上传测试锁定失败时保留两份原文与原始行号。
- [ ] 运行 `node --import tsx --test tests/xlsx-preview.test.mjs`，确认新增用例因共享函数尚未实现失败。
- [ ] 实现 `pairXlsxExamples`，先统一换行符，再沿用上传空白行分组、组数检查和占位符处理。上传解析和行编辑的原始文本修正分支各调用一次。弹窗已拆成独立输入框的例句仍按现有数组逐项裁剪和校验。
- [ ] 复跑 Excel 接口测试和 `npm run typecheck`，要求退出码 0。核对行编辑错误分支保留原始输入。提交名可用 `refactor: share Excel example pairing`。

### 任务 4：独立校验原版模板并补重匹配重试验收

**文件** `scripts/verify-xlsx-acceptance-browser.mjs`。使用现有 `tests/xlsx-fixtures.mjs` 生成补充场景所需工作簿，运行入口 `scripts/verify-xlsx-acceptance.mjs`。

**接口** 保留浏览器脚本现有 `origin workspace database basePath` 参数与 `VOCAB_BROWSER_PATH` 配置。

- [ ] 将下载校验的期望字节改为 `docs/新增词表模板.xlsx`。断言 `assert.deepEqual(downloaded, originalTemplate)`，原样上传实际下载所得文件。用 `Get-FileHash -Algorithm SHA256 docs/新增词表模板.xlsx,public/templates/wordbook.xlsx` 独立核对源文件。
- [ ] 在独立浏览器场景打开原本含例句和译文的行，改拼写为 `predict` 并输入未保存的中英文解释。用现有页面 `evaluate` 临时包装 `window.fetch`，仅让当前路径的首次 `/api/import/xlsx/match` 请求返回 503，其余请求转交原 fetch。确认重匹配后断言弹窗仍打开，拼写、手改解释和原例句仍在，表格整行等于失败前快照。
- [ ] 恢复 fetch 后再次保存并确认重匹配。断言弹窗关闭，同一单元同一 Excel 行只出现一条 `predict／预测`，新匹配字段已应用，旧例句和译文列为空。记录该次确认的请求体并和上传响应比较，断言同一 `previewId`、原始行 ID 和单元 ID，最后确认该独立测试词书保存成功。测试清理时恢复临时 fetch 包装。
- [ ] 运行 `npm run verify:08`。默认和前缀两次都必须实际下载并比较原版，且必须各经历一次 503 和成功重试。保留原有重传取消及失败场景。提交名可用 `test: verify original template and matching retry`。

### 任务 5：统一指定控件的键盘焦点

**文件** `app/books/import/import.module.css`、`app/books/import/xlsx/xlsx-preview-form.tsx`、`app/globals.css`、`scripts/verify-xlsx-acceptance-browser.mjs`。

- [ ] 在浏览器脚本用真实 Tab 事件检查文件输入、词书名称、滚动表格区域、弹窗输入及手录双语输入。对焦点元素断言 `element.matches(":focus-visible")`，计算样式描边为 `3px solid`、颜色与 `--color-primary` 的计算值一致。核对弹窗内输入可继续填写、表格区域可用键盘横向滚动和离开。
- [ ] 跑 `npm run verify:08`，确认新增样式断言在当前实现出现宽度或颜色差异。若浏览器无法启动，记录启动错误后在可用 Chromium 环境执行该项。
- [ ] 为文件输入、词书名称、表格容器、弹窗内输入及文本框加局部 `:focus-visible` 规则。将手录 `.book-form-fields input:focus-visible` 的描边改为 3px。沿用主色和适当偏移，滚动区域检查描边裁切。复用已有按钮焦点样式。
- [ ] 复跑 `npm run verify:08`，记录两个路径下的焦点验收。提交名可用 `fix: align wordbook keyboard focus styles`。

### 任务 6：收紧确认草稿类型和指纹字段约束

**文件** `lib/xlsx-preview-contract.ts`、`lib/xlsx-confirm.ts`、`app/books/import/xlsx/xlsx-preview-form.tsx`、`tests/xlsx-preview.test.mjs`。

**接口** `XlsxConfirmDraft` 包含 `previewId`、`title`、各单元 `id` 和 `rows`。行类型由预览行中的 `id`、`spelling`、`phoneticUk`、`phoneticUs`、`meaningZh`、`meaningEn`、`examples` 派生，保留配对错误时可由服务端拒绝的 `null`。确认入口保持 `confirmXlsx(input: unknown, timing?: XlsxTiming)`。

- [ ] 扩展「模板确认并发重试只建一本」测试。用原稿确认后，重排 JSON 属性并带同一标识重试，断言 200 和同一个 `bookId`。对同一原稿分别单独修改标题、拼写、两个音标、两种解释、例句、译文，逐项断言 409。确认并发仍只建一本。运行 Excel 接口测试建立行为基线。
- [ ] 定义并使用 `XlsxConfirmDraft`，在客户端显式构造提交字段。按各层草稿类型约束指纹白名单的字段完整性，保持现有 `JSON.stringify` 白名单的字段与顺序，包括排除用来查找预览的 `previewId`。服务端继续运行时校验未知数据，继续对相同输入计算与旧版一致的 SHA-256。
- [ ] 在现有临时库确认测试中，对已保存的 `confirmedHash` 使用改动前白名单和输入独立计算期望值并断言相等。复跑 Excel 接口测试及 `npm run typecheck`，要求全部通过。提交名可用 `refactor: type the Excel confirmation draft`。

### 任务 7：给详情查询使用具名选项

**文件** `lib/books.ts`、`app/books/[id]/page.tsx`、`app/api/books/route.ts`、`tests/unit-memberships.test.mjs`。

**接口** `getDemoBook(id: string, page = 1, { ungroupedOnly = false, includeMeanings = false }: { ungroupedOnly?: boolean; includeMeanings?: boolean } = {})`。

- [ ] 扩展未分单元分页测试。使用已导入单元词和手录仅英文的 `manual／by hand`。断言全书含两者，未分单元只含手录及已加入且未分组的系统词，305 条旧词仍为 8 页。具名选项开启双语字段时断言手录词 `meaningEn === "by hand"` 和 `meaningZh === null`，公开 API 默认字段保持现状。
- [ ] 将新签名与两个调用点作为一次修改迁移。详情页传两个 `true`，API 只传由 `view === "ungrouped"` 导出的筛选项。`rg -n "getDemoBook\(" app lib tests` 检查调用点。
- [ ] 运行 `node --import tsx --test tests/unit-memberships.test.mjs` 及 `npm run typecheck`，要求全通过。详情页显示双语、分单元与未分单元由最终浏览器验收确认。提交名可用 `refactor: name book detail query options`。

### 任务 8：独立保留旧复习验收记录

**文件** `.scratch/vocabulary-demo/issues/03-due-review.md`。

- [ ] 用 `git diff -- .scratch/vocabulary-demo/issues/03-due-review.md` 核对已有改动归属于旧复习任务。用 `git show --stat 1f6bde2` 核对所引历史实现提交。保留原日期和历史验证范围。
- [ ] 获授权提交时，仅提交这份现存的验收记录，提交名可用 `docs: record due review acceptance separately`。用 `git show --name-only --format= HEAD` 核对提交只有该文档。若本轮只交付工作树，记录该文件可独立提交。

### 最终验收

- [ ] 运行 `npm run verify:08`。以退出码 0 和 `08 acceptance passed.` 为通过标准。确认默认路径和 `/vocabulary` 都执行了隔离测试与实际浏览器场景，并完成旧手录编辑回归。容量日志应记录两个默认字节上限成功、各增加 1 字节返回 413。
- [ ] 核对原模板下载、自动补齐、预览编辑与删除、重传取消和失败、确认及重试、单元和未分单元、学习与到期复习、历史题续做以及已学释义编辑产生预期结果。保存两种路径的阶段通过记录和测试数。
- [ ] 遇到 Chrome 或 Edge 启动失败时，使用现有 `VOCAB_BROWSER_PATH` 指向可运行的 Chromium 并重试完整命令。`verify:08` 按默认路径、`/vocabulary` 的顺序执行。默认路径的浏览器阶段抛错时，`/vocabulary` 回归尚未运行。
- [ ] 若浏览器仍无法启动，独立运行 `npm run typecheck` 和 `npm run verify:08 -- --capacity-only`。类型检查要求退出码 0，容量检查要求退出码 0、输出 `08 capacity passed.`，并记录两个大小上限及各自超出 1 字节时的 413。
- [ ] 分别执行下面的默认路径和 `/vocabulary` 接口回归。每条命令启动自己的临时 Next 服务和 SQLite，使用与 `verify:08` 相同的测试入口和默认容量配置。第一条失败后也要执行第二条。分别记录退出码、通过数、失败数及跳过数，每套要求退出码 0 且实际执行公开 HTTP 回归。

  ```powershell
  $xlsxApiRegression = @'
  import { run, withTestServer } from "./scripts/verification-server.mjs";
  import { capacityLimits } from "./scripts/verify-xlsx-capacity.mjs";

  const target = process.argv[2];
  if (target !== "default" && target !== "/vocabulary") {
    throw new Error("Expected default or /vocabulary");
  }
  const basePath = target === "default" ? "" : target;
  const overrides = Object.fromEntries(Object.keys(capacityLimits).map(name => [name, undefined]));
  await withTestServer({ label: "08-api", basePath, overrides }, ({ origin }) => {
    run("08 public regression suite " + target, ["--import", "tsx", "--test", "tests/*.test.mjs"], {
      TEST_ORIGIN: origin,
      VOCAB_BASE_PATH: basePath,
    });
  });
  '@

  $xlsxApiRegression | node --input-type=module - default
  $xlsxApiRegression | node --input-type=module - /vocabulary
  ```

- [ ] 分别登记类型、容量、默认路径接口和 `/vocabulary` 接口结果。浏览器无法运行时，记录未跑完的路径和场景、浏览器启动错误，并将浏览器验收标为待完成。两套接口通过可用于继续整改，完整验收以浏览器补跑结果为准。
- [ ] 运行 `git diff --check`，按任务边界核对本次变更文件。将原有工作树差异和本次实际修改逐项核对。以真实测试结果更新交付记录。
