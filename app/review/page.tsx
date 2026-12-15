import type { Metadata } from "next";
import { requirePageStudent } from "../../lib/student-identity";
import { LearningCard } from "../learn/learning-card";

export const metadata: Metadata = { title: "到期复习" };

export const dynamic = "force-dynamic";

export default async function ReviewPage() {
  await requirePageStudent();
  const basePath = process.env.VOCAB_BASE_PATH ?? "";
  return (
    <>
      <header className="page-heading">
        <h1>到期复习</h1>
      </header>
      <LearningCard endpoint={basePath + "/api/review"} sessionsEndpoint={basePath + "/api/sessions"} review />
    </>
  );
}
