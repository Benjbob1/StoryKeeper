"use client";

import { useLocale } from "@/lib/locale";

export function Pager({ page, pages, onChange }: { page: number; pages: number; onChange: (page: number) => void }) {
  const { t } = useLocale();
  if (pages <= 1) return null;
  return (
    <nav className="pager" aria-label={t("pages")}>
      <button className="btn btn-large" onClick={() => onChange(page - 1)} disabled={page === 0}>{t("previousPage")}</button>
      <span aria-live="polite">{t("pageProgress", { page: page + 1, total: pages })}</span>
      <button className="btn btn-large" onClick={() => onChange(page + 1)} disabled={page === pages - 1}>{t("nextPage")}</button>
    </nav>
  );
}

/** Loading, error and empty states shared by the tablet lists. Returns null when there is content to show. */
export function ListState({ loading, error, empty, emptyText }: { loading: boolean; error: string; empty: boolean; emptyText: string }) {
  const { t } = useLocale();
  if (loading) return <p className="state muted" aria-live="polite">{t("loading")}</p>;
  if (error) return <p className="state alert" role="alert">{error}</p>;
  if (empty) return <p className="state note">{emptyText}</p>;
  return null;
}
