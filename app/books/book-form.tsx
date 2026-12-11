"use client";

import { useRouter } from "next/navigation";
import { useDetailWrite } from "./book-detail-controls";
import { useState, type FormEvent } from "react";
import styles from "./book-detail.module.css";

type Props = { endpoint: string } & (
  | { action: "create"; onSubmittingChange?: (submitting: boolean) => void }
  | { action: "add-word"; bookId: string }
  | { action: "set-enabled"; bookId: string; enabled: boolean }
);

export function BookForm(props: Props) {
  const router = useRouter();
  const [feedback, setFeedback] = useState<{ error: boolean; text: string }>();
  const action = props.action;
  const [dirty, setDirty] = useState(false);
  const [pending, write] = useDetailWrite(dirty);
  const label = action === "create" ? "创建词书" : action === "add-word" ? "添加词条"
    : props.enabled ? "停用词书" : "启用词书";

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const body = action === "create" ? { action, title: fields.get("title") }
      : action === "add-word" ? {
        action, bookId: props.bookId, spelling: fields.get("spelling"),
        meaningZh: fields.get("meaningZh"), meaningEn: fields.get("meaningEn"),
      }
      : { action, bookId: props.bookId, enabled: !props.enabled };

    setFeedback(undefined);
    if (action === "create") props.onSubmittingChange?.(true);
    write(async () => {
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
          form.reset();
          setDirty(false);
          setFeedback({ error: false, text: result.added ? "词条已添加。" : "这本词书已添加相同词条。" });
        }
        router.refresh();
      } catch (error) {
        if (action === "create") props.onSubmittingChange?.(false);
        setFeedback({ error: true, text: error instanceof Error ? error.message : "操作失败，请重试。" });
      }
    });
  }

  return (
    <form className={action === "set-enabled" ? undefined : "book-card book-form"} onSubmit={submit} aria-label={label}
      onChange={action === "add-word" ? event => setDirty(Array.from(new FormData(event.currentTarget).values()).some(Boolean)) : undefined}>
      {action === "add-word" && <h2 className={styles.manualHeading}>手动添加</h2>}
      <div className="book-form-fields">
        {action === "create" && <label>词书名称<input name="title" required /></label>}
        {action === "add-word" && (
          <>
            <label>单词<input name="spelling" lang="en" required readOnly={pending} /></label>
            <label>中文解释<input name="meaningZh" readOnly={pending} /></label>
            <label>英文解释<input name="meaningEn" lang="en" readOnly={pending} /></label>
          </>
        )}
        <button className="button" type="submit" aria-label={action === "add-word" ? label : undefined} disabled={pending}>
          {action === "add-word" ? "添加" : label}
        </button>
      </div>
      {feedback && <p role={feedback.error ? "alert" : "status"}>{feedback.text}</p>}
    </form>
  );
}
