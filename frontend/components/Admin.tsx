"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { Icon } from "./Logo";
import { useLocale } from "@/lib/locale";

/** Heading block every admin page starts with (prototype: eyebrow, title, intro, Preview as viewer). */
export function PageHead({ title, text, children }: { title: string; text: string; children?: ReactNode }) {
  const { t } = useLocale();
  return (
    <div className="page-head">
      <div>
        <p className="eyebrow">{t("familySpace")}</p>
        <h1>{title}</h1>
        <p className="muted">{text}</p>
      </div>
      <div className="row">
        <Link href="/tablet" className="btn"><Icon name="preview" size={16} />{t("previewViewer")}</Link>
        {children}
      </div>
    </div>
  );
}

/** Two-step destructive button: the first press asks, the second acts. */
export function ConfirmButton({ label, confirmLabel, busy, onConfirm }: { label: string; confirmLabel: string; busy: boolean; onConfirm: () => unknown }) {
  const { t } = useLocale();
  const [asking, setAsking] = useState(false);
  if (!asking) return <button type="button" className="btn btn-danger" onClick={() => setAsking(true)}>{label}</button>;
  return (
    <span className="row">
      <button type="button" className="btn btn-danger" disabled={busy} onClick={() => void onConfirm()}>{confirmLabel}</button>
      <button type="button" className="btn" onClick={() => setAsking(false)}>{t("cancel")}</button>
    </span>
  );
}

export function ErrorAlert({ error }: { error: string }) {
  return error ? <p className="alert" role="alert">{error}</p> : null;
}
