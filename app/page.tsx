import Link from "next/link";
import { routes } from "../lib/routes";

export default function HomePage() {
  return (
    <section className="intro" aria-labelledby="page-title">
      <h1 id="page-title">备考词书</h1>
      <p>从 SAT、雅思或托福词书开始，浏览英语词汇和中文释义。</p>
      <Link className="button" href={routes.books}>查看词书</Link>
    </section>
  );
}
