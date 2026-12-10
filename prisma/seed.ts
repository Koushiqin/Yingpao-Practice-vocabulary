import { PrismaClient } from "@prisma/client";
import { demoUserId } from "../lib/demo-account";
import { defaultDemoBookId, restoreDemoDefaults } from "./demo-defaults";
import { predictAnnotations, samples, systemBooks } from "./samples";

const db = new PrismaClient();

async function seed() {
  const now = new Date();

  await db.$transaction(async (tx) => {
    const existingUser = await tx.user.findUnique({ where: { id: demoUserId } });
    for (const [id, title] of systemBooks) {
      await tx.book.upsert({ where: { id }, create: { id, title, kind: "SYSTEM" }, update: {} });
    }

    for (const { spelling, meaning, books } of samples) {
      const id = "system-" + spelling;
      const word = await tx.word.upsert({
        where: { id },
        create: { id, spelling, meaning, meaningZh: meaning, source: "项目自编中文释义，见 prisma/samples.ts" },
        update: {},
        select: { meaningZh: true },
      });
      if (!word.meaningZh?.trim()) {
        await tx.word.updateMany({ where: { id, meaningZh: word.meaningZh }, data: { meaningZh: meaning } });
      }

      for (const bookId of books) {
        if (bookId === defaultDemoBookId) continue;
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

    if (!existingUser) await restoreDemoDefaults(tx, now);
  });
}

seed().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => db.$disconnect());
