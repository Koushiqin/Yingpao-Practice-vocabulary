import { demoUserId } from "./demo-account";
import { readOptions } from "./questions";
import { inStudyTransaction, LearningError } from "./sessions";

const ownedBook = { ownerId: demoUserId, kind: "CUSTOM" as const };

export function editCustomMeaning(wordId: string, meaning: string) {
  return inStudyTransaction(async (tx) => {
    const word = await tx.word.findFirst({
      where: {
        id: { equals: wordId, startsWith: "custom-" },
        OR: [
          { memberships: { some: { book: ownedBook } } },
          { memberships: { none: {} }, progress: { some: { userId: demoUserId } } },
        ],
      },
      select: { spelling: true, meaning: true, meaningVersion: true, memberships: { select: { bookId: true } } },
    });
    if (!word) throw new LearningError("找不到可编辑的自定义词条。", 404);
    if (word.meaning === meaning) return { wordId, meaning };

    const matches = await tx.word.findMany({
      where: {
        id: { not: wordId, startsWith: "custom-" },
        meaning,
        memberships: { some: { bookId: { in: word.memberships.map(({ bookId }) => bookId) }, book: ownedBook } },
      },
      select: { spelling: true },
    });
    if (matches.some(({ spelling }) => spelling.trim().toLowerCase() === word.spelling.trim().toLowerCase())) {
      throw new LearningError("该词书已有相同单词和释义。");
    }

    const { meaningVersion } = await tx.word.update({
      where: { id: wordId },
      data: { meaning, meaningVersion: { increment: 1 } },
      select: { meaningVersion: true },
    });
    const pendingQuestions = await tx.studyQuestion.findMany({
      where: {
        meaningVersion: word.meaningVersion,
        submission: null,
        item: { wordId, completed: false, skipped: false, session: { userId: demoUserId, active: true } },
      },
      select: { itemId: true, options: true },
    });
    for (const { itemId, options } of pendingQuestions) {
      if (readOptions(options).length === 0) {
        await tx.studyQuestion.create({ data: { itemId, meaning, meaningVersion, options: [] } });
      }
    }
    return { wordId, meaning };
  });
}

export function removeFromCustomBook(bookId: string, wordId?: string) {
  return inStudyTransaction(async (tx) => {
    const book = await tx.book.findFirst({
      where: { id: bookId, ...ownedBook },
      select: { enabled: { where: { userId: demoUserId }, select: { userId: true } } },
    });
    if (!book) throw new LearningError("找不到自建词书。", 404);
    // Only removing a currently enabled source can change the group's scope.
    const group = book.enabled.length ? await tx.studySession.findFirst({
      where: { userId: demoUserId, kind: "LEARN", active: true },
      select: { id: true, items: {
        where: { completed: false, skipped: false, wordId, word: { memberships: { some: { bookId } } } },
        select: { id: true },
      } },
    }) : null;

    if (wordId) {
      const removed = await tx.bookWord.deleteMany({ where: { bookId, wordId } });
      if (removed.count === 0) throw new LearningError("这本词书中没有该词条。", 404);
    } else {
      await tx.book.delete({ where: { id: bookId } });
    }
    if (group?.items.length) {
      await tx.studyItem.updateMany({
        where: {
          id: { in: group.items.map(({ id }) => id) },
          word: { memberships: { none: { book: { enabled: { some: { userId: demoUserId } } } } } },
        },
        data: { skipped: true },
      });
      const remaining = await tx.studyItem.count({
        where: { sessionId: group.id, completed: false, skipped: false },
      });
      if (remaining === 0) await tx.studySession.update({ where: { id: group.id }, data: { active: null } });
    }
    return { removed: true };
  });
}
