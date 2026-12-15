import Link from "next/link";
import { db } from "../lib/db";
import { countLearnedToday } from "../lib/learning";
import { reviewEmptyMessage } from "../lib/learning-contract";
import { reviewSummary } from "../lib/review";
import { routes } from "../lib/routes";
import { countLearningStreak, readDailyLearningPlan } from "../lib/statistics";
import { requirePageStudent } from "../lib/student-identity";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const { userId } = await requirePageStudent();
  const now = new Date();
  const [todayLearned, { pending, todayReviewed }, plan, streak] = await Promise.all([
    countLearnedToday(userId, undefined, now),
    reviewSummary(userId, now),
    readDailyLearningPlan(db, userId, now),
    countLearningStreak(userId, now),
  ]);
  const { autonomousGoal: dailyGoal, autonomousPassed } = plan;
  return (
    <section className="intro" aria-labelledby="page-title">
      <div className="home-heading">
        <h1 id="page-title">备考词书</h1>
        <p>连续学习 <strong>{streak}</strong> 天</p>
      </div>
      <p>从 SAT、雅思或托福词书开始，学习英语词汇和中文释义。</p>
      <p className="home-stat-line">
        <span>今日已学 <strong>{todayLearned}</strong> 个词</span>{" "}
        <span><span aria-hidden="true">·</span>{" "}
          {dailyGoal === null ? (
            <Link href={routes.settings}>设置每日新词目标</Link>
          ) : (
            <>每日新词目标 <strong>{autonomousPassed} / {dailyGoal}</strong> 个词</>
          )}
        </span>
        {dailyGoal !== null && autonomousPassed >= dailyGoal && (
          <>{" "}<span><span aria-hidden="true">·</span> 今日新词目标已完成</span></>
        )}
      </p>
      <p className="home-stat-line">
        <span data-home-stat="reviewed">今日已复习 <strong>{todayReviewed}</strong> 个词</span>{" "}
        <span><span aria-hidden="true">·</span>{" "}
          <span data-home-stat="pending">待复习 <strong>{pending}</strong> 个词</span>
        </span>
      </p>
      {pending === 0 && <p>{reviewEmptyMessage(todayReviewed > 0)}</p>}
      <div className="study-actions home-actions">
        <Link className="button" href={routes.learn}>学新词</Link>
        <Link className="button" href={routes.review}>到期复习</Link>
        <Link className="button home-action-secondary" href={routes.books}>查看词书</Link>
        <Link className="button home-action-secondary" href={routes.learned}>全部已学</Link>
        <Link className="button home-action-secondary" href={routes.teacherTasks}>老师任务</Link>
      </div>
    </section>
  );
}
