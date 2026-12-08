import type { Metadata } from "next";
import { LearningCard } from "./learning-card";

export const metadata: Metadata = { title: "学新词" };

export default function LearnPage() {
  const basePath = process.env.VOCAB_BASE_PATH ?? "";
  return (
    <>
      <header className="page-heading">
        <h1>学新词</h1>
      </header>
      <LearningCard endpoint={basePath + "/api/learn"} sessionsEndpoint={basePath + "/api/sessions"} />
    </>
  );
}
