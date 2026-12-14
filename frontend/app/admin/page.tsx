"use client";

import Link from "next/link";
import { ErrorAlert, PageHead } from "@/components/Admin";
import { Icon } from "@/components/Logo";
import type { Category, Device, FamilyMember, Photo, Song } from "@/lib/api";
import { memoryMonth } from "@/lib/format";
import { useSession } from "@/lib/session";
import { useApi } from "@/lib/useApi";

const quickActions = [
  { href: "/admin/photos", label: "Upload photos", icon: "photo" },
  { href: "/admin/family", label: "Add a family member", icon: "family" },
  { href: "/admin/music", label: "Add music", icon: "music" },
  { href: "/admin/slideshow", label: "Slideshow settings", icon: "slideshow" },
  { href: "/admin/devices", label: "Connect a tablet", icon: "tablet" },
  { href: "/tablet", label: "Preview the tablet", icon: "preview" },
] as const;

export default function AdminDashboard() {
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
    { label: "Photos", value: count(photos.data), icon: "photo" },
    { label: "Family members", value: count(family.data), icon: "family" },
    { label: "Songs", value: count(songs.data), icon: "music" },
    { label: "Connected tablets", value: devices.data ? devices.data.filter((d) => !d.revokedAt).length : "–", icon: "tablet" },
  ] as const;
  // Newest uploads first; the API lists photos in memory-date order.
  const recent = photos.data?.toSorted((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 4) ?? [];

  return (
    <>
      <PageHead title={`Welcome back${identity ? `, ${identity.displayName}` : ""}`} text="Keep precious memories organised for the people you love." />
      <ErrorAlert error={error} />

      <section className="card spread">
        <div className="stack" style={{ gap: 4 }}>
          <h2>{identity?.familyName}&rsquo;s personal space</h2>
          <p className="muted">{count(family.data)} familiar faces · {count(photos.data)} photos · {count(songs.data)} songs</p>
        </div>
        <Link href="/admin/photos" className="btn btn-primary"><Icon name="plus" size={18} /> Add photos</Link>
      </section>

      <div className="stats">
        {stats.map((stat) => (
          <div key={stat.label} className="card stat">
            <span className="icon-chip"><Icon name={stat.icon} /></span>
            <strong>{stat.value}</strong>
            <span className="muted">{stat.label}</span>
          </div>
        ))}
      </div>

      <section className="stack">
        <h2>A little care goes a long way</h2>
        <div className="actions">
          {quickActions.map((action) => (
            <Link key={action.href} href={action.href} className="card action">
              <span className="icon-chip"><Icon name={action.icon} /></span>
              <span>{action.label}</span>
              <Icon name="arrow" size={18} />
            </Link>
          ))}
        </div>
      </section>

      <div className="two-col">
        <section className="card">
          <div className="spread" style={{ marginBottom: 8 }}>
            <h2>Recent photos</h2>
            <Link href="/admin/photos" style={{ fontWeight: 700 }}>View all →</Link>
          </div>
          {photos.loading ? <p className="muted">Loading…</p> : recent.length === 0 ? <p className="muted">No photos yet.</p> : recent.map((photo) => (
            <div key={photo.id} className="list-row">
              <img className="thumb" src={photo.thumbnailUrl} alt="" />
              <div>
                <strong style={{ color: "var(--navy)" }}>{photo.title}</strong>
                <p className="muted" style={{ fontSize: "0.9rem" }}>{[photo.memoryDate && memoryMonth(photo.memoryDate), photo.category?.name].filter(Boolean).join(" · ") || "No date or category"}</p>
              </div>
            </div>
          ))}
        </section>
        <section className="card stack">
          <h2>Categories</h2>
          {categories.data?.length === 0 && <p className="muted">No categories yet.</p>}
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
