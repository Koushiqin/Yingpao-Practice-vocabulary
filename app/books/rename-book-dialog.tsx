"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useDetailWrite } from "./book-detail-controls";
import detailStyles from "./book-detail.module.css";
import dialogStyles from "./book-list.module.css";

export function RenameBookDialog({ endpoint, bookId, title }: { endpoint: string; bookId: string; title: string }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const confirmedName = useRef<{ bookId: string; title: string } | null>(null);
  const titleId = useId();
  const [open, setOpen] = useState(false);
  const [openingTitle, setOpeningTitle] = useState("");
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [pending, write] = useDetailWrite(open && draft !== openingTitle, { waitForTransition: false });

  useEffect(() => {
    const confirmed = confirmedName.current;
    if (confirmed?.bookId === bookId && confirmed.title === title) {
      confirmedName.current = null;
    }
  }, [bookId, title]);

  function show() {
    const confirmed = confirmedName.current;
    const savedTitle = confirmed?.bookId === bookId ? confirmed.title : title;
    setOpeningTitle(savedTitle);
    setDraft(savedTitle);
    setError("");
    setOpen(true);
    dialog.current?.showModal();
    input.current?.focus();
  }

  function close() {
    dialog.current?.close();
    setOpen(false);
    setOpeningTitle("");
    setDraft("");
    setError("");
    trigger.current?.focus();
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const newTitle = draft.trim();
    if (!newTitle) {
      setError("请输入词书名称。");
      input.current?.focus();
      return;
    }
    setError("");
    write(async () => {
      try {
        const response = await fetch(endpoint, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: "rename", bookId, title: newTitle }),
        });
        if (!response.ok) {
          const result = await response.json().catch(() => null);
          setError(result?.error ?? "改名失败，请重试。");
          return;
        }
        const saved: { id: string; title: string } = await response.json();
        confirmedName.current = { bookId: saved.id, title: saved.title };
        close();
        router.refresh();
      } catch {
        setError("改名失败，请重试。");
      }
    });
  }

  return <>
    <button ref={trigger} type="button" className="button" aria-haspopup="dialog" onClick={show}>修改名称</button>
    <dialog ref={dialog} aria-labelledby={titleId} className={`book-card ${dialogStyles.dialog}`}
      onCancel={event => {
        event.preventDefault();
        if (!pending) close();
      }}>
      <div className={detailStyles.renameHeading}>
        <h2 id={titleId}>修改名称</h2>
        <button type="button" aria-label="关闭" disabled={pending} onClick={close}>×</button>
      </div>
      <form className="book-form" onSubmit={submit}>
        <input ref={input} name="title" aria-label="词书名称" placeholder="请输入词书名称"
          className={detailStyles.renameInput} value={draft} required readOnly={pending}
          onChange={event => setDraft(event.target.value)} />
        {error && <p role="alert">{error}</p>}
        <div className={detailStyles.renameActions}>
          <button type="submit" className={`button ${detailStyles.renameButton}`} disabled={pending}>确认</button>
          <button type="button" className={`button ${detailStyles.renameButton}`} disabled={pending} onClick={close}>取消</button>
        </div>
      </form>
    </dialog>
  </>;
}
