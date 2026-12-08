import Link from "next/link";
import { notFound } from "next/navigation";
import { bookPageNumber, getDemoBook } from "../../../lib/books";
import { BookForm } from "../book-form";
import { SystemWordSearch } from "../system-word-search";
import { BookRemoval } from "../book-removal";
import { MeaningEditor } from "../../learned/meaning-editor";

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ page?: string | string[] }>;
};

export default async function BookPage({ params, searchParams }: Props) {
  const { id } = await params;
  const { page: pageParam } = await searchParams;
  const page = bookPageNumber(typeof pageParam === "string" ? pageParam : undefined);
  const book = await getDemoBook(id, page);
  if (!book || page > book.pageCount) notFound();
  const basePath = process.env.VOCAB_BASE_PATH ?? "";
  const endpoint = basePath + "/api/books";

  return (
    <>
      <header className="page-heading">
        <Link href="/books">返回词书</Link>
        <h1>{book.title}</h1>
        {book.kind === "CUSTOM" && (
          <BookRemoval endpoint={endpoint} bookId={id} target={{ title: book.title }} afterRemoval="/books" />
        )}
      </header>
      <BookForm action="set-enabled" endpoint={endpoint} bookId={id} enabled={book.enabled} />
      {book.kind === "CUSTOM" && (
        <>
          <BookForm action="add-word" endpoint={endpoint} bookId={id} />
          <SystemWordSearch endpoint={basePath + "/api/words"} bookId={id} />
        </>
      )}
      <section className="book-card book-detail" aria-labelledby="book-words">
        <h2 id="book-words">词条</h2>
        {book.members.length ? (
          <dl>
            {book.members.map(({ word }) => (
              <div key={word.id}>
                <dt lang="en">{word.spelling}</dt>
                <dd>
                  {word.meaning}
                  {book.kind === "CUSTOM" && (
                    <aside className="maintenance-controls" aria-label={`${word.spelling} 的词条操作`}>
                      {word.id.startsWith("custom-") && (
                        <MeaningEditor endpoint={basePath + "/api/words"} wordId={word.id} spelling={word.spelling} meaning={word.meaning} />
                      )}
                      <BookRemoval
                        endpoint={endpoint}
                        bookId={id}
                        target={{ title: word.spelling, wordId: word.id }}
                        afterRemoval={page > 1 && book.members.length === 1 ? `/books/${encodeURIComponent(id)}?page=${page - 1}` : undefined}
                      />
                    </aside>
                  )}
                </dd>
              </div>
            ))}
          </dl>
        ) : <p>这本词书暂无词条。</p>}
        {book.pageCount > 1 && (
          <nav className="study-actions book-pagination" aria-label="词条分页">
            {page > 1 && <Link href={`?page=${page - 1}`}>上一页</Link>}
            <span>第 {page} 页，共 {book.pageCount} 页</span>
            {page < book.pageCount && <Link href={`?page=${page + 1}`}>下一页</Link>}
          </nav>
        )}
      </section>
    </>
  );
}
