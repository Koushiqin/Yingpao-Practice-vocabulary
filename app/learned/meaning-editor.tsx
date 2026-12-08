"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition, type FormEvent } from "react";

type Props = { endpoint: string; wordId: string; spelling: string; meaning: string };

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

function MeaningForm({ endpoint, wordId, meaning, close }: Props & { close: () => void }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextMeaning = String(new FormData(event.currentTarget).get("meaning") ?? "").trim();
    if (!nextMeaning) {
      setError("请输入释义。");
      return;
    }
    setError("");
    startTransition(async () => {
      try {
        const response = await fetch(endpoint, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ wordId, meaning: nextMeaning }),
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
      <label>新释义<input name="meaning" defaultValue={meaning} required /></label>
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
