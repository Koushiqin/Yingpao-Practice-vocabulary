"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { BookForm } from "./book-form";
import styles from "./book-list.module.css";

export function CreateBookDialog({ endpoint }: { endpoint: string }) {
  const [manual, setManual] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const titleId = useId();

  useEffect(() => {
    if (manual) dialog.current?.querySelector<HTMLInputElement>('input[name="title"]')?.focus();
  }, [manual]);

  function close() {
    setManual(false);
    trigger.current?.focus();
  }

  return (
    <>
      <button ref={trigger} className="button" type="button" aria-haspopup="dialog"
        onClick={() => dialog.current?.showModal()}>
        创建词书
      </button>
      <dialog ref={dialog} aria-labelledby={titleId} className={`book-card ${styles.dialog}`} onClose={close}
        onCancel={event => { if (submitting) event.preventDefault(); }}>
        <h2 id={titleId}>{manual ? "手动添加" : "创建词书"}</h2>
        {manual ? <BookForm action="create" endpoint={endpoint} onSubmittingChange={setSubmitting} /> : (
          <div className={styles.actions}>
            <button className="button" type="button" onClick={() => setManual(true)}>手动添加</button>
            <Link className="button" href="/books/import/xlsx" onNavigate={() => dialog.current?.close()}>
              上传 Excel 文档
            </Link>
          </div>
        )}
        <button className="button" type="button" disabled={submitting} onClick={() => dialog.current?.close()}>取消</button>
      </dialog>
    </>
  );
}
