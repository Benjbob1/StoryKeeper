"use client";

import Link from "next/link";
import { useLocale } from "@/lib/locale";

const tiles = [
  { href: "/tablet/photos", label: "myPhotos", art: "linear-gradient(135deg, #5aa58f, #17776c)" },
  { href: "/tablet/family", label: "myFamily", art: "linear-gradient(135deg, #f0a73a, #d9673b)" },
  { href: "/tablet/music", label: "myMusic", art: "linear-gradient(135deg, #7fb3d5, #2f6f9f)" },
  { href: "/tablet/training", label: "training", art: "linear-gradient(135deg, #9b8fd0, #5a4fa0)" },
] as const;

export default function TabletHome() {
  const { t } = useLocale();
  return (
    <>
      <h1 className="sr-only">{t("home")}</h1>
      <Link href="/tablet/slideshow" className="tile-banner">{t("slideshow")}</Link>
      <nav className="tiles" aria-label={t("home")}>
        {tiles.map((tile) => (
          <Link key={tile.href} href={tile.href} className="tile">
            <span className="tile-art" style={{ background: tile.art }} />
            <span className="tile-label">{t(tile.label)}</span>
          </Link>
        ))}
      </nav>
    </>
  );
}
