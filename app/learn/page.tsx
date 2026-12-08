import type { Metadata } from "next";
import { LearningCard } from "./learning-card";

export const metadata: Metadata = { title: "学新词" };

export default function LearnPage() {
  const endpoint = (process.env.VOCAB_BASE_PATH ?? "") + "/api/learn";
  return (
    <>
      <header className="page-heading">
        <h1>学新词</h1>
      </header>
      <LearningCard endpoint={endpoint} />
    </>
  );
}
