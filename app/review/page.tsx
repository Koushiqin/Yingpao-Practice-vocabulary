import type { Metadata } from "next";
import { LearningCard } from "../learn/learning-card";

export const metadata: Metadata = { title: "到期复习" };

export default function ReviewPage() {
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
