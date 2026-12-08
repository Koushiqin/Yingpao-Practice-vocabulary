import Link from "next/link";
import { countLearnedToday } from "../lib/learning";
import { routes } from "../lib/routes";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const todayLearned = await countLearnedToday();
  return (
    <section className="intro" aria-labelledby="page-title">
      <h1 id="page-title">备考词书</h1>
      <p>从 SAT、雅思或托福词书开始，学习英语词汇和中文释义。</p>
      <p>今日已学 <strong>{todayLearned}</strong> 个词</p>
      <div className="study-actions">
        <Link className="button" href={routes.learn}>学新词</Link>
        <Link href={routes.books}>查看词书</Link>
      </div>
    </section>
  );
}
