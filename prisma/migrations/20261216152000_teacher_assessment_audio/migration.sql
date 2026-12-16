CREATE TABLE "AssessmentAudioAsset" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "wordId" TEXT NOT NULL,
    CONSTRAINT "AssessmentAudioAsset_wordId_fkey" FOREIGN KEY ("wordId") REFERENCES "Word" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "AssessmentAudioAsset_wordId_key" ON "AssessmentAudioAsset"("wordId");

ALTER TABLE "StudyQuestion" ADD COLUMN "audioAssetId" TEXT;
