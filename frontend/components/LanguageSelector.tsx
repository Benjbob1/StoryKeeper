"use client";

import { isLocale } from "@/lib/i18n";
import { useLocale } from "@/lib/locale";

export function LanguageSelector() {
  const { locale, setLocale, t } = useLocale();

  return (
    <select className="language-select" aria-label={t("language")} value={locale} onChange={(event) => {
      const value = event.currentTarget.value;
      if (isLocale(value)) setLocale(value);
    }}>
      <option value="en" lang="en">English</option>
      <option value="de" lang="de">Deutsch</option>
    </select>
  );
}
