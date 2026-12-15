import { defaultLocale, type Locale } from "./i18n.ts";

const dateLocales: Record<Locale, string> = { en: "en-GB", de: "de-DE" };

/** "1972-06-14" → "June 1972". Parsed as UTC so the date-only value never shifts with the time zone. */
export function memoryMonth(date: string | null, locale: Locale = defaultLocale): string | null {
  const match = date?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const utc = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return utc.toLocaleDateString(dateLocales[locale], { month: "long", year: "numeric", timeZone: "UTC" });
}

export function dateTime(iso: string, locale: Locale): string {
  return new Date(iso).toLocaleString(dateLocales[locale], { dateStyle: "medium", timeStyle: "short" });
}

/** Media URL that changes when the record does, so a replaced portrait or cover is not served from the browser's image cache. */
export const fresh = (url: string, updatedAt: string) => `${url}?v=${encodeURIComponent(updatedAt)}`;
