ALTER TABLE "TeacherBookVersionWord" ADD COLUMN "meaningsZh" JSONB;
ALTER TABLE "StudyQuestion" ADD COLUMN "fillSnapshot" JSONB;

CREATE TABLE "PendingAssessmentGrading" (
    "questionId" TEXT NOT NULL PRIMARY KEY,
    "answerZh" TEXT NOT NULL,
    "answerEn" TEXT,
    "claimId" TEXT NOT NULL,
    "claimExpiresAt" DATETIME NOT NULL,
    "failure" TEXT,
    CONSTRAINT "PendingAssessmentGrading_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "StudyQuestion" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
