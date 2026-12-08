-- AlterTable
ALTER TABLE "Word" ADD COLUMN "meaningVersion" INTEGER NOT NULL DEFAULT 1;

-- CreateTable
CREATE TABLE "StudySession" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "active" BOOLEAN DEFAULT true,
    CONSTRAINT "StudySession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "StudyItem" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "sessionId" TEXT NOT NULL,
    "wordId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "completed" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "StudyItem_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "StudySession" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "StudyItem_wordId_fkey" FOREIGN KEY ("wordId") REFERENCES "Word" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "StudyQuestion" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "itemId" TEXT NOT NULL,
    "submissionId" TEXT NOT NULL,
    "options" JSONB NOT NULL,
    "meaning" TEXT NOT NULL,
    "meaningVersion" INTEGER NOT NULL,
    CONSTRAINT "StudyQuestion_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "StudyItem" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "StudySubmission" (
    "userId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "answer" TEXT NOT NULL,
    "answeredAt" DATETIME NOT NULL,
    "correct" BOOLEAN NOT NULL,
    "firstLearnedAt" DATETIME,
    "dueOn" TEXT,
    "todayLearned" INTEGER NOT NULL,
    "completed" INTEGER NOT NULL,
    "finished" BOOLEAN NOT NULL,

    PRIMARY KEY ("userId", "id"),
    CONSTRAINT "StudySubmission_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "StudySubmission_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "StudyQuestion" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "StudySession_userId_kind_active_key" ON "StudySession"("userId", "kind", "active");

-- CreateIndex
CREATE INDEX "StudyItem_sessionId_completed_position_idx" ON "StudyItem"("sessionId", "completed", "position");

-- CreateIndex
CREATE INDEX "StudyItem_wordId_idx" ON "StudyItem"("wordId");

-- CreateIndex
CREATE UNIQUE INDEX "StudyItem_sessionId_wordId_key" ON "StudyItem"("sessionId", "wordId");

-- CreateIndex
CREATE UNIQUE INDEX "StudyQuestion_submissionId_key" ON "StudyQuestion"("submissionId");

-- CreateIndex
CREATE INDEX "StudyQuestion_itemId_idx" ON "StudyQuestion"("itemId");

-- CreateIndex
CREATE UNIQUE INDEX "StudySubmission_questionId_key" ON "StudySubmission"("questionId");

-- CreateIndex
CREATE INDEX "WordProgress_userId_firstLearnedAt_idx" ON "WordProgress"("userId", "firstLearnedAt");
