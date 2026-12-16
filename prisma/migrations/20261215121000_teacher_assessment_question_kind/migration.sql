ALTER TABLE "StudyQuestion" ADD COLUMN "assessmentMethod" TEXT;
ALTER TABLE "StudyQuestion" ADD COLUMN "assessmentFallback" BOOLEAN;
ALTER TABLE "LearnRoundQuestion" ADD COLUMN "candidateOrder" JSONB;
ALTER TABLE "LearnRoundQuestion" ADD COLUMN "candidateIndex" INTEGER;
