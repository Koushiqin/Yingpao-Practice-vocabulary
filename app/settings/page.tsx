import type { Metadata } from "next";
import { readStudyCapacities } from "../../lib/sessions";
import { readDailyGoal } from "../../lib/statistics";
import { requirePageStudent } from "../../lib/student-identity";
import { CapacityForm } from "./capacity-form";
import { DailyGoalForm } from "./daily-goal-form";

export const metadata: Metadata = { title: "学习设置" };
export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const { userId } = await requirePageStudent();
  const [{ learnCapacity, reviewCapacity }, dailyGoal] = await Promise.all([
    readStudyCapacities(userId), readDailyGoal(userId),
  ]);
  const endpoint = (process.env.VOCAB_BASE_PATH ?? "") + "/api/sessions";
  return (
    <>
      <header className="page-heading"><h1>学习设置</h1></header>
      <section className="book-card study-sheet" aria-labelledby="capacity-title">
        <h2 id="capacity-title">每组词数</h2>
        <p id="capacity-help">输入 1–100 的整数。设置从对应类型的下一组生效。</p>
        <CapacityForm endpoint={endpoint} kind="LEARN" initialCapacity={learnCapacity} />
        <CapacityForm endpoint={endpoint} kind="REVIEW" initialCapacity={reviewCapacity} />
      </section>
      <section className="book-card study-sheet" aria-labelledby="daily-goal-title">
        <h2 id="daily-goal-title">每日目标</h2>
        <DailyGoalForm endpoint={endpoint} initialGoal={dailyGoal} />
      </section>
    </>
  );
}
