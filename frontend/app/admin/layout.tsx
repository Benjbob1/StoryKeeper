"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { LanguageSelector } from "@/components/LanguageSelector";
import { HeartIcon, Icon, Logo } from "@/components/Logo";
import { SessionStatus } from "@/components/SessionStatus";
import { useRequiredIdentity, useSession } from "@/lib/session";
import { useLocale } from "@/lib/locale";

const nav = [
  { href: "/admin", label: "dashboard", icon: "dashboard" },
  { href: "/admin/photos", label: "photos", icon: "photo" },
  { href: "/admin/family", label: "familyMembers", icon: "family" },
  { href: "/admin/music", label: "music", icon: "music" },
  { href: "/admin/slideshow", label: "slideshow", icon: "slideshow" },
  { href: "/admin/devices", label: "tablets", icon: "tablet" },
  { href: "/tablet", label: "previewViewer", icon: "preview" },
] as const;

export default function AdminLayout({ children }: LayoutProps<"/admin">) {
  const { t } = useLocale();
  const identity = useRequiredIdentity(["ADMIN"]);
  const { signOut } = useSession();
  const pathname = usePathname().replace(/\/$/, "") || "/";
  if (!identity) return <SessionStatus />;

  return (
    <>
      <header className="header">
        <div className="header-inner" style={{ maxWidth: "none" }}>
          <Logo href="/admin" />
          <div className="row">
            <div className="user-chip">
              <span className="avatar" aria-hidden="true">{identity.displayName.slice(0, 1).toUpperCase()}</span>
              <span>
                <strong style={{ color: "var(--navy)" }}>{identity.displayName}</strong>
                <br />
                <span className="muted" style={{ fontSize: "0.85rem" }}>{t("familyAdmin")}</span>
              </span>
            </div>
            <LanguageSelector />
            <button className="btn" onClick={() => void signOut()}>{t("logOut")}</button>
          </div>
        </div>
      </header>
      <div className="admin">
        <nav className="sidebar" aria-label={t("admin")}>
          <div className="caring">
            <span className="eyebrow">{t("caringFor")}</span>
            <strong><span className="row" style={{ gap: 6, flexWrap: "nowrap" }}><HeartIcon size={18} /> {identity.familyName}</span></strong>
          </div>
          {nav.map((item) => (
            <Link key={item.href} href={item.href} className="nav-link" aria-current={pathname === item.href ? "page" : undefined}>
              <Icon name={item.icon} /> {t(item.label)}
            </Link>
          ))}
          <div className="sidebar-note">
            <HeartIcon size={18} />
            <strong>{t("sidebarHeading")}</strong>
            <p>{t("sidebarCopy", { family: identity.familyName })}</p>
          </div>
        </nav>
        <main className="admin-main">{children}</main>
      </div>
    </>
  );
}
