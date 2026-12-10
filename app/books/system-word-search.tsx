"use client";

import { useRouter } from "next/navigation";
import { useDetailWrite } from "./book-detail-controls";
import { useState, type FormEvent } from "react";
import type { searchSystemWords } from "../../lib/words";

type Results = Awaited<ReturnType<typeof searchSystemWords>> & { query: string };

export function SystemWordSearch({ endpoint, bookId }: { endpoint: string; bookId: string }) {
  const router = useRouter();
  const [results, setResults] = useState<Results>();
  const [addedIds, setAddedIds] = useState(() => new Set<string>());
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [adding, startAdding] = useDetailWrite();

  async function search(query: string, page: number) {
    setFeedback("");
    setError("");
    setPending(true);
    try {
      const params = new URLSearchParams({ q: query, page: String(page) });
      const response = await fetch(endpoint + "?" + params);
      if (!response.ok) throw new Error("搜索失败。");
      setResults({ ...await response.json(), query });
    } catch {
      setError("搜索失败，请重试。");
    } finally {
      setPending(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = String(new FormData(event.currentTarget).get("query") ?? "").trim();
    if (!query) {
      setError("请输入单词拼写。");
      return;
    }
    search(query, 1);
  }

  function add(wordId: string, spelling: string) {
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
        setAddedIds((previous) => new Set(previous).add(wordId));
        setFeedback(result.added ? `已添加 ${spelling}。` : `这本词书已有 ${spelling}。`);
        router.refresh();
      } catch {
        setError("添加失败，请重试。");
      }
    });
  }

  return (
    <section className="book-card book-form" aria-labelledby="system-word-heading">
      <h2 id="system-word-heading">搜索系统词</h2>
      <form className="book-form-fields" onSubmit={submit}>
        <label>单词拼写<input name="query" lang="en" required /></label>
        <button className="button" type="submit" disabled={pending}>搜索</button>
      </form>
      {error && <p role="alert">{error}</p>}
      {feedback && <p role="status">{feedback}</p>}
      {results && (
        <>
          {results.items.length ? (
            <dl>
              {results.items.map(({ id, spelling, meaning }) => (
                <div key={id}>
                  <dt lang="en">{spelling}</dt>
                  <dd className="study-actions">
                    {meaning}
                    <button
                      className="button"
                      type="button"
                      disabled={pending || adding || addedIds.has(id)}
                      aria-label={addedIds.has(id) ? `已添加 ${spelling}` : `添加 ${spelling}`}
                      onClick={() => add(id, spelling)}
                    >
                      {addedIds.has(id) ? "已添加" : "添加"}
                    </button>
                  </dd>
                </div>
              ))}
            </dl>
          ) : <p role="status">没有找到匹配的系统词。</p>}
          {(results.page > 1 || results.hasNextPage) && (
            <nav className="study-actions book-pagination" aria-label="系统词搜索分页">
              {results.page > 1 && (
                <button type="button" disabled={pending} onClick={() => search(results.query, results.page - 1)}>上一页</button>
              )}
              <span>第 {results.page} 页</span>
              {results.hasNextPage && (
                <button type="button" disabled={pending} onClick={() => search(results.query, results.page + 1)}>下一页</button>
              )}
            </nav>
          )}
        </>
      )}
    </section>
  );
}
