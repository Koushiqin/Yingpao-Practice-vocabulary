import type { Prisma } from "@prisma/client";
import { demoUserId } from "../lib/demo-account";
import { learningDay } from "../lib/learning-day";
import { samples } from "./samples";

export const defaultDemoBookId = "demo-custom";

export async function restoreDemoDefaults(tx: Prisma.TransactionClient, now: Date): Promise<void> {
  const displayName = "演示账号";
  await tx.user.upsert({
    where: { id: demoUserId },
    create: { id: demoUserId, displayName },
    update: { displayName },
  });
  const bookId = defaultDemoBookId;
  await tx.book.create({ data: { id: bookId, title: "我的词书", kind: "CUSTOM", ownerId: demoUserId } });
  await tx.bookWord.createMany({
    data: samples.filter(({ books }) => books.some(id => id === bookId))
      .map(({ spelling }) => ({ bookId, wordId: "system-" + spelling })),
  });
  await tx.enabledBook.create({ data: { userId: demoUserId, bookId: "sat" } });
  await tx.wordProgress.createMany({
    data: [
      { userId: demoUserId, wordId: "system-evidence", firstLearnedAt: new Date(now.getTime() - 86_400_000), dueOn: learningDay(now) },
      { userId: demoUserId, wordId: "system-contrast", firstLearnedAt: new Date(now.getTime() - 172_800_000), dueOn: learningDay(now, -1) },
    ],
  });
}
