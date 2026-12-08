import Link from "next/link";
import { countLearnedToday } from "../lib/learning";
import { reviewEmptyMessage } from "../lib/learning-contract";
import { reviewSummary } from "../lib/review";
import { routes } from "../lib/routes";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const now = new Date();
  const [todayLearned, { pending, todayReviewed }] = await Promise.all([
    countLearnedToday(undefined, now),
    reviewSummary(now),
  ]);
  return (
    <section className="intro" aria-labelledby="page-title">
      <h1 id="page-title">备考词书</h1>
      <p>从 SAT、雅思或托福词书开始，学习英语词汇和中文释义。</p>
      <p>今日已学 <strong>{todayLearned}</strong> 个词</p>
      <p>今日已复习 <strong>{todayReviewed}</strong> 个词</p>
      <p>待复习 <strong>{pending}</strong> 个词</p>
      {pending === 0 && <p>{reviewEmptyMessage(todayReviewed > 0)}</p>}
      <div className="study-actions">
        {pending > 0 && <Link className="button" href={routes.review}>到期复习</Link>}
        <Link className={pending > 0 ? undefined : "button"} href={routes.learn}>学新词</Link>
        {pending === 0 && <Link href={routes.review}>到期复习</Link>}
        <Link href={routes.books}>查看词书</Link>
        <Link href={routes.learned}>全部已学</Link>
      </div>
    </section>
  );
}
