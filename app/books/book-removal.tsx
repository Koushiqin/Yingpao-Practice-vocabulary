"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

type Props = {
  endpoint: string;
  bookId: string;
  target: { title: string; wordId?: never } | { wordId: string; title: string };
  afterRemoval?: string;
};

export function BookRemoval({ endpoint, bookId, target, afterRemoval }: Props) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();
  const label = target.wordId ? "移除词条" : "删除词书";

  function remove() {
    if (!window.confirm(`确定${label}「${target.title}」？已学记录会保留。`)) return;
    setError("");
    startTransition(async () => {
      try {
        const params = new URLSearchParams({ id: bookId });
        if (target.wordId) params.set("wordId", target.wordId);
        const response = await fetch(endpoint + "?" + params, { method: "DELETE" });
        if (!response.ok) {
          const result = await response.json().catch(() => null);
          setError(result?.error ?? "操作失败，请重试。");
          return;
        }
        if (afterRemoval) router.replace(afterRemoval);
        router.refresh();
      } catch {
        setError("操作失败，请重试。");
      }
    });
  }

  return (
    <>
      <button type="button" className="maintenance-action" aria-label={`${label} ${target.title}`} disabled={pending} onClick={remove}>
        {label}
      </button>
      {error && <span role="alert">{error}</span>}
    </>
  );
}
