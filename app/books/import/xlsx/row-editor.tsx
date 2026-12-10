"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { pairXlsxExamples } from "../../../../lib/xlsx-examples";
import type { XlsxPreviewRow } from "../../../../lib/xlsx-preview-contract";
import styles from "../import.module.css";

const fields = { phoneticUk: "英式音标", phoneticUs: "美式音标", meaningZh: "中文解释", meaningEn: "英文解释" } as const;
const fieldNames = Object.keys(fields) as (keyof typeof fields)[];

export function RowEditor({ row, endpoint, save, close }: {
  row: XlsxPreviewRow; endpoint: string; save: (row: XlsxPreviewRow) => void; close: () => void;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  const spellingField = useRef<HTMLInputElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const matching = useRef<AbortController | null>(null);
  const [draft, setDraft] = useState(row);
  const [spellingInput, setSpellingInput] = useState(row.spelling);
  const [pending, setPending] = useState(false);
  const [retrySpelling, setRetrySpelling] = useState<string | null>(null);
  const [showMeaningReminder, setShowMeaningReminder] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    modal.current?.showModal();
    return () => matching.current?.abort();
  }, []);
  const spelling = spellingInput.trim();
  const length = [...spelling].length;
  const spellingChanged = spelling.toLowerCase() !== draft.spelling.trim().toLowerCase();
  const missingMeaning = !draft.meaningZh.trim() && !draft.meaningEn.trim();

  async function requestSpellingMatch(spelling: string): Promise<void> {
    if (matching.current) return;
    const controller = new AbortController();
    matching.current = controller;
    setPending(true);
    setError("");
    try {
      const response = await fetch(endpoint + "/match?" + new URLSearchParams({ spelling }), { signal: controller.signal });
      if (!response.ok) throw new Error();
      const match = await response.json();
      controller.signal.throwIfAborted();
      if (!match || !fieldNames.every(field => typeof match[field] === "string")) throw new Error();
      const { phoneticUk, phoneticUs, meaningZh, meaningEn } = match;
      setDraft(current => ({
        ...current, spelling, phoneticUk, phoneticUs, meaningZh, meaningEn,
        examples: [], rawExamples: "", rawTranslations: "", errors: [],
      }));
      setSpellingInput(spelling);
      setRetrySpelling(null);
      setShowMeaningReminder(!meaningZh.trim() && !meaningEn.trim());
    } catch {
      if (controller.signal.aborted) return;
      setSpellingInput(draft.spelling);
      setRetrySpelling(spelling);
      setError(`「${spelling}」重新匹配失败，当前编辑已保留。`);
    } finally {
      matching.current = null;
      if (!controller.signal.aborted) setPending(false);
    }
  }

  function dismiss() {
    matching.current?.abort();
    close();
  }

  function confirmSpellingChange() {
    if (matching.current || !spellingChanged || !length || length > 50) return;
    if (!window.confirm("重新匹配新拼写？这会替换音标和解释，并清空例句和译文。")) {
      setSpellingInput(draft.spelling);
      return;
    }
    void requestSpellingMatch(spelling);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (matching.current || retrySpelling) return;
    setError("");
    if (!length || length > 50) { setError("单词须填写 1 至 50 个字符。"); return; }
    if (spellingChanged) {
      // A submit from the spelling field may also initiate matching.
      if (document.activeElement === spellingField.current) spellingField.current?.blur();
      else confirmSpellingChange();
      return;
    }
    if (missingMeaning) {
      setError("请填写中文解释或英文解释。");
      return;
    }
    const examples = draft.examples === null
      ? pairXlsxExamples(draft.rawExamples, draft.rawTranslations)
      : draft.examples.map(pair => ({
        sentence: pair.sentence.trim(), translation: pair.translation.trim() === "-" ? "" : pair.translation.trim(),
      }));
    if (examples === null) {
      setError("请修正例句与译文的组数，缺少译文可用 - 占位。");
      return;
    }
    if (examples.some(pair => !pair.sentence)) { setError("请填写例句原文或删除空例句。"); return; }
    save({ ...draft, spelling, examples, errors: [], rawExamples: examples.map(pair => pair.sentence).join("\n\n"),
      rawTranslations: examples.some(pair => pair.translation) ? examples.map(pair => pair.translation || "-").join("\n\n") : "" });
  }

  return <dialog ref={modal} className={styles.editor} aria-labelledby="row-title" onCancel={event => {
    event.preventDefault();
    dismiss();
  }}>
    <form onSubmit={submit}><fieldset disabled={pending} className={styles.fields}>
      <h2 id="row-title">编辑第 {row.line} 行</h2>
      <label>单词<input ref={spellingField} value={spellingInput} onChange={event => {
        setSpellingInput(event.target.value);
        setRetrySpelling(null);
        setError("");
      }} onBlur={event => {
        if (event.relatedTarget !== cancelButton.current) confirmSpellingChange();
      }} /></label>
      <small>{length} / 50 字符</small>
      {fieldNames.map(field => <label key={field}>{fields[field]}<textarea name={field} value={draft[field]} onChange={event => setDraft({ ...draft, [field]: event.target.value })} /></label>)}
      {draft.examples === null ? <>
        <p>例句配对有误。用空白行分组，缺少译文的位置填 -。</p>
        <label>原始例句<textarea value={draft.rawExamples} onChange={event => setDraft({ ...draft, rawExamples: event.target.value })} /></label>
        <label>原始译文<textarea value={draft.rawTranslations} onChange={event => setDraft({ ...draft, rawTranslations: event.target.value })} /></label>
      </> : <>
        {draft.examples.map((pair, i) => <fieldset key={i}><legend>例句 {i + 1}</legend>
          {(["sentence", "translation"] as const).map(field => <label key={field}>{field === "sentence" ? "例句原文" : "例句译文"}
            <textarea value={pair[field]} onChange={event => setDraft({ ...draft, examples: draft.examples!.map((p, j) => j === i ? { ...p, [field]: event.target.value } : p) })} /></label>)}
          <button type="button" onClick={() => setDraft({ ...draft, examples: draft.examples!.filter((_, j) => j !== i) })}>删除例句</button>
        </fieldset>)}
        <button type="button" onClick={() => setDraft({ ...draft, examples: [...draft.examples!, { sentence: "", translation: "" }] })}>添加例句</button>
      </>}
      {error && <p role="alert">{error}</p>}
      {!error && showMeaningReminder && missingMeaning &&
        <p role="status">请补填中文解释或英文解释。</p>}
    </fieldset>
      <div className="study-actions">
        {retrySpelling && <button type="button" disabled={pending} onClick={() => void requestSpellingMatch(retrySpelling)}>重试匹配</button>}
        <button ref={cancelButton} type="button" onClick={dismiss}>取消</button>
        <button className="button" type="submit" disabled={pending || retrySpelling !== null} onMouseDown={event => {
          // Let this click enter submit before blur so one gesture cannot also save the row.
          if (spellingChanged && document.activeElement === spellingField.current) event.preventDefault();
        }}>{pending ? "正在匹配…" : "保存修改"}</button>
      </div>
    </form>
  </dialog>;
}
