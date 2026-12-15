"use client";

import Link from "next/link";
import { useLocale } from "@/lib/locale";

export function Logo({ href = "/" }: { href?: string }) {
  const { t } = useLocale();
  return (
    <Link href={href} className="logo" aria-label={t("storyKeeperHome")}>
      <svg width="44" height="44" viewBox="0 0 44 44" aria-hidden="true">
        <path d="M4 12c6-2 12-1 17 3v25c-5-4-11-5-17-3z" fill="#2f6f9f" />
        <path d="M40 12c-6-2-12-1-17 3v25c5-4 11-5 17-3z" fill="#7fb3d5" />
        <path d="M30 4c2.5 0 4 2 4 4 0 4-6 7.5-6 7.5S22 12 22 8c0-2 1.5-4 4-4 1.2 0 2 .6 2 .6S28.8 4 30 4z" fill="#f0a73a" />
      </svg>
      <span>
        <span className="logo-name">Story<span>Keeper</span></span>
        <br />
        <span className="logo-tag">{t("logoTag")}</span>
      </span>
    </Link>
  );
}

export function HeartIcon({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M12 21s-8-5.2-8-11a4.5 4.5 0 0 1 8-2.8A4.5 4.5 0 0 1 20 10c0 5.8-8 11-8 11z" />
    </svg>
  );
}

export function HomeIcon() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />
    </svg>
  );
}

export function PlayIcon() {
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4.5v15l12-7.5z" /></svg>;
}

export function PauseIcon() {
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="4.5" width="4" height="15" rx="1" /><rect x="14" y="4.5" width="4" height="15" rx="1" /></svg>;
}

const iconPaths = {
  dashboard: "M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z",
  photo: "M4 5h16v14H4zM4 16l5-5 4 4 2-2 5 5M15.5 9.5h.01",
  family: "M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3 20c0-3.3 2.7-6 6-6s6 2.7 6 6M17 11a2.5 2.5 0 1 0 0-5M18 14c2 .6 3 2.7 3 6",
  music: "M9 18V5l11-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM20 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z",
  slideshow: "M3 5h18v12H3zM8 21h8M12 17v4M10 8.5v5l4.5-2.5z",
  tablet: "M6 3h12a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM11 18h2",
  preview: "M7 5v14l11-7z",
  plus: "M12 5v14M5 12h14",
  arrow: "M5 12h14M13 6l6 6-6 6",
};

/** Outline icon in the prototype's sidebar style. Decorative: label the control, not the icon. */
export function Icon({ name, size = 20 }: { name: keyof typeof iconPaths; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={iconPaths[name]} />
    </svg>
  );
}
