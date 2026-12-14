"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { HeartIcon, Logo } from "@/components/Logo";
import { SessionStatus } from "@/components/SessionStatus";
import { api, ApiError, errorMessage, type Identity } from "@/lib/api";
import { useSession } from "@/lib/session";

export default function StartPage() {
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
        </div>
      </header>
      {session.status === "signedOut" ? (
        <main className="start">
          <section className="start-hero" aria-hidden="true">
            <div className="start-heart"><HeartIcon size={28} /></div>
            <h2>Every life is a story worth keeping.</h2>
            <p>Bring familiar faces, favourite songs and precious moments a little closer.</p>
          </section>
          <section className="stack" style={{ gap: 24 }}>
            {mode === "admin" ? <AdminSignIn onDone={enter} /> : <PairTablet onDone={enter} />}
            <div className="divider">{mode === "admin" ? "Using the tablet?" : "Family administrator?"}</div>
            <button className="btn btn-large btn-block" onClick={() => setMode(mode === "admin" ? "tablet" : "admin")}>
              {mode === "admin" ? "Set up this tablet" : "Sign in as administrator"}
            </button>
          </section>
        </main>
      ) : (
        <SessionStatus />
      )}
      <footer className="start-footer">Made for connection, not medical treatment. Your memories, at your pace.</footer>
    </>
  );
}

function AdminSignIn({ onDone }: { onDone: (identity: Identity) => void }) {
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      onDone(await api<Identity>("/auth/login", "POST", { json: { email: form.get("email"), password: form.get("password") } }));
    } catch (e) {
      setError(e instanceof ApiError && e.status === 401 ? "The email or password is not correct." : errorMessage(e));
      setBusy(false);
    }
  }

  return (
    <form className="stack" onSubmit={submit} style={{ gap: 20 }}>
      <div className="stack" style={{ gap: 10 }}>
        <p className="eyebrow">Welcome to StoryKeeper</p>
        <h1>Good to see you again</h1>
        <p className="muted">Sign in to look after the memories that matter.</p>
      </div>
      <label className="field">
        <span>Email address</span>
        <input className="input" name="email" type="email" autoComplete="username" required placeholder="you@example.com" />
      </label>
      <label className="field">
        <span>Password</span>
        <span className="row" style={{ flexWrap: "nowrap" }}>
          <input className="input" name="password" type={showPassword ? "text" : "password"} autoComplete="current-password" required />
          <button type="button" className="btn-link" onClick={() => setShowPassword(!showPassword)} aria-pressed={showPassword}>
            {showPassword ? "Hide" : "Show"}
          </button>
        </span>
      </label>
      {error && <p className="alert" role="alert">{error}</p>}
      <button className="btn btn-primary btn-large btn-block" disabled={busy}>{busy ? "Signing in…" : "Sign in →"}</button>
    </form>
  );
}

function PairTablet({ onDone }: { onDone: (identity: Identity) => void }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const name = String(form.get("name") ?? "").trim();
    setBusy(true);
    setError("");
    try {
      // Keep the code a string so leading zeroes survive; omit an empty name so the server uses "Tablet".
      onDone(await api<Identity>("/auth/pair", "POST", { json: { code: String(form.get("code")), ...(name && { name }) } }));
    } catch (e) {
      setError(e instanceof ApiError && e.code === "INVALID_LINK_CODE"
        ? "That code is not valid, has already been used or has expired. Each code works once. Ask your family administrator for a new code."
        : errorMessage(e));
      setBusy(false);
    }
  }

  return (
    <form className="stack" onSubmit={submit} style={{ gap: 20 }}>
      <div className="stack" style={{ gap: 10 }}>
        <p className="eyebrow">Set up this tablet</p>
        <h1>Connect to your family</h1>
        <p className="muted">Enter the 8-digit code from the family administrator. You only need to do this once.</p>
      </div>
      <label className="field">
        <span>Pairing code</span>
        <input className="input code-input" name="code" inputMode="numeric" autoComplete="one-time-code"
          pattern="[0-9]{8}" maxLength={8} required title="Eight digits" />
      </label>
      <label className="field">
        <span>Tablet name (optional)</span>
        <input className="input" name="name" maxLength={120} placeholder="Tablet" />
      </label>
      {error && <p className="alert" role="alert">{error}</p>}
      <button className="btn btn-primary btn-large btn-block" disabled={busy}>{busy ? "Connecting…" : "Connect tablet"}</button>
    </form>
  );
}
