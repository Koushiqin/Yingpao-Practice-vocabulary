ALTER TABLE "LearnRoundQuestion" ADD COLUMN "retryState" TEXT NOT NULL DEFAULT 'unused';
ALTER TABLE "LearnRoundQuestion" ADD COLUMN "questionPause" TEXT;
