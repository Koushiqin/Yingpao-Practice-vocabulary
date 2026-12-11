"use client";

import { Fragment, useMemo, useState, type ChangeEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { validateXlsxDraft } from "../../../../lib/xlsx-draft-validation";
import { xlsxHeaders, type XlsxConfirmDraft, type XlsxPreview, type XlsxPreviewRow } from "../../../../lib/xlsx-preview-contract";
import { RowEditor } from "./row-editor";
import styles from "../import.module.css";

export function XlsxPreviewForm({ endpoint, maxBytes, maxConfirmBytes, children }: {
  endpoint: string; maxBytes: number; maxConfirmBytes: number; children: ReactNode;
}) {
  const router = useRouter();
  const [preview, setPreview] = useState<XlsxPreview>();
  const [error, setError] = useState("");
  const [uploading, setPending] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [confirmError, setConfirmError] = useState("");
  const pending = uploading || confirming;
  const [dirty, setDirty] = useState(false);
  const [editing, setEditing] = useState<XlsxPreviewRow>();
  const units = preview?.units;
  const validation = useMemo(() => units && validateXlsxDraft(units), [units]);
  function updateRow(id: string, replacement?: XlsxPreviewRow) {
    setPreview(current => current && ({ ...current, units: current.units.map(unit => ({
      ...unit, rows: replacement ? unit.rows.map(row => row.id === id ? replacement : row) : unit.rows.filter(row => row.id !== id),
    })) }));
    setDirty(true);
    setEditing(undefined);
  }
  const maxLabel = maxBytes.toLocaleString("zh-CN") + " 字节";

  async function confirm() {
    if (!preview || pending) return;
    setConfirmError("");
    setConfirming(true);
    try {
      const draft: XlsxConfirmDraft = {
        previewId: preview.previewId,
        title: preview.title,
        units: preview.units.map(unit => ({
          id: unit.id,
          rows: unit.rows.map(row => ({
            id: row.id, spelling: row.spelling, phoneticUk: row.phoneticUk, phoneticUs: row.phoneticUs,
            meaningZh: row.meaningZh, meaningEn: row.meaningEn,
            examples: row.examples?.map(({ sentence, translation }) => ({ sentence, translation })) ?? null,
          })),
        })),
      };
      const response = await fetch(endpoint + "/confirm", { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify(draft) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "确认失败，请重试。");
      router.replace("/books/" + encodeURIComponent(result.bookId));
      router.refresh();
    } catch (error) {
      setConfirmError(error instanceof TypeError ? "连接失败，草稿已保留，请重试。" : error instanceof Error ? error.message : "确认失败，请重试。");
      setConfirming(false);
    }
  }

  async function upload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    if (!file) return;
    event.currentTarget.value = "";
    if (dirty && !window.confirm("替换当前预览？未保存的编辑将丢失。")) return;
    setError("");
    if (!/\.xlsx$/i.test(file.name)) {
      setError("请选择 .xlsx 文件。");
      return;
    }
    if (file.size > maxBytes) {
      setError(`Excel 文件大小不能超过 ${maxLabel}。`);
      return;
    }
    setPending(true);
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "x-file-name": encodeURIComponent(file.name) },
        body: file,
      });
      const result = await response.json();
      if (response.ok) { setPreview(result); setDirty(false); setConfirmError(""); }
      else setError(result.error ?? "上传失败，请重试。");
    } catch {
      setError("上传失败，请重试。");
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <section className="book-card">
        <h2><label htmlFor="xlsx-upload">上传 Excel 文档</label></h2>
        <p id="xlsx-upload-help">仅支持 .xlsx，文件大小上限为 {maxLabel}。选择文件后立即解析。</p>
        <input id="xlsx-upload" className={styles.focusInput} type="file" accept=".xlsx" aria-describedby="xlsx-upload-help" disabled={pending} onChange={upload} />
        {uploading && <p role="status">正在解析 Excel…</p>}
        {error && <p className="notice" role="alert">{error}</p>}
      </section>
      {children}
      {preview && validation && (
        <section className={styles.stack} aria-labelledby="xlsx-preview-heading">
          <h2 id="xlsx-preview-heading">解析预览</h2>
          <div className={styles.previewName}>
            <div className={styles.previewSummary}>
              <h3>{preview.title.trim() || "未命名词书"}</h3>
              <p>共 {preview.units.length} 个单元</p>
            </div>
            <label className={styles.previewNameField}>编辑名称
              <input name="title" className={styles.focusInput} value={preview.title} disabled={pending} onChange={event => {
                const title = event.target.value;
                setPreview(current => current && { ...current, title });
                setDirty(true);
              }} />
            </label>
          </div>
          {preview.units.map((unit) => (
            <section className="book-card" key={unit.id} aria-labelledby={unit.id}>
              <h2 id={unit.id}>{unit.name}</h2>
              {validation.unitErrors.has(unit.id) && (
                <p className="notice" role="alert">{validation.unitErrors.get(unit.id)}</p>
              )}
              <div className={styles.table} tabIndex={0} role="region" aria-label={unit.name + " 词条"}>
                <table>
                  <thead>
                    <tr>
                      {xlsxHeaders.map((header) => <th scope="col" key={header}>{header}</th>)}
                      <th scope="col">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {unit.rows.map(row => {
                      const spelling = row.spelling.trim();
                      const errors = row.errors.concat(validation.rowErrors.get(row.id) ?? []);
                      const errorId = errors.length ? `xlsx-row-error-${row.id}` : undefined;
                      return (
                        <Fragment key={row.id}>
                          <tr data-row-id={row.id} aria-describedby={errorId}>
                            <td data-field="spelling">{row.spelling}</td>
                            <td data-field="phoneticUk">{row.phoneticUk}</td>
                            <td data-field="phoneticUs">{row.phoneticUs}</td>
                            <td data-field="meaningZh">{row.meaningZh}</td>
                            <td data-field="meaningEn">{row.meaningEn}</td>
                            <td data-field="rawExamples">{row.rawExamples}</td>
                            <td data-field="rawTranslations">{row.examples?.every(({ translation }) => !translation) ? "" : row.rawTranslations}</td>
                            <td className={styles.rowActions}>
                              <button type="button" aria-describedby={errorId} disabled={pending} onClick={() => setEditing(row)}>编辑</button>
                              <button type="button" aria-label={spelling ? `删除 ${spelling}` : "删除词条"}
                                disabled={pending} onClick={() => updateRow(row.id)}>删除</button>
                            </td>
                          </tr>
                          {errorId && (
                            <tr className={styles.rowError} data-row-error-for={row.id}>
                              <td colSpan={xlsxHeaders.length + 1}>
                                <p id={errorId} role="alert">{errors.join(" ")}</p>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          ))}
          {confirmError && <p role="alert" className="notice">{confirmError}</p>}
          <p id="xlsx-confirm-help">确认草稿大小上限为 {maxConfirmBytes.toLocaleString("zh-CN")} 字节。</p>
          <button type="button" className="button" aria-describedby="xlsx-confirm-help" disabled={pending} onClick={confirm}>
            {confirming ? "正在创建词书…" : "确认创建词书"}
          </button>
        </section>
      )}
      {editing && <RowEditor key={editing.id} row={editing} endpoint={endpoint} save={row => updateRow(row.id, row)} close={() => setEditing(undefined)} />}
    </>
  );
}
