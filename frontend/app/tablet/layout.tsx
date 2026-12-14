"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRef } from "react";
import { HomeIcon, Logo } from "@/components/Logo";
import { SessionStatus } from "@/components/SessionStatus";
import { useRequiredIdentity, useSession } from "@/lib/session";

export default function TabletLayout({ children }: LayoutProps<"/tablet">) {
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
            {identity.role === "ADMIN" && <span className="badge">Preview</span>}
            {!atHome && (
              <Link href="/tablet" className="btn btn-primary btn-large"><HomeIcon /> Home</Link>
            )}
          </div>
        </div>
      </header>
      <main className="tablet-main">{children}</main>
      <footer className="tablet-footer">
        {identity.role === "ADMIN" ? (
          <Link href="/admin" className="btn">Back to admin</Link>
        ) : (
          <button className="btn-link" onClick={() => dialog.current?.showModal()}>Sign out</button>
        )}
      </footer>
      <dialog ref={dialog} aria-labelledby="signout-title">
        <div className="stack" style={{ gap: 20 }}>
          <h2 id="signout-title">Would you like to sign out?</h2>
          <p>You can stay here and keep enjoying your memories.</p>
          <p className="muted">After signing out, this tablet needs a new code from the family administrator.</p>
          <div className="row">
            <button className="btn btn-primary btn-large" autoFocus onClick={() => dialog.current?.close()}>Stay here</button>
            <button className="btn" onClick={() => { dialog.current?.close(); void signOut(); }}>Yes, sign out</button>
          </div>
        </div>
      </dialog>
    </>
  );
}
