CREATE TABLE "StudySettings" (
    "userId" TEXT NOT NULL PRIMARY KEY,
    "learnCapacity" INTEGER NOT NULL DEFAULT 20,
    "reviewCapacity" INTEGER NOT NULL DEFAULT 30,
    CONSTRAINT "StudySettings_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
