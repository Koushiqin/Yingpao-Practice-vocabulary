import type { Metadata } from "next";
import Link from "next/link";
import { listBooks } from "../../lib/books";
import { requirePageStudent } from "../../lib/student-identity";
import { CreateBookDialog } from "./create-book-dialog";
import styles from "./book-list.module.css";

export const metadata: Metadata = { title: "词书" };
export const dynamic = "force-dynamic";

export default async function BooksPage({
  searchParams,
}: { searchParams: Promise<{ q?: string | string[] }> }) {
  const { q } = await searchParams;
  const query = (Array.isArray(q) ? q[0] : q)?.trim() ?? "";
  const basePath = process.env.VOCAB_BASE_PATH ?? "";
  const { userId } = await requirePageStudent();
  const books = await listBooks(userId, query);

  return (
    <>
      <header className="page-heading">
        <h1>词书</h1>
      </header>
      <div className={`book-card ${styles.toolbar}`}>
        <form role="search" method="get" action={basePath + "/books"} className="book-form-fields">
          <label>
            <input type="search" name="q" aria-label="搜索词书" placeholder="搜索词书" defaultValue={query} />
          </label>
          <button className="button" type="submit">搜索</button>
        </form>
        <CreateBookDialog endpoint={basePath + "/api/books"} />
      </div>
      {books.length === 0 ? (
        <p className="notice" role="status">
          {query ? "没有找到匹配的词书。" : "暂无词书。请初始化演示数据后刷新。"}
        </p>
      ) : (
        <div className="book-grid">
          {books.map((book) => (
            <section className="book-card" key={book.id} aria-labelledby={book.id}>
              <header>
                <h2 id={book.id}><Link href={`/books/${book.id}`}>{book.title}</Link></h2>
                <p>
                  {book.kind === "SYSTEM" ? "内置词书" : "自建词书"} · {book._count.members} 个词 ·{" "}
                  {book.enabled.length ? "已启用" : "未启用"}
                </p>
              </header>
              {book.members.length ? (
                <dl>
                  {book.members.map(({ word }) => (
                    <div key={word.id}>
                      <dt lang="en">{word.spelling}</dt>
                      <dd>{word.meaning}</dd>
                    </div>
                  ))}
                </dl>
              ) : <p>这本词书暂无词条。</p>}
            </section>
          ))}
        </div>
      )}
    </>
  );
}
