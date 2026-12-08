-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "displayName" TEXT NOT NULL
);

-- CreateTable
CREATE TABLE "Book" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "title" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "ownerId" TEXT,
    CONSTRAINT "Book_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Word" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "spelling" TEXT NOT NULL,
    "meaning" TEXT NOT NULL,
    "source" TEXT
);

-- CreateTable
CREATE TABLE "WordAnnotation" (
    "wordId" TEXT NOT NULL,
    "start" INTEGER NOT NULL,
    "end" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "explanation" TEXT NOT NULL,
    "source" TEXT NOT NULL,

    PRIMARY KEY ("wordId", "start", "end"),
    CONSTRAINT "WordAnnotation_wordId_fkey" FOREIGN KEY ("wordId") REFERENCES "Word" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "BookWord" (
    "bookId" TEXT NOT NULL,
    "wordId" TEXT NOT NULL,

    PRIMARY KEY ("bookId", "wordId"),
    CONSTRAINT "BookWord_bookId_fkey" FOREIGN KEY ("bookId") REFERENCES "Book" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "BookWord_wordId_fkey" FOREIGN KEY ("wordId") REFERENCES "Word" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "EnabledBook" (
    "userId" TEXT NOT NULL,
    "bookId" TEXT NOT NULL,

    PRIMARY KEY ("userId", "bookId"),
    CONSTRAINT "EnabledBook_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "EnabledBook_bookId_fkey" FOREIGN KEY ("bookId") REFERENCES "Book" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "WordProgress" (
    "userId" TEXT NOT NULL,
    "wordId" TEXT NOT NULL,
    "firstLearnedAt" DATETIME NOT NULL,
    "dueOn" TEXT,
    "stage" INTEGER NOT NULL DEFAULT 0,

    PRIMARY KEY ("userId", "wordId"),
    CONSTRAINT "WordProgress_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "WordProgress_wordId_fkey" FOREIGN KEY ("wordId") REFERENCES "Word" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "Book_ownerId_idx" ON "Book"("ownerId");

-- CreateIndex
CREATE INDEX "Word_spelling_idx" ON "Word"("spelling");

-- CreateIndex
CREATE INDEX "BookWord_wordId_idx" ON "BookWord"("wordId");

-- CreateIndex
CREATE INDEX "EnabledBook_bookId_idx" ON "EnabledBook"("bookId");

-- CreateIndex
CREATE INDEX "WordProgress_userId_dueOn_idx" ON "WordProgress"("userId", "dueOn");

-- CreateIndex
CREATE INDEX "WordProgress_wordId_idx" ON "WordProgress"("wordId");
