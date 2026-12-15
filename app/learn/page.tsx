import type { Metadata } from "next";
import { requirePageStudent } from "../../lib/student-identity";
import { RoundsCard } from "./rounds-card";

export const metadata: Metadata = { title: "学新词" };

export const dynamic = "force-dynamic";

export default async function LearnPage() {
  await requirePageStudent();
  const basePath = process.env.VOCAB_BASE_PATH ?? "";
  return (
    <>
      <header className="page-heading">
        <h1>学新词</h1>
      </header>
      <RoundsCard endpoint={basePath + "/api/learn/rounds"} legacyEndpoint={basePath + "/api/learn"}
        demo={process.env.VOCAB_IDENTITY_MODE === "demo"} />
    </>
  );
}
