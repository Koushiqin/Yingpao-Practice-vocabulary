"use client";

import type { StudyKind } from "@prisma/client";
import { useId, useState, type FormEvent } from "react";
import { studyCapacityRange, type StudyCapacities } from "../../lib/learning-contract";
import { postStudy } from "../../lib/study-client";

export function CapacityForm({ endpoint, kind, initialCapacity }: {
  endpoint: string; kind: StudyKind; initialCapacity: number;
}) {
  const id = useId();
  const [value, setValue] = useState(String(initialCapacity));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const learn = kind === "LEARN";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError("");
    setSaved(false);
    try {
      const settings = await postStudy<StudyCapacities>(endpoint, { action: "capacity", kind, capacity: Number(value) });
      setValue(String(learn ? settings.learnCapacity : settings.reviewCapacity));
      setSaved(true);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "保存失败，请重试。");
    } finally {
      setPending(false);
    }
  }

  return (
    <form className="study-step" onSubmit={submit} noValidate>
      <label htmlFor={id}>{learn ? "新词组容量" : "复习组容量"}</label>
      <div className="study-actions">
        <input
          className="capacity-input" id={id} type="number" step={1}
          min={studyCapacityRange.min} max={studyCapacityRange.max}
          value={value} disabled={pending} aria-invalid={Boolean(error)}
          aria-describedby={error ? `capacity-help ${id}-error` : "capacity-help"}
          onChange={(event) => { setValue(event.target.value); setSaved(false); setError(""); }}
        />
        <button className="button" type="submit" disabled={pending}>保存{learn ? "新词容量" : "复习容量"}</button>
      </div>
      {error && <p id={`${id}-error`} role="alert">{error}</p>}
      {saved && <p role="status">已保存，下一组生效。</p>}
    </form>
  );
}
