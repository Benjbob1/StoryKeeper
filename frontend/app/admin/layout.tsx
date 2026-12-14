"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { HeartIcon, Icon, Logo } from "@/components/Logo";
import { SessionStatus } from "@/components/SessionStatus";
import { useRequiredIdentity, useSession } from "@/lib/session";

const nav = [
  { href: "/admin", label: "Dashboard", icon: "dashboard" },
  { href: "/admin/photos", label: "Photos", icon: "photo" },
  { href: "/admin/family", label: "Family members", icon: "family" },
  { href: "/admin/music", label: "Music", icon: "music" },
  { href: "/admin/slideshow", label: "Slideshow", icon: "slideshow" },
  { href: "/admin/devices", label: "Tablets", icon: "tablet" },
  { href: "/tablet", label: "Preview as viewer", icon: "preview" },
] as const;

export default function AdminLayout({ children }: LayoutProps<"/admin">) {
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
                <span className="muted" style={{ fontSize: "0.85rem" }}>Family administrator</span>
              </span>
            </div>
            <button className="btn" onClick={() => void signOut()}>Log out</button>
          </div>
        </div>
      </header>
      <div className="admin">
        <nav className="sidebar" aria-label="Admin">
          <div className="caring">
            <span className="eyebrow">Caring for</span>
            <strong><span className="row" style={{ gap: 6, flexWrap: "nowrap" }}><HeartIcon size={18} /> {identity.familyName}</span></strong>
          </div>
          {nav.map((item) => (
            <Link key={item.href} href={item.href} className="nav-link" aria-current={pathname === item.href ? "page" : undefined}>
              <Icon name={item.icon} /> {item.label}
            </Link>
          ))}
          <div className="sidebar-note">
            <HeartIcon size={18} />
            <strong>Little moments. Lasting love.</strong>
            <p>Every photo and face you add helps keep {identity.familyName}&rsquo;s story close.</p>
          </div>
        </nav>
        <main className="admin-main">{children}</main>
      </div>
    </>
  );
}
