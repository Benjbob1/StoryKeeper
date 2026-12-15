"use client";

import { useCallback, useEffect, useState } from "react";
import { api, errorMessage } from "./api.ts";
import { useLocale } from "./locale";

/** GET `path` on mount, whenever it changes and on reload(); null skips the request. A 401 is handled by session recovery in api(). */
export function useApi<T>(path: string | null) {
  const { locale } = useLocale();
  const [version, setVersion] = useState(0);
  const [result, setResult] = useState<{ path: string; version: number; data: T | null; failure?: { cause: unknown } }>({ path: "", version: -1, data: null });

  useEffect(() => {
    if (path === null) return;
    let live = true;
    api<T>(path).then(
      (data) => live && setResult({ path, version, data }),
      (cause) => live && setResult({ path, version, data: null, failure: { cause } }),
    );
    return () => { live = false; };
  }, [path, version]);

  const reload = useCallback(() => setVersion((v) => v + 1), []);
  // A reload keeps showing the previous data for the same path instead of flashing "Loading…".
  const same = path !== null && result.path === path;
  const loading = path !== null && !(same && result.version === version);
  const error = same && !loading && result.failure ? errorMessage(result.failure.cause, locale) : "";
  return { data: same ? result.data : null, error, loading: loading && !(same && result.data), reload };
}

/** Runs one admin action at a time and keeps its plain-language error. Resolves true on success. */
export function useAction() {
  const { locale } = useLocale();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ cause: unknown } | null>(null);
  const run = useCallback(async (action: () => Promise<unknown>) => {
    setBusy(true);
    setFailure(null);
    try {
      await action();
      return true;
    } catch (cause) {
      setFailure({ cause });
      return false;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error: failure ? errorMessage(failure.cause, locale) : "", run };
}
