ALTER TABLE "TeacherBookVersionWord" ADD COLUMN "choiceOptions" JSONB;
ALTER TABLE "TeacherBookVersionWord" ADD COLUMN "choiceAnswer" TEXT;
ALTER TABLE "TeacherTask" ADD COLUMN "choicePolicy" TEXT NOT NULL DEFAULT 'dynamic';
ALTER TABLE "StudyAssessment" ADD COLUMN "choicePolicy" TEXT NOT NULL DEFAULT 'dynamic';
ALTER TABLE "StudyAssessment" ADD COLUMN "materialBookId" TEXT;
ALTER TABLE "StudyAssessment" ADD COLUMN "materialVersion" TEXT;
ALTER TABLE "StudyQuestion" ADD COLUMN "assessmentFixedChoice" BOOLEAN NOT NULL DEFAULT false;
