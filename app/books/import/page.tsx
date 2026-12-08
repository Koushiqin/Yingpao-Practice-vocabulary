import type { Metadata } from "next";
import Link from "next/link";
import { listDemoBooks } from "../../../lib/books";
import { csvHeader } from "../../../lib/import-contract";
import { ImportForm } from "./import-form";
import styles from "./import.module.css";

export const metadata: Metadata = { title: "批量导入词条" };
export const dynamic = "force-dynamic";

const csvTemplate = `\ufeff${csvHeader}\r\npredict,"预测，预判"\r\n`;
const txtTemplate = "\ufeffpredict\t预测，预判\r\n";

export default async function BulkImportPage() {
  const books = (await listDemoBooks()).filter(({ kind }) => kind === "CUSTOM").map(({ id, title }) => ({ id, title }));
  return (
    <>
      <header className="page-heading">
        <Link href="/books">返回词书</Link>
        <h1>批量导入词条</h1>
        <p>上传 UTF-8 CSV 或 TXT 文件，最多 1 MiB、1,000 条数据。TXT 的单词与释义用一个制表符分隔。</p>
        <div className={styles.templates}>
          <a download="vocabulary.csv" href={"data:text/csv;charset=utf-8," + encodeURIComponent(csvTemplate)}>下载 CSV 模板</a>
          <a download="vocabulary.txt" href={"data:text/plain;charset=utf-8," + encodeURIComponent(txtTemplate)}>下载 TXT 模板</a>
        </div>
      </header>
      <ImportForm endpoint={(process.env.VOCAB_BASE_PATH ?? "") + "/api/import"} books={books} />
    </>
  );
}
