import { PrismaClient, type Prisma } from "@prisma/client";
import { demoUserId } from "../lib/demo-account";
import { defaultDemoBookId, restoreDemoDefaults } from "../prisma/demo-defaults";
import { predictAnnotations, samples, systemBooks } from "../prisma/samples";

async function checkSystemSamples(tx: Prisma.TransactionClient) {
  const missing = (detail: string) => new Error(`缺少系统样例（${detail}），请先运行 npm run db:seed。`);
  const books = await tx.book.findMany({
    where: { id: { in: systemBooks.map(([id]) => id) }, kind: "SYSTEM" }, select: { id: true },
  });
  if (books.length !== systemBooks.length) throw missing("系统词书");
  const words = await tx.word.findMany({
    where: { id: { in: samples.map(({ spelling }) => "system-" + spelling) } },
    select: {
      id: true, meaningZh: true, memberships: { select: { bookId: true } },
      annotations: { select: { start: true, end: true } },
    },
  });
  const byId = new Map(words.map(word => [word.id, word]));
  for (const { spelling, books: memberships } of samples) {
    const word = byId.get("system-" + spelling);
    if (!word?.meaningZh?.trim()) throw missing(spelling + " 词条或中文释义");
    for (const bookId of memberships) {
      if (bookId !== defaultDemoBookId && !word.memberships.some(member => member.bookId === bookId)) {
        throw missing(bookId + " / " + spelling + " 归属");
      }
    }
  }
  const annotations = byId.get("system-predict")?.annotations ?? [];
  if (predictAnnotations.some(({ start, end }) => !annotations.some(item => item.start === start && item.end === end))) {
    throw missing("predict 标注");
  }
}

async function reset() {
  if (process.argv.slice(2).join(" ") !== "--confirm") {
    throw new Error("请显式确认重置演示账号：npm run db:reset-demo -- --confirm");
  }
  const db = new PrismaClient();
  const demo = { userId: demoUserId };
  const customBooks = { ownerId: demoUserId, kind: "CUSTOM" as const };
  const otherUser = { not: demoUserId };
  try {
    await db.$transaction(async tx => {
      await checkSystemSamples(tx);
      if (await tx.enabledBook.findFirst({ where: { userId: otherUser, book: customBooks }, select: { userId: true } })) {
        throw new Error("重置冲突：其他账号持有演示词书的启用记录。");
      }
      if (await tx.studySubmission.findFirst({
        where: { userId: otherUser, question: { item: { session: demo } } }, select: { userId: true },
      })) {
        throw new Error("重置冲突：其他账号持有演示题目的作答记录。");
      }
      await tx.book.deleteMany({ where: customBooks });
      await tx.enabledBook.deleteMany({ where: demo });
      await tx.studySettings.deleteMany({ where: demo });
      await tx.wordProgress.deleteMany({ where: demo });
      await tx.studySession.deleteMany({ where: demo });
      await tx.studySubmission.deleteMany({ where: demo });
      await tx.xlsxImportPreview.deleteMany({ where: demo });
      await tx.importConfirmation.deleteMany({ where: demo });
      await restoreDemoDefaults(tx, new Date());
    });
    console.log("演示账号已恢复默认数据。");
  } finally {
    await db.$disconnect();
  }
}

reset().catch(error => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
