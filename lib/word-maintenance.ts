import { customWordPrefix, sameWordContent, wordContentFields } from "./custom-word";
import { updateRoundAfterRemoval } from "./learn-rounds";
import { primaryMeaning, questionContent, questionOptions, readOptions } from "./questions";
import { inStudyTransaction, LearningError } from "./sessions";

const ownedBook = (userId: string) => ({ ownerId: userId, kind: "CUSTOM" as const });

type BilingualMeanings = { meaningZh: string | null; meaningEn: string | null };

export function editCustomMeaning(userId: string, wordId: string, change: string | BilingualMeanings) {
  return inStudyTransaction(userId, async (tx) => {
    const word = await tx.word.findFirst({
      where: {
        id: { equals: wordId, startsWith: customWordPrefix },
        OR: [
          { memberships: { some: {}, every: { book: ownedBook(userId) } } },
          { memberships: { none: {} }, progress: { some: { userId }, every: { userId } } },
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
        memberships: { some: { bookId: { in: word.memberships.map(({ bookId }) => bookId) }, book: ownedBook(userId) } },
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
        assessmentFixedChoice: false,
        submission: null,
        item: { wordId, completed: false, skipped: false, session: { userId, active: true } },
      },
      select: {
        itemId: true, options: true, assessmentMethod: true, assessmentFallback: true,
        fillSnapshot: true,
        roundMember: { select: { sessionId: true, round: true } },
        roundQuestion: { select: { id: true, sessionId: true, assessment: { select: { methods: true } } } },
      },
    });
    const changedRounds = new Set<string>();
    for (const { itemId, options, assessmentMethod, assessmentFallback, fillSnapshot, roundMember, roundQuestion } of pendingQuestions) {
      if (fillSnapshot !== null) continue;
      const selfAssessment = readOptions(options).length === 0;
      if (roundQuestion || roundMember) {
        const nextOptions = selfAssessment ? [] : await questionOptions(tx, userId, updatedWord);
        if (roundQuestion?.assessment.methods && !selfAssessment && !nextOptions.length) {
          throw new LearningError("暂时无法按原考核方式重新出题，请稍后继续。");
        }
        const question = await tx.studyQuestion.create({
          data: { itemId, ...questionContent(updatedWord), options: nextOptions, assessmentMethod, assessmentFallback },
        });
        if (roundQuestion) {
          await tx.learnRoundQuestion.update({ where: { id: roundQuestion.id }, data: { questionId: question.id } });
          changedRounds.add(roundQuestion.sessionId);
        } else if (roundMember) {
          const { sessionId, round } = roundMember;
          await tx.learnRoundMember.update({
            where: { sessionId_round_itemId: { sessionId, round, itemId } }, data: { questionId: question.id },
          });
          changedRounds.add(sessionId);
        }
      } else if (selfAssessment) {
        await tx.studyQuestion.create({ data: { itemId, ...questionContent(updatedWord), options: [] } });
      }
    }
    if (changedRounds.size) {
      await tx.learnRound.updateMany({
        where: { sessionId: { in: [...changedRounds] } }, data: { revision: { increment: 1 } },
      });
    }
    return result;
  });
}

export function removeFromCustomBook(userId: string, bookId: string, wordId?: string, unitId?: string) {
  return inStudyTransaction(userId, async (tx) => {
    const book = await tx.book.findFirst({
      where: { id: bookId, ...ownedBook(userId) },
      select: { enabled: { where: { userId }, select: { userId: true } } },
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
      where: { userId, kind: "LEARN", active: true },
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
          word: { memberships: { none: { book: { enabled: { some: { userId } } } } } },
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
