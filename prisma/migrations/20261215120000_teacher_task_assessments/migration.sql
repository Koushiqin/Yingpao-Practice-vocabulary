-- AlterTable
ALTER TABLE "TeacherTask" ADD COLUMN "assessmentMethods" JSONB;

-- CreateTable
CREATE TABLE "StudyAssessment" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "itemId" TEXT NOT NULL,
    "methods" JSONB,
    "passedAt" DATETIME,
    CONSTRAINT "StudyAssessment_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "StudyItem" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "StudyAssessmentBatch" (
    "assessmentId" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,

    PRIMARY KEY ("assessmentId", "batchId"),
    CONSTRAINT "StudyAssessmentBatch_assessmentId_fkey" FOREIGN KEY ("assessmentId") REFERENCES "StudyAssessment" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "StudyAssessmentBatch_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "TeacherTaskBatch" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "LearnRoundQuestion" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "sessionId" TEXT NOT NULL,
    "round" INTEGER NOT NULL,
    "position" INTEGER NOT NULL,
    "assessmentId" TEXT NOT NULL,
    "questionId" TEXT,
    CONSTRAINT "LearnRoundQuestion_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "LearnRound" ("sessionId") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "LearnRoundQuestion_assessmentId_fkey" FOREIGN KEY ("assessmentId") REFERENCES "StudyAssessment" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "LearnRoundQuestion_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "StudyQuestion" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "StudyAssessment_itemId_idx" ON "StudyAssessment"("itemId");

-- CreateIndex
CREATE INDEX "StudyAssessmentBatch_batchId_idx" ON "StudyAssessmentBatch"("batchId");

-- CreateIndex
CREATE UNIQUE INDEX "LearnRoundQuestion_questionId_key" ON "LearnRoundQuestion"("questionId");

-- CreateIndex
CREATE INDEX "LearnRoundQuestion_assessmentId_idx" ON "LearnRoundQuestion"("assessmentId");

-- CreateIndex
CREATE UNIQUE INDEX "LearnRoundQuestion_sessionId_round_assessmentId_key" ON "LearnRoundQuestion"("sessionId", "round", "assessmentId");

-- CreateIndex
CREATE UNIQUE INDEX "LearnRoundQuestion_sessionId_round_position_key" ON "LearnRoundQuestion"("sessionId", "round", "position");
