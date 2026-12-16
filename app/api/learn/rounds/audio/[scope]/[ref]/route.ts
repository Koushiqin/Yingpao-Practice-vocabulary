import { readAssessmentAudio } from "../../../../../../../lib/assessment-audio";
import { isTemporaryQuestionError } from "../../../../../../../lib/assessment-questions";
import { roundAudioAsset } from "../../../../../../../lib/learn-rounds";
import { withStudent } from "../../../../../../../lib/student-identity";

export async function GET(request: Request, { params }: { params: Promise<{ scope: string; ref: string }> }) {
  const { scope, ref } = await params;
  return withStudent(request, async userId => {
    if (scope !== "question" && scope !== "study") return new Response(null, { status: 404 });
    try {
      const assetId = await roundAudioAsset(userId, scope, ref);
      if (!assetId) return new Response(null, { status: 404 });
      const audio = await readAssessmentAudio(assetId);
      if (audio.kind !== "ready") return new Response(null, { status: audio.kind === "missing" ? 404 : 503 });
      return new Response(new Uint8Array(audio.bytes), { headers: { "Content-Type": "audio/mpeg" } });
    } catch (error) {
      if (isTemporaryQuestionError(error)) return new Response(null, { status: 503 });
      throw error;
    }
  });
}
