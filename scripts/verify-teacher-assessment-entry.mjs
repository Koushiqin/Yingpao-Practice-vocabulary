import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { withBrowser } from "./verification-browser.mjs";
import { withTestServer } from "./verification-server.mjs";

for (const basePath of ["", "/vocabulary"]) {
  for (const existing of [false, true]) {
    await withTestServer({
      label: "teacher-assessment-entry", basePath,
      async prepare({ workspace }) {
        if (existing) return;
        const page = join(workspace, "app", "legacy-entry-fixture");
        await mkdir(page);
        await writeFile(join(page, "page.tsx"), `
          import { LearningCard } from "../learn/learning-card";
          export default function Page() {
            return <LearningCard endpoint={${JSON.stringify(basePath + "/api/learn")}} />;
          }
        `);
      },
    }, async ({ origin, workspace, database }) => {
      const db = new PrismaClient({ datasourceUrl: "file:" + database.replaceAll("\\", "/") });
      try {
        const oldWord = { id: "old-entry-word", spelling: "old-entry-word", meaning: "old entry meaning" };
        const newWord = { id: "configured-entry-word", spelling: "configured-entry-word", meaning: "configured entry meaning" };
        await db.word.createMany({ data: [oldWord, newWord] });
        await db.book.create({ data: {
          id: "entry-fixture", title: "Entry fixture", kind: "SYSTEM",
          teacherVersions: { create: { version: "v1", bookTitle: "Entry fixture", words: { createMany: { data: [
            { wordId: oldWord.id, position: 1 }, { wordId: newWord.id, position: 2 },
          ] } } } },
        } });
        const task = (wordId, position, assessmentMethods) => db.teacherTask.create({ data: {
          id: wordId, bookId: "entry-fixture", version: "v1", startPosition: position, wordCount: 1,
          startDay: "2020-01-01", plannedDays: 1, deadline: "2020-01-01", publishedAt: new Date("2020-01-01"),
          assessmentMethods, recipients: { create: { userId: "demo" } },
          words: { create: { wordId, position } },
        } });
        const legacy = basePath + "/api/learn";
        const rounds = legacy + "/rounds";
        const learnPage = basePath + "/learn";
        await withBrowser(origin, workspace, async ({ api, click, evaluate, navigate, until, visible, setScenario }) => {
          setScenario(`Teacher assessment entry ${basePath || "/"} existing=${existing}`);
          await api(basePath + "/api/sessions", { action: "capacity", kind: "LEARN", capacity: 1 });
          let old;
          if (existing) {
            await task(oldWord.id, 1);
            old = await api(legacy, { action: "start" });
          }
          await task(newWord.id, 2, ["self-assessment"]);
          await navigate(existing ? learnPage : basePath + "/legacy-entry-fixture");
          if (old) {
            await visible(oldWord.spelling);
            assert.equal((await api(rounds, { action: "resume" })).sessionId, old.sessionId);
            assert.equal((await api(legacy, { action: "resume-legacy", sessionId: old.sessionId })).card.questionId, old.card.questionId);
            if (old.card.mode === "self-assessment") {
              await click("揭晓释义");
              await click("想起来了");
            } else {
              await click("开始测试");
              await click(old.card.meaning);
            }
            await click("再学一组");
          } else {
            await until("legacy start returned 409", () => evaluate(endpoint => performance.getEntriesByType("resource")
              .some(entry => new URL(entry.name).pathname === endpoint && entry.responseStatus === 409), legacy));
          }
          await until("routed to rounds", () => evaluate(path => location.pathname === path, learnPage));
          await visible(newWord.spelling);
          const state = await api(rounds, { action: "resume" });
          assert.equal(state.phase, "study");
          assert.equal(state.card.wordId, newWord.id);
          if (old) assert.notEqual(state.sessionId, old.sessionId);
          await navigate(learnPage);
          await visible(newWord.spelling);
          assert.equal(await evaluate(() => document.querySelector(".study-sheet")?.dataset.sessionId), state.sessionId);
        });
        console.log(`Passed ${basePath || "/"} ${existing ? "existing legacy group" : "legacy start redirect"}`);
      } finally {
        await db.$disconnect();
      }
    });
  }
}
