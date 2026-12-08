import { PrismaClient } from "@prisma/client";
import { demoUserId } from "../lib/demo-account";
import { learningDay } from "../lib/learning-day";
import { predictAnnotations, samples } from "./samples";

const db = new PrismaClient();

async function seed() {
  const now = new Date();

  await db.$transaction(async (tx) => {
    const existingUser = await tx.user.findUnique({ where: { id: demoUserId } });
    if (!existingUser) {
      await tx.user.create({ data: { id: demoUserId, displayName: "演示账号" } });
    }

    for (const [id, title] of [["sat", "SAT"], ["ielts", "雅思"], ["toefl", "托福"]]) {
      await tx.book.upsert({ where: { id }, create: { id, title, kind: "SYSTEM" }, update: {} });
    }

    if (!existingUser) {
      await tx.book.create({
        data: { id: "demo-custom", title: "我的词书", kind: "CUSTOM", ownerId: demoUserId },
      });
    }

    for (const { spelling, meaning, books } of samples) {
      const id = "system-" + spelling;
      await tx.word.upsert({
        where: { id },
        create: { id, spelling, meaning, source: "项目自编中文释义，见 prisma/samples.ts" },
        update: {},
      });

      for (const bookId of books) {
        if (bookId === "demo-custom" && existingUser) continue;
        await tx.bookWord.upsert({
          where: { bookId_wordId: { bookId, wordId: id } },
          create: { bookId, wordId: id },
          update: {},
        });
      }
    }

    for (const annotation of predictAnnotations) {
      const wordId = "system-predict";
      const { start, end } = annotation;
      await tx.wordAnnotation.upsert({
        where: { wordId_start_end: { wordId, start, end } },
        create: { wordId, ...annotation, source: "https://ahdictionary.com/word/search.html?id=P5560100" },
        update: {},
      });
    }

    if (!existingUser) {
      await tx.enabledBook.create({ data: { userId: demoUserId, bookId: "sat" } });
      await tx.wordProgress.createMany({
        data: [
          { userId: demoUserId, wordId: "system-evidence", firstLearnedAt: new Date(now.getTime() - 86_400_000), dueOn: learningDay(now) },
          { userId: demoUserId, wordId: "system-contrast", firstLearnedAt: new Date(now.getTime() - 172_800_000), dueOn: learningDay(now, -1) },
        ],
      });
    }
  });
}

seed().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => db.$disconnect());
