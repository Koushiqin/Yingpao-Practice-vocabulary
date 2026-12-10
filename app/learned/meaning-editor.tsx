"use client";

import { useRouter } from "next/navigation";
import { useDetailWrite } from "../books/book-detail-controls";
import { useState, type FormEvent } from "react";

type Props = {
  endpoint: string;
  wordId: string;
  spelling: string;
  meaning: string;
  meaningZh?: string | null;
  meaningEn?: string | null;
};

export function MeaningEditor(props: Props) {
  const [editing, setEditing] = useState(false);
  return editing ? (
    <MeaningForm {...props} close={() => setEditing(false)} />
  ) : (
    <button type="button" className="maintenance-action" aria-label={`编辑 ${props.spelling} 的释义`} onClick={() => setEditing(true)}>
      编辑释义
    </button>
  );
}

function MeaningForm({ endpoint, wordId, meaning, meaningZh, meaningEn, close }: Props & { close: () => void }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [pending, write] = useDetailWrite(true);

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const nextZh = String(fields.get("meaningZh") ?? "").trim();
    const nextEn = String(fields.get("meaningEn") ?? "").trim();
    if (!nextZh && !nextEn) {
      setError("请填写中文解释或英文解释。");
      return;
    }
    setError("");
    write(async () => {
      try {
        const response = await fetch(endpoint, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ wordId, meaningZh: nextZh, meaningEn: nextEn }),
        });
        if (!response.ok) {
          const result = await response.json().catch(() => null);
          setError(result?.error ?? "保存释义失败，请重试。");
          return;
        }
        close();
        router.refresh();
      } catch {
        setError("保存释义失败，请重试。");
      }
    });
  }

  return (
    <form className="maintenance-editor" onSubmit={save}>
      {!meaningZh?.trim() && !meaningEn?.trim() && <p>原释义（待归类）：{meaning}</p>}
      <label>中文解释<textarea name="meaningZh" defaultValue={meaningZh ?? ""} rows={2} readOnly={pending} /></label>
      <label>英文解释<textarea name="meaningEn" defaultValue={meaningEn ?? ""} rows={2} lang="en" readOnly={pending} /></label>
      <span className="study-actions">
        <button className="button" type="submit" disabled={pending}>保存释义</button>
        <button type="button" className="maintenance-action" disabled={pending} onClick={close}>
          取消
        </button>
      </span>
      {error && <span role="alert">{error}</span>}
    </form>
  );
}
