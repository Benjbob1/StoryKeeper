"use client";

import { useCallback, useEffect, useState } from "react";
import { api, errorMessage } from "./api.ts";

/** GET `path` on mount, whenever it changes and on reload(); null skips the request. A 401 is handled by session recovery in api(). */
export function useApi<T>(path: string | null) {
  const [version, setVersion] = useState(0);
  const [result, setResult] = useState<{ path: string; version: number; data: T | null; error: string }>({ path: "", version: -1, data: null, error: "" });

  useEffect(() => {
    if (path === null) return;
    let live = true;
    api<T>(path).then(
      (data) => live && setResult({ path, version, data, error: "" }),
      (error) => live && setResult({ path, version, data: null, error: errorMessage(error) }),
    );
    return () => { live = false; };
  }, [path, version]);

  const reload = useCallback(() => setVersion((v) => v + 1), []);
  // A reload keeps showing the previous data for the same path instead of flashing "Loading…".
  const same = path !== null && result.path === path;
  const loading = path !== null && !(same && result.version === version);
  return { data: same ? result.data : null, error: same && !loading ? result.error : "", loading: loading && !(same && result.data), reload };
}

/** Runs one admin action at a time and keeps its plain-language error. Resolves true on success. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = useCallback(async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await action();
      return true;
    } catch (e) {
      setError(errorMessage(e));
      return false;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, setError, run };
}
