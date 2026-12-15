import type { Metadata } from "next";
import Link from "next/link";
import { requirePageStudent } from "../../../../lib/student-identity";
import { maxWordsPerUnit, xlsxHeaders } from "../../../../lib/xlsx-preview-contract";
import { xlsxConfirmLimit, xlsxPreviewLimits } from "../../../../lib/xlsx-preview-limits";
import styles from "../import.module.css";
import { XlsxPreviewForm } from "./xlsx-preview-form";

export const metadata: Metadata = { title: "上传 Excel 文档" };
export const dynamic = "force-dynamic";

export default async function XlsxUploadPage() {
  await requirePageStudent();
  const basePath = process.env.VOCAB_BASE_PATH ?? "";
  return (
    <>
      <header className="page-heading">
        <Link href="/books">返回词书</Link>
        <h1>上传 Excel 文档</h1>
      </header>
      <div className={styles.stack}>
        <section className="book-card">
          <h2>下载模板</h2>
          <a href={basePath + "/templates/wordbook.xlsx"} download="新增词表模板.xlsx">下载 Excel 文档</a>
        </section>
        <XlsxPreviewForm endpoint={basePath + "/api/import/xlsx"} maxBytes={xlsxPreviewLimits().requestBytes}
          maxConfirmBytes={xlsxConfirmLimit()}>
          <section className="book-card">
            <h2>格式说明</h2>
            <ol>
              <li>请核对词库自动补齐的音标和解释，尤其是多义词的释义。</li>
              <li>每张工作表是一个单元，每个单元最多 {maxWordsPerUnit} 个单词。</li>
              <li>一行填写一个单词。按模板填写{xlsxHeaders.join("、")}。</li>
              <li>多条例句或译文在同一个单元格内用空白行分隔，译文按例句顺序填写。</li>
              <li>所有例句都没有译文时可留空。只有部分例句缺译文时，在对应位置单独填一组 <code>-</code>。</li>
            </ol>
          </section>
        </XlsxPreviewForm>
      </div>
    </>
  );
}
