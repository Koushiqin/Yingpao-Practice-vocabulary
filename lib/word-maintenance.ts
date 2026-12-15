import { customWordPrefix, sameWordContent, wordContentFields } from "./custom-word";
import { demoUserId } from "./demo-account";
import { updateRoundAfterRemoval } from "./learn-rounds";
import { primaryMeaning, questionContent, questionOptions, readOptions } from "./questions";
import { inStudyTransaction, LearningError } from "./sessions";

const ownedBook = { ownerId: demoUserId, kind: "CUSTOM" as const };

type BilingualMeanings = { meaningZh: string | null; meaningEn: string | null };

export function editCustomMeaning(wordId: string, change: string | BilingualMeanings) {
  return inStudyTransaction(demoUserId, async (tx) => {
    const word = await tx.word.findFirst({
      where: {
        id: { equals: wordId, startsWith: customWordPrefix },
        OR: [
          { memberships: { some: { book: ownedBook } } },
          { memberships: { none: {} }, progress: { some: { userId: demoUserId } } },
        ],
      },
      include: { memberships: { select: { bookId: true } } },
    });
    if (!word) throw new LearningError("找不到可编辑的自定义词条。", 404);
    const legacy = typeof change === "string";
    const meanings = legacy ? {
      meaningZh: word.meaningZh?.trim() ? change : word.meaningZh,
      meaningEn: !word.meaningZh?.trim() && word.meaningEn?.trim() ? change : word.meaningEn,
    } : change;
    const meaning = legacy ? change : primaryMeaning({ ...meanings, meaning: "" });
    const result = legacy ? { wordId, meaning } : { wordId, meaning, ...meanings };
    if (word.meaning === meaning && word.meaningZh === meanings.meaningZh && word.meaningEn === meanings.meaningEn) return result;

    const matches = await tx.word.findMany({
      where: {
        id: { not: wordId, startsWith: customWordPrefix },
        memberships: { some: { bookId: { in: word.memberships.map(({ bookId }) => bookId) }, book: ownedBook } },
      },
      select: wordContentFields,
    });
    const proposed = { ...word, meaning, ...meanings };
    if (matches.some((candidate) => sameWordContent(candidate, proposed))) {
      throw new LearningError("该词书已有内容完全相同的词条。");
    }

    const updatedWord = await tx.word.update({
      where: { id: wordId },
      data: {
        meaning,
        ...meanings,
        meaningVersion: { increment: 1 },
      },
    });
    const pendingQuestions = await tx.studyQuestion.findMany({
      where: {
        meaningVersion: word.meaningVersion,
        submission: null,
        item: { wordId, completed: false, skipped: false, session: { userId: demoUserId, active: true } },
      },
      select: { itemId: true, options: true, roundMember: { select: { sessionId: true, round: true } } },
    });
    for (const { itemId, options, roundMember } of pendingQuestions) {
      const selfAssessment = readOptions(options).length === 0;
      if (roundMember) {
        const question = await tx.studyQuestion.create({
          data: { itemId, ...questionContent(updatedWord), options: selfAssessment ? [] : await questionOptions(tx, demoUserId, updatedWord) },
        });
        const { sessionId, round } = roundMember;
        await tx.learnRoundMember.update({
          where: { sessionId_round_itemId: { sessionId, round, itemId } }, data: { questionId: question.id },
        });
        await tx.learnRound.update({ where: { sessionId }, data: { revision: { increment: 1 } } });
      } else if (selfAssessment) {
        await tx.studyQuestion.create({ data: { itemId, ...questionContent(updatedWord), options: [] } });
      }
    }
    return result;
  });
}

export function removeFromCustomBook(bookId: string, wordId?: string, unitId?: string) {
  return inStudyTransaction(demoUserId, async (tx) => {
    const book = await tx.book.findFirst({
      where: { id: bookId, ...ownedBook },
      select: { enabled: { where: { userId: demoUserId }, select: { userId: true } } },
    });
    if (!book) throw new LearningError("找不到自建词书。", 404);
    if (wordId) {
      if (unitId) {
        const removed = await tx.unitWord.deleteMany({ where: { bookId, unitId, wordId } });
        if (!removed.count) throw new LearningError("指定单元中没有该词条。", 404);
        await tx.bookUnit.deleteMany({ where: { bookId, id: unitId, members: { none: {} } } });
      }
      const otherUnit = await tx.unitWord.findFirst({ where: { bookId, wordId }, select: { unitId: true } });
      if (otherUnit) {
        if (!unitId) throw new LearningError("请指定要移除词条的单元。");
        return { removed: true };
      }
    }
    // Only removing a currently enabled source can change the group's scope.
    const group = book.enabled.length ? await tx.studySession.findFirst({
      where: { userId: demoUserId, kind: "LEARN", active: true },
      select: { id: true, roundState: true, items: {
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
      const skipped = await tx.studyItem.updateMany({
        where: {
          id: { in: group.items.map(({ id }) => id) },
          teacherBatches: { none: {} },
          word: { memberships: { none: { book: { enabled: { some: { userId: demoUserId } } } } } },
        },
        data: { skipped: true },
      });
      if (skipped.count) {
        if (group.roundState) {
          await updateRoundAfterRemoval(tx, group.roundState);
        } else {
          const remaining = await tx.studyItem.count({
            where: { sessionId: group.id, completed: false, skipped: false },
          });
          if (remaining === 0) await tx.studySession.update({ where: { id: group.id }, data: { active: null } });
        }
      }
    }
    return { removed: true };
  });
}
