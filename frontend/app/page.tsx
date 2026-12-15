"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { LanguageSelector } from "@/components/LanguageSelector";
import { HeartIcon, Logo } from "@/components/Logo";
import { SessionStatus } from "@/components/SessionStatus";
import { api, ApiError, errorMessage, type Identity } from "@/lib/api";
import { useSession } from "@/lib/session";
import { useLocale } from "@/lib/locale";

export default function StartPage() {
  const { t } = useLocale();
  const { session, signedIn } = useSession();
  const router = useRouter();
  const [mode, setMode] = useState<"admin" | "tablet">("admin");

  useEffect(() => {
    if (session.status === "signedIn") router.replace(session.identity.role === "ADMIN" ? "/admin" : "/tablet");
  }, [session, router]);

  const enter = (identity: Identity) => {
    signedIn(identity);
    router.replace(identity.role === "ADMIN" ? "/admin" : "/tablet");
  };

  return (
    <>
      <header className="header">
        <div className="header-inner">
          <Logo />
          <LanguageSelector />
        </div>
      </header>
      {session.status === "signedOut" ? (
        <main className="start">
          <section className="start-hero" aria-hidden="true">
            <div className="start-heart"><HeartIcon size={28} /></div>
            <h2>{t("startHero")}</h2>
            <p>{t("startIntro")}</p>
          </section>
          <section className="stack" style={{ gap: 24 }}>
            {mode === "admin" ? <AdminSignIn onDone={enter} /> : <PairTablet onDone={enter} />}
            <div className="divider">{mode === "admin" ? t("usingTablet") : t("familyAdminQuestion")}</div>
            <button className="btn btn-large btn-block" onClick={() => setMode(mode === "admin" ? "tablet" : "admin")}>
              {mode === "admin" ? t("setUpTablet") : t("signInAsAdmin")}
            </button>
          </section>
        </main>
      ) : (
        <SessionStatus />
      )}
      <footer className="start-footer">{t("startFooter")}</footer>
    </>
  );
}

function AdminSignIn({ onDone }: { onDone: (identity: Identity) => void }) {
  const { t, locale } = useLocale();
  const [showPassword, setShowPassword] = useState(false);
  const [failure, setFailure] = useState<{ cause: unknown } | null>(null);
  const [busy, setBusy] = useState(false);
  const error = failure && (failure.cause instanceof ApiError && failure.cause.status === 401
    ? t("wrongCredentials") : errorMessage(failure.cause, locale));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setFailure(null);
    try {
      onDone(await api<Identity>("/auth/login", "POST", { json: { email: form.get("email"), password: form.get("password") } }));
    } catch (cause) {
      setFailure({ cause });
      setBusy(false);
    }
  }

  return (
    <form className="stack" onSubmit={submit} style={{ gap: 20 }}>
      <div className="stack" style={{ gap: 10 }}>
        <p className="eyebrow">{t("welcomeStoryKeeper")}</p>
        <h1>{t("goodToSeeYou")}</h1>
        <p className="muted">{t("signInIntro")}</p>
      </div>
      <label className="field">
        <span>{t("email")}</span>
        <input className="input" name="email" type="email" autoComplete="username" required placeholder={t("emailExample")} />
      </label>
      <label className="field">
        <span>{t("password")}</span>
        <span className="row" style={{ flexWrap: "nowrap" }}>
          <input className="input" name="password" type={showPassword ? "text" : "password"} autoComplete="current-password" required />
          <button type="button" className="btn-link" onClick={() => setShowPassword(!showPassword)} aria-pressed={showPassword}>
            {showPassword ? t("hide") : t("show")}
          </button>
        </span>
      </label>
      {error && <p className="alert" role="alert">{error}</p>}
      <button className="btn btn-primary btn-large btn-block" disabled={busy}>{busy ? t("signingIn") : t("signIn")}</button>
    </form>
  );
}

function PairTablet({ onDone }: { onDone: (identity: Identity) => void }) {
  const { t, locale } = useLocale();
  const [failure, setFailure] = useState<{ cause: unknown } | null>(null);
  const [busy, setBusy] = useState(false);
  const error = failure && errorMessage(failure.cause, locale);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const name = String(form.get("name") ?? "").trim();
    setBusy(true);
    setFailure(null);
    try {
      // Keep the code a string so leading zeroes survive; omit an empty name so the server uses "Tablet".
      onDone(await api<Identity>("/auth/pair", "POST", { json: { code: String(form.get("code")), ...(name && { name }) } }));
    } catch (cause) {
      setFailure({ cause });
      setBusy(false);
    }
  }

  return (
    <form className="stack" onSubmit={submit} style={{ gap: 20 }}>
      <div className="stack" style={{ gap: 10 }}>
        <p className="eyebrow">{t("setUpTablet")}</p>
        <h1>{t("connectFamily")}</h1>
        <p className="muted">{t("pairingIntro")}</p>
      </div>
      <label className="field">
        <span>{t("pairingCode")}</span>
        <input className="input code-input" name="code" inputMode="numeric" autoComplete="one-time-code"
          pattern="[0-9]{8}" maxLength={8} required title={t("eightDigits")} />
      </label>
      <label className="field">
        <span>{t("tabletNameOptional")}</span>
        <input className="input" name="name" maxLength={120} placeholder={t("tablet")} />
      </label>
      {error && <p className="alert" role="alert">{error}</p>}
      <button className="btn btn-primary btn-large btn-block" disabled={busy}>{busy ? t("connecting") : t("pairTablet")}</button>
    </form>
  );
}
