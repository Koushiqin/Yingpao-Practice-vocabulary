import Link from "next/link";
import { notFound } from "next/navigation";
import { bookPageNumber, getBook, getBookUnits } from "../../../lib/books";
import { requirePageStudent } from "../../../lib/student-identity";
import { readExamples } from "../../../lib/questions";
import { MeaningEditor } from "../../learned/meaning-editor";
import { BookDetailControls, BookDetailReturnButton, BookDetailReturnFeedback } from "../book-detail-controls";
import styles from "../book-detail.module.css";
import { BookForm } from "../book-form";
import { BookRemoval } from "../book-removal";
import { RenameBookDialog } from "../rename-book-dialog";
import { SystemWordSearch } from "../system-word-search";

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ page?: string | string[] }>;
};
type DetailWord = Awaited<ReturnType<typeof getBookUnits>>[number]["members"][number]["word"];

export default async function BookPage({ params, searchParams }: Props) {
  const { id } = await params;
  const { page: pageParam } = await searchParams;
  const page = bookPageNumber(typeof pageParam === "string" ? pageParam : undefined);
  const { userId } = await requirePageStudent();
  const book = await getBook(userId, id, page, { ungroupedOnly: true, includeWordContent: true });
  if (!book || page > book.pageCount) notFound();
  const units = page === 1 ? await getBookUnits(userId, id) : [];
  const basePath = process.env.VOCAB_BASE_PATH ?? "";
  const endpoint = basePath + "/api/books";
  const wordsEndpoint = basePath + "/api/words";
  const custom = book.kind === "CUSTOM";
  const previousPage = page > 1 && book.members.length === 1 ? `/books/${encodeURIComponent(id)}?page=${page - 1}` : undefined;

  function wordRow(word: DetailWord, unit?: { id: string; name: string }) {
    return <div className={styles.row} key={word.id}>
      <dt><strong lang="en">{word.spelling}</strong>
        <span className={styles.sounds}>
          {word.phoneticUk && <span aria-label={`英式音标 ${word.phoneticUk}`}>英 {word.phoneticUk}</span>}
          {word.phoneticUs && <span aria-label={`美式音标 ${word.phoneticUs}`}>美 {word.phoneticUs}</span>}
        </span>
      </dt>
      <dd>
        {word.meaningZh && <p>{word.meaningZh}</p>}
        {word.meaningEn && <p lang="en">{word.meaningEn}</p>}
        {!word.meaningZh && !word.meaningEn && word.meaning}
      </dd>
      <dd>{readExamples(word.examples).map((pair, index) => <p key={index}>
        <span lang="en">{pair.sentence}</span>{pair.translation && <><br />{pair.translation}</>}
      </p>)}</dd>
      {custom && <dd className={styles.actions} aria-label={`${word.spelling} 的词条操作`}>
        {word.id.startsWith("custom-") && <MeaningEditor endpoint={wordsEndpoint} wordId={word.id}
          spelling={word.spelling} meaning={word.meaning} meaningZh={word.meaningZh} meaningEn={word.meaningEn} />}
        <BookRemoval endpoint={endpoint} bookId={id} target={{ title: word.spelling, wordId: word.id, unit }}
          afterRemoval={unit ? undefined : previousPage} />
      </dd>}
    </div>;
  }

  return <BookDetailControls key={id}>
    <header className="page-heading">
      <div className={styles.title}><h1>{book.title}</h1><span role="status">{book.enabled ? "已启用" : "未启用"}</span></div>
      <div className={styles.manage}>
        <BookForm action="set-enabled" endpoint={endpoint} bookId={id} enabled={book.enabled} />
        <BookDetailReturnButton />
        {custom && <RenameBookDialog endpoint={endpoint} bookId={id} title={book.title} />}
        {custom && <BookRemoval endpoint={endpoint} bookId={id} target={{ title: book.title }} afterRemoval="/books" />}
      </div>
      <BookDetailReturnFeedback />
    </header>
    {custom && <>
      <BookForm action="add-word" endpoint={endpoint} bookId={id} />
      <SystemWordSearch endpoint={wordsEndpoint} bookId={id} />
    </>}
    {units.map(unit => <section key={unit.id} className="book-card book-detail" aria-labelledby={unit.id}>
      <h2 id={unit.id}>{unit.name}</h2>
      <dl>{unit.members.map(({ word }) => wordRow(word, { id: unit.id, name: unit.name }))}</dl>
    </section>)}
    {!units.length && !book.members.length && <p>这本词书暂无词条。</p>}
    {book.members.length > 0 && <section className="book-card book-detail" aria-labelledby="book-words">
      <h2 id="book-words">{custom ? "未分单元" : "词条"}</h2>
      <dl>{book.members.map(({ word }) => wordRow(word))}</dl>
      {book.pageCount > 1 && <nav className="study-actions book-pagination" aria-label="词条分页">
        {page > 1 && <Link href={`?page=${page - 1}`}>上一页</Link>}
        <span>第 {page} 页，共 {book.pageCount} 页</span>
        {page < book.pageCount && <Link href={`?page=${page + 1}`}>下一页</Link>}
      </nav>}
    </section>}
  </BookDetailControls>;
}
