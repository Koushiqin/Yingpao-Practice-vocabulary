"use client";

import { useRouter } from "next/navigation";
import { useBookMembershipChanges, useDetailWrite } from "./book-detail-controls";
import { useState } from "react";

type Props = {
  endpoint: string;
  bookId: string;
  target: { title: string; wordId?: never } | { wordId: string; title: string; unit?: { id: string; name: string } };
  afterRemoval?: string;
};

export function BookRemoval({ endpoint, bookId, target, afterRemoval }: Props) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [pending, write] = useDetailWrite();
  const { invalidate } = useBookMembershipChanges();
  const label = target.wordId ? "移除词条" : "删除词书";

  function remove() {
    const action = target.wordId && target.unit ? `从「${target.unit.name}」移除词条` : label;
    if (!window.confirm(`确定${action}「${target.title}」？已学记录会保留。`)) return;
    setError("");
    write(async () => {
      try {
        const params = new URLSearchParams({ id: bookId });
        if (target.wordId) {
          params.set("wordId", target.wordId);
          if (target.unit) params.set("unitId", target.unit.id);
        }
        const response = await fetch(endpoint + "?" + params, { method: "DELETE" });
        if (!response.ok) {
          const result = await response.json().catch(() => null);
          setError(result?.error ?? "操作失败，请重试。");
          return;
        }
        if (target.wordId) invalidate();
        if (afterRemoval) router.replace(afterRemoval);
        router.refresh();
      } catch {
        setError("操作失败，请重试。");
      }
    });
  }

  return (
    <>
      <button type="button" className={target.wordId ? "maintenance-action" : "button"} aria-label={`${label} ${target.title}`} disabled={pending} onClick={remove}>
        {label}
      </button>
      {error && <span role="alert">{error}</span>}
    </>
  );
}
