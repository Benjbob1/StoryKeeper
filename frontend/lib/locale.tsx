"use client";

import { createContext, useContext, useEffect, useSyncExternalStore, type ReactNode } from "react";
import { defaultLocale, isLocale, translate, type Locale, type Translate } from "./i18n.ts";

const storageKey = "storykeeper:language";
const localeEvent = "storykeeper:language-change";
let sessionLocale: Locale | undefined;

function getLocale(): Locale {
  if (sessionLocale) return sessionLocale;
  try {
    const stored = window.localStorage.getItem(storageKey);
    if (isLocale(stored)) return stored;
  } catch {
    // The browser can block localStorage. The selector still works for this visit.
  }
  return defaultLocale;
}

function subscribe(onChange: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === storageKey || event.key === null) onChange();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(localeEvent, onChange);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(localeEvent, onChange);
  };
}

function setLocale(locale: Locale) {
  try {
    window.localStorage.setItem(storageKey, locale);
    sessionLocale = undefined;
  } catch {
    sessionLocale = locale;
  }
  window.dispatchEvent(new Event(localeEvent));
}

const LocaleContext = createContext<{ locale: Locale; t: Translate; setLocale: typeof setLocale } | null>(null);

export function LocaleProvider({ children }: { children: ReactNode }) {
  const locale = useSyncExternalStore<Locale>(subscribe, getLocale, () => defaultLocale);
  const t: Translate = (key, values) => translate(locale, key, values);

  useEffect(() => {
    document.documentElement.lang = locale;
    document.querySelector('meta[name="description"]')?.setAttribute("content", translate(locale, "descriptionMeta"));

    // Keep native form validation and focus behavior, with messages in the app's language.
    function validate(event: Event) {
      const input = event.target;
      if (!(input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement)) return;
      const validity = input.validity;
      input.setCustomValidity(
        input instanceof HTMLInputElement && input.name === "code" ? translate(locale, "invalidCodeFormat")
          : validity.valueMissing ? translate(locale, input instanceof HTMLInputElement && input.type === "file" ? "requiredFile" : "requiredField")
          : input instanceof HTMLInputElement && input.type === "email" ? translate(locale, "invalidEmail")
          : input instanceof HTMLInputElement && input.type === "number" ? translate(locale, "invalidNumber", { min: input.min, max: input.max })
          : translate(locale, "invalidInput"),
      );
      input.dataset.localizedInvalid = "";
    }

    function clearValidation(input: EventTarget | null) {
      if ((input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement) && input.hasAttribute("data-localized-invalid")) {
        input.setCustomValidity("");
        delete input.dataset.localizedInvalid;
      }
    }

    const onInput = (event: Event) => clearValidation(event.target);
    document.addEventListener("invalid", validate, true);
    document.addEventListener("input", onInput, true);
    return () => {
      document.removeEventListener("invalid", validate, true);
      document.removeEventListener("input", onInput, true);
      document.querySelectorAll("[data-localized-invalid]").forEach(clearValidation);
    };
  }, [locale]);

  return <LocaleContext.Provider value={{ locale, t, setLocale }}>{children}</LocaleContext.Provider>;
}

export function useLocale() {
  const value = useContext(LocaleContext);
  if (!value) throw new Error("useLocale outside LocaleProvider");
  return value;
}
