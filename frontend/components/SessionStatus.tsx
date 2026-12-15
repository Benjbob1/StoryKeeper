"use client";

import { useLocale } from "@/lib/locale";
import { useSession } from "@/lib/session";

/** Shown instead of private content while the session is unknown or unreachable. */
export function SessionStatus() {
  const { t } = useLocale();
  const { session, refresh } = useSession();
  if (session.status === "error") {
    return (
      <div className="center" role="alert">
        <h2>{t("sessionUnavailable")}</h2>
        <p className="muted">{t("checkConnection")}</p>
        <button className="btn btn-primary btn-large" onClick={() => void refresh()}>{t("tryAgain")}</button>
      </div>
    );
  }
  return <div className="center muted" aria-live="polite">{t("loading")}</div>;
}
