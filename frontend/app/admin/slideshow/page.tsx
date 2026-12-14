"use client";

import Link from "next/link";
import { useState } from "react";
import { ErrorAlert, PageHead } from "@/components/Admin";
import { Icon } from "@/components/Logo";
import { api, type Slideshow, type SlideshowSettings, type Song } from "@/lib/api";
import { memoryMonth } from "@/lib/format";
import { useAction, useApi } from "@/lib/useApi";

export default function SlideshowPage() {
  const show = useApi<Slideshow>("/slideshow");
  const songs = useApi<Song[]>("/music");

  return (
    <>
      <PageHead title="Slideshow" text="One photograph at a time, in the order the memories happened." />
      <ErrorAlert error={show.error || songs.error} />
      <section className="card spread" style={{ background: "var(--sky)" }}>
        <div className="stack" style={{ gap: 6 }}>
          <p className="eyebrow">The family photo frame</p>
          <h2>A little closer, one photograph at a time</h2>
          <p className="muted">Every photo appears, oldest memory first. Photos without a date come last.</p>
        </div>
        <div className="row">
          <Link href="/admin/photos" className="btn btn-primary"><Icon name="plus" size={18} /> Add photos</Link>
          <Link href="/tablet/slideshow" className="btn"><Icon name="preview" size={16} /> Preview slideshow</Link>
        </div>
      </section>

      {show.loading ? <p className="muted">Loading…</p> : show.data && (
        <div className="two-col">
          <section className="card stack">
            <h2>{show.data.photos.length} photo{show.data.photos.length === 1 ? "" : "s"} in the slideshow</h2>
            {show.data.photos.length === 0 && <p className="muted">No photos yet. The tablet shows a friendly message until you add some.</p>}
            <div>
              {show.data.photos.map((photo, i) => (
                <div key={photo.id} className="list-row">
                  <span className="muted" style={{ width: 28 }}>{i + 1}</span>
                  <img className="thumb" src={photo.thumbnailUrl} alt="" />
                  <div>
                    <strong style={{ color: "var(--navy)" }}>{photo.title}</strong>
                    <p className="muted" style={{ fontSize: "0.9rem" }}>{photo.memoryDate ? memoryMonth(photo.memoryDate) : "No date"}</p>
                  </div>
                </div>
              ))}
            </div>
          </section>
          <SettingsForm initial={show.data.settings} songs={songs.data ?? []} onSaved={show.reload} />
        </div>
      )}
    </>
  );
}

function SettingsForm({ initial, songs, onSaved }: { initial: SlideshowSettings; songs: Song[]; onSaved: () => void }) {
  const [settings, setSettings] = useState(initial);
  const [saved, setSaved] = useState(false);
  const action = useAction();

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setSaved(false);
    const ok = await action.run(() => api("/slideshow/settings", "PATCH", { json: settings }));
    if (ok) { setSaved(true); onSaved(); }
  }

  return (
    <form className="card stack" onSubmit={save} onChange={() => setSaved(false)}>
      <h2>Slideshow settings</h2>
      <label className="field">
        <span>Seconds per photo</span>
        <input className="input" type="number" min={1} max={60} required value={settings.displayDuration}
          onChange={(e) => setSettings({ ...settings, displayDuration: e.target.valueAsNumber })} />
      </label>
      <p className="muted" style={{ fontSize: "0.9rem" }}>Between 1 and 60. The countdown is never shown on the tablet.</p>
      <label className="check">
        <input type="checkbox" checked={settings.autoplay} onChange={(e) => setSettings({ ...settings, autoplay: e.target.checked })} />
        Start playing automatically
      </label>
      <label className="field">
        <span>Background music</span>
        <select value={settings.backgroundSongId ?? ""} onChange={(e) => setSettings({ ...settings, backgroundSongId: e.target.value || null })}>
          <option value="">No music</option>
          {songs.map((s) => <option key={s.id} value={s.id}>{s.title}{s.artist ? ` – ${s.artist}` : ""}</option>)}
        </select>
      </label>
      <ErrorAlert error={action.error} />
      {saved && <p className="note" role="status">Saved. The tablet uses these settings next time the slideshow opens.</p>}
      <button className="btn btn-primary" disabled={action.busy}>Save settings</button>
    </form>
  );
}
