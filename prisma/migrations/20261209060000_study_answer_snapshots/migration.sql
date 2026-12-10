ALTER TABLE "Word" ADD COLUMN "meaningZh" TEXT;
ALTER TABLE "Word" ADD COLUMN "meaningEn" TEXT;
ALTER TABLE "Word" ADD COLUMN "phoneticUk" TEXT;
ALTER TABLE "Word" ADD COLUMN "phoneticUs" TEXT;
ALTER TABLE "Word" ADD COLUMN "examples" JSONB;
ALTER TABLE "StudyQuestion" ADD COLUMN "explanation" JSONB;

UPDATE "Word"
SET "meaningZh" = CASE "id"
  WHEN 'system-predict' THEN '预测'
  WHEN 'system-evidence' THEN '证据'
  WHEN 'system-contrast' THEN '对比'
  WHEN 'system-sustain' THEN '维持'
  WHEN 'system-clarify' THEN '澄清'
  WHEN 'system-verify' THEN '核实'
END
WHERE "meaningZh" IS NULL
  AND "id" IN ('system-predict', 'system-evidence', 'system-contrast', 'system-sustain', 'system-clarify', 'system-verify');
