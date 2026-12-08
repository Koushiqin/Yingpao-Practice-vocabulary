"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition, type FormEvent } from "react";
import type { ImportPreview, ImportReport, ImportStatus } from "../../../lib/import-contract";
import styles from "./import.module.css";

const labels: Record<ImportStatus, string> = {
  ready: "可导入", imported: "已导入", duplicate: "重复", invalid: "失败",
};

function Results({ report, confirmed }: { report: ImportReport; confirmed: boolean }) {
  const { counts, rows } = report;
  return (
    <section className="book-card" aria-labelledby="import-result">
      <h2 id="import-result">{confirmed ? "导入结果" : "导入预览"}</h2>
      <p role="status">
        {labels[confirmed ? "imported" : "ready"]} {confirmed ? counts.imported : counts.ready} 条 · 重复 {counts.duplicate} 条 · 失败 {counts.invalid} 条
      </p>
      {rows.length > 0 && (
        <div className={styles.table}>
          <table aria-labelledby="import-result">
            <thead><tr><th scope="col">行号</th><th scope="col">单词</th><th scope="col">释义</th><th scope="col">结果</th></tr></thead>
            <tbody>{rows.map((row) => (
              <tr key={row.line}>
                <td>{row.line}</td><td lang="en">{row.spelling}</td><td>{row.meaning}</td>
                <td>{labels[row.status]}{row.message && <p>{row.message}</p>}
                  {row.sameSpelling && row.status !== "invalid" && row.status !== "duplicate" && <p>发现同拼写词条。</p>}
                </td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {confirmed && report.bookId && <Link href={`/books/${encodeURIComponent(report.bookId)}`}>查看词书</Link>}
      {confirmed && !report.bookId && <p>没有有效词条，未创建新词书。</p>}
    </section>
  );
}

export function ImportForm({ endpoint, books }: { endpoint: string; books: { id: string; title: string }[] }) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [bookId, setBookId] = useState("");
  const [preview, setPreview] = useState<ImportPreview>();
  const [result, setResult] = useState<ImportReport>();
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();

  function send(action: "preview" | "confirm") {
    const form = formRef.current;
    if (!form || pending || (action === "confirm" && !preview)) return;
    const data = new FormData(form);
    data.set("action", action);
    if (action === "confirm" && preview) data.set("confirmationId", preview.confirmationId);
    if (action === "preview") {
      setPreview(undefined);
      setResult(undefined);
    }
    setError("");
    startTransition(async () => {
      try {
        const response = await fetch(endpoint, { method: "POST", body: data });
        if (!response.ok) {
          const body = await response.json().catch(() => null);
          throw new Error(body?.error ?? "导入请求失败，请重试。");
        }
        if (action === "preview") setPreview(await response.json());
        else {
          const imported: ImportReport = await response.json();
          setResult(imported);
          if (imported.bookId && !data.get("bookId")) router.refresh();
        }
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : "导入请求失败，请重试。");
      }
    });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    send("preview");
  }

  return (
    <div className={styles.stack}>
      <form ref={formRef} className="book-card" onSubmit={submit} onChange={() => {
        setPreview(undefined); setResult(undefined); setError("");
      }}>
        <fieldset disabled={pending} className={`book-form-fields ${styles.fields}`}>
          <label>导入到<select name="bookId" value={bookId} onChange={(event) => setBookId(event.target.value)}>
            <option value="">新建词书</option>
            {books.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
          </select></label>
          {!bookId && <label>新词书名称<input name="title" required /></label>}
          <label>选择文件<input name="file" type="file" accept=".csv,.txt" required /></label>
          <button className="button" type="submit">{preview || result ? "重新预览" : "预览导入"}</button>
        </fieldset>
      </form>
      {error && <p className="notice" role="alert">{error}</p>}
      {pending && <p role="status">正在处理文件…</p>}
      {result ? <Results report={result} confirmed /> : preview && <Results report={preview} confirmed={false} />}
      {preview && !result && (
        <div>
          <button className="button" type="button" onClick={() => send("confirm")} disabled={pending || preview.counts.ready === 0}>
            确认导入
          </button>
        </div>
      )}
    </div>
  );
}
