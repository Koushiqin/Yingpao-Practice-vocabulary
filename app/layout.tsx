import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { routes } from "../lib/routes";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "背单词", template: "%s | 背单词" },
  description: "浏览 SAT、雅思和托福样例词书。",
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="zh-CN">
      <body>
        <header className="site-header">
          <nav className="shell nav" aria-label="主导航">
            <Link className="brand" href={routes.home}>背单词</Link>
            <div className="nav-links">
              <Link href={routes.books}>词书</Link>
              <Link href={routes.settings}>学习设置</Link>
            </div>
          </nav>
        </header>
        <main className="shell">{children}</main>
      </body>
    </html>
  );
}
