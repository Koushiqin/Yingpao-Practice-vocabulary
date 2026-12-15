-- CreateTable
CREATE TABLE "TeacherBookVersion" (
    "bookId" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "bookTitle" TEXT NOT NULL,

    PRIMARY KEY ("bookId", "version"),
    CONSTRAINT "TeacherBookVersion_bookId_fkey" FOREIGN KEY ("bookId") REFERENCES "Book" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "TeacherBookVersionWord" (
    "bookId" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "wordId" TEXT NOT NULL,

    PRIMARY KEY ("bookId", "version", "position"),
    CONSTRAINT "TeacherBookVersionWord_bookId_version_fkey" FOREIGN KEY ("bookId", "version") REFERENCES "TeacherBookVersion" ("bookId", "version") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "TeacherBookVersionWord_wordId_fkey" FOREIGN KEY ("wordId") REFERENCES "Word" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "TeacherTask" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "bookId" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "startPosition" INTEGER NOT NULL,
    "wordCount" INTEGER NOT NULL,
    "startDay" TEXT NOT NULL,
    "plannedDays" INTEGER NOT NULL,
    "deadline" TEXT NOT NULL,
    "publishedAt" DATETIME NOT NULL,
    CONSTRAINT "TeacherTask_bookId_version_fkey" FOREIGN KEY ("bookId", "version") REFERENCES "TeacherBookVersion" ("bookId", "version") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "TeacherTaskWord" (
    "taskId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "wordId" TEXT NOT NULL,

    PRIMARY KEY ("taskId", "position"),
    CONSTRAINT "TeacherTaskWord_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "TeacherTask" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "TeacherTaskWord_wordId_fkey" FOREIGN KEY ("wordId") REFERENCES "Word" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "TeacherTaskRecipient" (
    "taskId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,

    PRIMARY KEY ("taskId", "userId"),
    CONSTRAINT "TeacherTaskRecipient_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "TeacherTask" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "TeacherTaskRecipient_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "TeacherBookVersionWord_bookId_version_wordId_key" ON "TeacherBookVersionWord"("bookId", "version", "wordId");

-- CreateIndex
CREATE UNIQUE INDEX "TeacherTaskWord_taskId_wordId_key" ON "TeacherTaskWord"("taskId", "wordId");

-- CreateIndex
CREATE INDEX "TeacherTaskRecipient_userId_idx" ON "TeacherTaskRecipient"("userId");
