import type { Metadata } from "next";
import Link from "next/link";
import { listDemoBooks } from "../../lib/books";
import { BookForm } from "./book-form";

export const metadata: Metadata = { title: "词书" };
export const dynamic = "force-dynamic";

export default async function BooksPage() {
  const books = await listDemoBooks();

  return (
    <>
      <header className="page-heading">
        <h1>词书</h1>
        <Link href="/books/import">批量导入词条</Link>
      </header>
      <BookForm action="create" endpoint={(process.env.VOCAB_BASE_PATH ?? "") + "/api/books"} />
      {books.length === 0 ? (
        <p className="notice" role="status">暂无词书。请初始化演示数据后刷新。</p>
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
