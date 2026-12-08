CREATE TABLE "ImportConfirmation" (
    "userId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "result" JSONB,
    PRIMARY KEY ("userId", "id"),
    CONSTRAINT "ImportConfirmation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
