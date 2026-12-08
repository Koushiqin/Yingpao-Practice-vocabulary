"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition, type FormEvent } from "react";

type Props = { endpoint: string } & (
  | { action: "create" }
  | { action: "add-word"; bookId: string }
  | { action: "set-enabled"; bookId: string; enabled: boolean }
);

export function BookForm(props: Props) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<{ error: boolean; text: string }>();
  const action = props.action;
  const label = action === "create" ? "创建词书" : action === "add-word" ? "添加词条"
    : props.enabled ? "停用词书" : "启用词书";

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const body = action === "create" ? { action, title: fields.get("title") }
      : action === "add-word" ? { action, bookId: props.bookId, spelling: fields.get("spelling"), meaning: fields.get("meaning") }
      : { action, bookId: props.bookId, enabled: !props.enabled };

    setFeedback(undefined);
    startTransition(async () => {
      try {
        const response = await fetch(props.endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error ?? "操作失败，请重试。");
        if (action === "create") {
          router.push(`/books/${encodeURIComponent(result.id)}`);
          return;
        }
        if (action === "add-word") {
          if (result.added) form.reset();
          setFeedback({ error: false, text: result.added ? "词条已添加。" : "这本词书已有相同单词和释义。" });
        }
        router.refresh();
      } catch (error) {
        setFeedback({ error: true, text: error instanceof Error ? error.message : "操作失败，请重试。" });
      }
    });
  }

  return (
    <form className="book-card book-form" onSubmit={submit} aria-label={label}>
      <div className="book-form-fields">
        {action === "create" && <label>词书名称<input name="title" required /></label>}
        {action === "add-word" && (
          <>
            <label>单词<input name="spelling" lang="en" required /></label>
            <label>释义<input name="meaning" required /></label>
          </>
        )}
        {action === "set-enabled" && <p role="status">{props.enabled ? "已启用" : "未启用"}</p>}
        <button className="button" type="submit" disabled={pending}>{label}</button>
      </div>
      {feedback && <p role={feedback.error ? "alert" : "status"}>{feedback.text}</p>}
    </form>
  );
}
