"use client";

import Link from "next/link";
import { LanguageSelector } from "@/components/LanguageSelector";
import { Logo } from "@/components/Logo";
import { useLocale } from "@/lib/locale";

export default function NotFound() {
  const { t } = useLocale();
  return (
    <>
      <header className="header">
        <div className="header-inner">
          <Logo />
          <LanguageSelector />
        </div>
      </header>
      <main className="center stack">
        <h1>{t("notFoundTitle")}</h1>
        <Link href="/" className="btn btn-primary">{t("home")}</Link>
      </main>
    </>
  );
}
