import type { Metadata } from "next";
import Link from "next/link";
import { learnedQuery, learnedSortLabels, listLearnedBookFilters, listLearnedWords } from "../../lib/learned";
import { learningDay } from "../../lib/learning-day";
import { routes } from "../../lib/routes";
import { requirePageStudent } from "../../lib/student-identity";
import { MeaningEditor } from "./meaning-editor";

export const metadata: Metadata = { title: "全部已学" };
export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function LearnedPage({ searchParams }: Props) {
  const { userId } = await requirePageStudent();
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) {
    const first = Array.isArray(value) ? value[0] : value;
    if (first !== undefined) params.set(key, first);
  }
  const query = learnedQuery(params);
  const wordsEndpoint = (process.env.VOCAB_BASE_PATH ?? "") + "/api/words";
  const [{ items, page, hasNextPage }, books] = await Promise.all([
    listLearnedWords(userId, query, true),
    listLearnedBookFilters(userId),
  ]);
  const selectedBookExists = books.some(({ id }) => id === query.bookId);
  const pageLink = (page: number) => ({
    pathname: routes.learned,
    query: { ...query, page },
  });

  return (
    <>
      <header className="page-heading">
        <h1>全部已学</h1>
      </header>
      <section className="book-card learned-sheet" aria-label="已学词列表">
        <form className="study-actions learned-filters" method="get" aria-label="筛选和排序">
          <label>
            词书
            <select name="bookId" defaultValue={query.bookId ?? ""}>
              <option value="">全部词书</option>
              {query.bookId && !selectedBookExists && <option value={query.bookId}>已不可用的词书</option>}
              {books.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
            </select>
          </label>
          <label>
            排序
            <select name="sort" defaultValue={query.sort}>
              {Object.entries(learnedSortLabels).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </label>
          <button className="button" type="submit">应用</button>
        </form>
        {items.length ? (
          <dl>
            {items.map(({ wordId, spelling, meaning, meaningZh, meaningEn, firstLearnedAt }) => {
              const day = learningDay(firstLearnedAt);
              return (
                <div key={wordId}>
                  <dt lang="en">{spelling}</dt>
                  <dd>
                    {meaning}<small>首次完成 <time dateTime={day}>{day}</time></small>
                    {wordId.startsWith("custom-") && (
                      <MeaningEditor endpoint={wordsEndpoint} wordId={wordId} spelling={spelling}
                        meaning={meaning} meaningZh={meaningZh} meaningEn={meaningEn} />
                    )}
                  </dd>
                </div>
              );
            })}
          </dl>
        ) : (
          <p className="notice">{page > 1 ? "这一页没有已学词。" : query.bookId ? "这本词书暂无已学词。" : "暂无已学词。"}</p>
        )}
        {(page > 1 || hasNextPage) && (
          <nav className="study-actions learned-pagination" aria-label="已学词分页">
            {page > 2 && <Link href={pageLink(1)}>第一页</Link>}
            {page > 1 && <Link href={pageLink(page - 1)}>上一页</Link>}
            <span>第 {page} 页</span>
            {hasNextPage && <Link href={pageLink(page + 1)}>下一页</Link>}
          </nav>
        )}
      </section>
    </>
  );
}
