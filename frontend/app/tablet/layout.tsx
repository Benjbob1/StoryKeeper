"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRef } from "react";
import { LanguageSelector } from "@/components/LanguageSelector";
import { HomeIcon, Logo } from "@/components/Logo";
import { SessionStatus } from "@/components/SessionStatus";
import { useRequiredIdentity, useSession } from "@/lib/session";
import { useLocale } from "@/lib/locale";

export default function TabletLayout({ children }: LayoutProps<"/tablet">) {
  const { t } = useLocale();
  // Admins see the same pages as a preview.
  const identity = useRequiredIdentity(["DEVICE", "ADMIN"]);
  const { signOut } = useSession();
  const pathname = usePathname();
  const dialog = useRef<HTMLDialogElement>(null);
  if (!identity) return <SessionStatus />;

  const atHome = pathname === "/tablet" || pathname === "/tablet/";
  return (
    <>
      <header className="header">
        <div className="header-inner">
          <Logo href="/tablet" />
          <div className="row">
            {identity.role === "ADMIN" && <span className="badge">{t("preview")}</span>}
            {!atHome && (
              <Link href="/tablet" className="btn btn-primary btn-large"><HomeIcon />{t("home")}</Link>
            )}
          </div>
        </div>
      </header>
      <main className="tablet-main">{children}</main>
      <footer className="tablet-footer">
        <LanguageSelector />
        {identity.role === "ADMIN" ? (
          <Link href="/admin" className="btn">{t("backToAdmin")}</Link>
        ) : (
          <button className="btn-link" onClick={() => dialog.current?.showModal()}>{t("signOut")}</button>
        )}
      </footer>
      <dialog ref={dialog} aria-labelledby="signout-title">
        <div className="stack" style={{ gap: 20 }}>
          <h2 id="signout-title">{t("signOutQuestion")}</h2>
          <p>{t("stayAndEnjoy")}</p>
          <p className="muted">{t("signOutExplanation")}</p>
          <div className="row">
            <button className="btn btn-primary btn-large" autoFocus onClick={() => dialog.current?.close()}>{t("stayHere")}</button>
            <button className="btn" onClick={() => { dialog.current?.close(); void signOut(); }}>{t("confirmSignOut")}</button>
          </div>
        </div>
      </dialog>
    </>
  );
}
