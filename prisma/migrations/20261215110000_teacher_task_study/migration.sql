-- CreateTable
CREATE TABLE "TeacherTaskBatch" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "taskId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    CONSTRAINT "TeacherTaskBatch_taskId_userId_fkey" FOREIGN KEY ("taskId", "userId") REFERENCES "TeacherTaskRecipient" ("taskId", "userId") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "TeacherTaskBatchWord" (
    "batchId" TEXT NOT NULL,
    "wordId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,

    PRIMARY KEY ("batchId", "wordId"),
    CONSTRAINT "TeacherTaskBatchWord_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "TeacherTaskBatch" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "TeacherTaskPass" (
    "taskId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "wordId" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "answeredAt" DATETIME NOT NULL,

    PRIMARY KEY ("taskId", "userId", "wordId"),
    CONSTRAINT "TeacherTaskPass_taskId_userId_fkey" FOREIGN KEY ("taskId", "userId") REFERENCES "TeacherTaskRecipient" ("taskId", "userId") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "TeacherTaskPass_taskId_wordId_fkey" FOREIGN KEY ("taskId", "wordId") REFERENCES "TeacherTaskWord" ("taskId", "wordId") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "TeacherTaskPass_batchId_wordId_fkey" FOREIGN KEY ("batchId", "wordId") REFERENCES "TeacherTaskBatchWord" ("batchId", "wordId") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "TeacherStudyItemBatch" (
    "itemId" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,

    PRIMARY KEY ("itemId", "batchId"),
    CONSTRAINT "TeacherStudyItemBatch_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "StudyItem" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "TeacherStudyItemBatch_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "TeacherTaskBatch" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "TeacherTaskBatch_taskId_userId_day_key" ON "TeacherTaskBatch"("taskId", "userId", "day");

-- CreateIndex
CREATE UNIQUE INDEX "TeacherTaskBatchWord_batchId_position_key" ON "TeacherTaskBatchWord"("batchId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "TeacherTaskPass_batchId_wordId_key" ON "TeacherTaskPass"("batchId", "wordId");

-- CreateIndex
CREATE INDEX "TeacherStudyItemBatch_batchId_idx" ON "TeacherStudyItemBatch"("batchId");
