import type { Metadata } from "next";
import { RoundsCard } from "./rounds-card";

export const metadata: Metadata = { title: "学新词" };

export default function LearnPage() {
  const basePath = process.env.VOCAB_BASE_PATH ?? "";
  return (
    <>
      <header className="page-heading">
        <h1>学新词</h1>
      </header>
      <RoundsCard endpoint={basePath + "/api/learn/rounds"} legacyEndpoint={basePath + "/api/learn"} />
    </>
  );
}
