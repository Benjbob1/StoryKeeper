import { de } from "./messages/de.ts";
import { en, type MessageKey } from "./messages/en.ts";

export const defaultLocale = "en";
export type Locale = "en" | "de";
export type Translate = (key: MessageKey, values?: Record<string, string | number>) => string;

const german: Partial<Record<MessageKey, string>> = de;

export function isLocale(value: unknown): value is Locale {
  return value === "en" || value === "de";
}

export function translate(locale: Locale, key: MessageKey, values?: Record<string, string | number>): string {
  const message = (locale === "de" ? german[key] : undefined) ?? en[key];
  if (!values) return message;
  return message.replace(/\{(\w+)\}/g, (token, name: string) => String(values[name] ?? token));
}
