"use client";

import { useRouter } from "next/navigation";
import { useBookMembershipChanges, useDetailWrite } from "./book-detail-controls";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { searchSystemWords } from "../../lib/words";
import styles from "./book-detail.module.css";

type SearchTarget = { query: string; page: number };
type Results = NonNullable<Awaited<ReturnType<typeof searchSystemWords>>> & { query: string; revision: number };

export function SystemWordSearch({ endpoint, bookId }: { endpoint: string; bookId: string }) {
  const router = useRouter();
  const { revision, invalidate, currentRevision } = useBookMembershipChanges();
  const latestRequest = useRef<{ target: SearchTarget; revision: number } | undefined>(undefined);
  const [requestedTarget, setRequestedTarget] = useState<SearchTarget>();
  const [results, setResults] = useState<Results>();
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState("");
  const [searchError, setSearchError] = useState("");
  const [pending, setPending] = useState(false);
  const [adding, startAdding] = useDetailWrite();
  const stale = Boolean(results && (
    results.revision !== revision || results.query !== requestedTarget?.query || results.page !== requestedTarget?.page
  ));

  const search = useCallback(async (target: SearchTarget) => {
    const request = { target, revision: currentRevision() };
    latestRequest.current = request;
    setRequestedTarget(target);
    const isCurrent = () => latestRequest.current === request && currentRevision() === request.revision;
    setSearchError("");
    setPending(true);
    try {
      const params = new URLSearchParams({ bookId, q: target.query, page: String(target.page) });
      const response = await fetch(endpoint + "?" + params);
      if (!response.ok) throw new Error("搜索失败。");
      const payload = await response.json();
      if (isCurrent()) setResults({ ...payload, query: target.query, revision: request.revision });
    } catch {
      if (isCurrent()) setSearchError("搜索失败，请重试。");
    } finally {
      if (isCurrent()) setPending(false);
    }
  }, [bookId, endpoint, currentRevision]);

  useEffect(() => {
    const request = latestRequest.current;
    if (request && request.revision < revision) void search(request.target);
  }, [revision, search]);

  function submitSearch(query: string, page: number) {
    setFeedback("");
    setError("");
    void search({ query, page });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = String(new FormData(event.currentTarget).get("query") ?? "").trim();
    if (!query) {
      setError("请输入单词拼写。");
      return;
    }
    submitSearch(query, 1);
  }

  function add(wordId: string, spelling: string) {
    if (pending || stale || adding || results?.revision !== currentRevision()) return;
    setFeedback("");
    setError("");
    startAdding(async () => {
      try {
        const response = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ bookId, wordId }),
        });
        const result = await response.json();
        if (!response.ok) {
          setError(result.error ?? "添加失败，请重试。");
          return;
        }
        setFeedback(result.added ? `已添加 ${spelling}。` : `这本词书已有 ${spelling}。`);
        invalidate();
        router.refresh();
      } catch {
        setError("添加失败，请重试。");
      }
    });
  }

  return (
    <section className={`book-card book-form ${styles.systemSearch}`} aria-labelledby="system-word-heading">
      <h2 id="system-word-heading">搜索系统词</h2>
      <form className={`book-form-fields ${styles.searchForm}`} onSubmit={submit}>
        <label>单词拼写<input name="query" lang="en" required /></label>
        <button className="button" type="submit">搜索</button>
      </form>
      {error && <p role="alert">{error}</p>}
      {feedback && <p role="status">{feedback}</p>}
      {stale && <p role="status">结果待更新</p>}
      {searchError && <p role="alert">{searchError}</p>}
      {searchError && <button type="button" onClick={() => {
        const request = latestRequest.current;
        if (request) void search(request.target);
      }}>重试</button>}
      {results && (
        <>
          {results.items.length ? (
            <dl className={styles.searchResults}>
              {results.items.map(({ id, spelling, meaning, inBook }) => (
                <div className={styles.searchResult} key={id}>
                  <dt lang="en">{spelling}</dt>
                  <dd className={styles.searchMeaning}>
                    <span>{meaning}</span>
                    <button
                      className="button"
                      type="button"
                      disabled={pending || stale || adding || inBook}
                      aria-label={inBook ? `已添加 ${spelling}` : `添加 ${spelling}`}
                      onClick={() => add(id, spelling)}
                    >
                      {inBook ? "已添加" : "添加"}
                    </button>
                  </dd>
                </div>
              ))}
            </dl>
          ) : <p role="status">没有找到匹配的系统词。</p>}
          {(results.page > 1 || results.hasNextPage) && (
            <nav className="study-actions book-pagination" aria-label="系统词搜索分页">
              {results.page > 1 && (
                <button type="button" disabled={pending || stale} onClick={() => submitSearch(results.query, results.page - 1)}>上一页</button>
              )}
              <span>第 {results.page} 页</span>
              {results.hasNextPage && (
                <button type="button" disabled={pending || stale} onClick={() => submitSearch(results.query, results.page + 1)}>下一页</button>
              )}
            </nav>
          )}
        </>
      )}
    </section>
  );
}
