CREATE TABLE "LearnRound" (
    "sessionId" TEXT NOT NULL PRIMARY KEY,
    "round" INTEGER NOT NULL DEFAULT 1,
    "phase" TEXT NOT NULL DEFAULT 'study',
    "cursorItemId" TEXT,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "advanced" BOOLEAN NOT NULL DEFAULT false,
    "successorSessionId" TEXT,
    CONSTRAINT "LearnRound_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "StudySession" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "LearnRoundMember" (
    "sessionId" TEXT NOT NULL,
    "round" INTEGER NOT NULL,
    "itemId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "visited" BOOLEAN NOT NULL DEFAULT false,
    "testPosition" INTEGER,
    "questionId" TEXT,
    PRIMARY KEY ("sessionId", "round", "itemId"),
    CONSTRAINT "LearnRoundMember_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "LearnRound" ("sessionId") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "LearnRoundMember_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "StudyItem" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "LearnRoundMember_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "StudyQuestion" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "LearnRoundMember_questionId_key" ON "LearnRoundMember"("questionId");
CREATE UNIQUE INDEX "LearnRoundMember_sessionId_round_position_key" ON "LearnRoundMember"("sessionId", "round", "position");
CREATE INDEX "LearnRoundMember_itemId_idx" ON "LearnRoundMember"("itemId");
