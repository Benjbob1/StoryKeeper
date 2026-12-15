"use client";

import Link from "next/link";
import { ErrorAlert, PageHead } from "@/components/Admin";
import { Icon } from "@/components/Logo";
import type { Category, Device, FamilyMember, Photo, Song } from "@/lib/api";
import { memoryMonth } from "@/lib/format";
import { useSession } from "@/lib/session";
import { useApi } from "@/lib/useApi";
import { useLocale } from "@/lib/locale";

const quickActions = [
  { href: "/admin/photos", label: "uploadPhotos", icon: "photo" },
  { href: "/admin/family", label: "addFamilyMember", icon: "family" },
  { href: "/admin/music", label: "addMusic", icon: "music" },
  { href: "/admin/slideshow", label: "slideshowSettings", icon: "slideshow" },
  { href: "/admin/devices", label: "connectTablet", icon: "tablet" },
  { href: "/tablet", label: "previewTablet", icon: "preview" },
] as const;

export default function AdminDashboard() {
  const { locale, t } = useLocale();
  const { session } = useSession();
  const identity = session.status === "signedIn" ? session.identity : null;
  const photos = useApi<Photo[]>("/photos");
  const family = useApi<FamilyMember[]>("/family");
  const songs = useApi<Song[]>("/music");
  const categories = useApi<Category[]>("/categories");
  const devices = useApi<Device[]>("/devices");
  const error = photos.error || family.error || songs.error || categories.error || devices.error;
  const count = (list: unknown[] | null) => (list ? list.length : "–");

  const stats = [
    { label: t("photos"), value: count(photos.data), icon: "photo" },
    { label: t("familyMembers"), value: count(family.data), icon: "family" },
    { label: t("songs"), value: count(songs.data), icon: "music" },
    { label: t("connectedTablets"), value: devices.data ? devices.data.filter((d) => !d.revokedAt).length : "–", icon: "tablet" },
  ] as const;
  // Newest uploads first; the API lists photos in memory-date order.
  const recent = photos.data?.toSorted((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 4) ?? [];

  return (
    <>
      <PageHead title={identity ? t("welcomeBackName", { name: identity.displayName }) : t("welcomeBack")} text={t("dashboardIntro")} />
      <ErrorAlert error={error} />

      <section className="card spread">
        <div className="stack" style={{ gap: 4 }}>
          <h2>{identity ? t("personalSpace", { family: identity.familyName }) : t("familySpace")}</h2>
          <p className="muted">{t("dashboardCounts", { family: count(family.data), photos: count(photos.data), songs: count(songs.data) })}</p>
        </div>
        <Link href="/admin/photos" className="btn btn-primary"><Icon name="plus" size={18} />{t("addPhotos")}</Link>
      </section>

      <div className="stats">
        {stats.map((stat) => (
          <div key={stat.icon} className="card stat">
            <span className="icon-chip"><Icon name={stat.icon} /></span>
            <strong>{stat.value}</strong>
            <span className="muted">{stat.label}</span>
          </div>
        ))}
      </div>

      <section className="stack">
        <h2>{t("quickActions")}</h2>
        <div className="actions">
          {quickActions.map((action) => (
            <Link key={action.href} href={action.href} className="card action">
              <span className="icon-chip"><Icon name={action.icon} /></span>
              <span>{t(action.label)}</span>
              <Icon name="arrow" size={18} />
            </Link>
          ))}
        </div>
      </section>

      <div className="two-col">
        <section className="card">
          <div className="spread" style={{ marginBottom: 8 }}>
            <h2>{t("recentPhotos")}</h2>
            <Link href="/admin/photos" style={{ fontWeight: 700 }}>{t("viewAll")}</Link>
          </div>
          {photos.loading ? <p className="muted">{t("loading")}</p> : recent.length === 0 ? <p className="muted">{t("noPhotosYet")}</p> : recent.map((photo) => (
            <div key={photo.id} className="list-row">
              <img className="thumb" src={photo.thumbnailUrl} alt="" />
              <div>
                <strong style={{ color: "var(--navy)" }}>{photo.title}</strong>
                <p className="muted" style={{ fontSize: "0.9rem" }}>{[memoryMonth(photo.memoryDate, locale), photo.category?.name].filter(Boolean).join(" · ") || t("noDateOrCategory")}</p>
              </div>
            </div>
          ))}
        </section>
        <section className="card stack">
          <h2>{t("categories")}</h2>
          {categories.data?.length === 0 && <p className="muted">{t("noCategoriesYet")}</p>}
          <div className="chapters">
            {categories.data?.map((category) => (
              <div key={category.id} className="chapter">
                <span>{category.name}</span>
                <strong>{photos.data?.filter((p) => p.categoryId === category.id).length ?? "–"}</strong>
              </div>
            ))}
          </div>
        </section>
      </div>
    </>
  );
}
