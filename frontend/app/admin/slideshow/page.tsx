"use client";

import Link from "next/link";
import { useState } from "react";
import { ErrorAlert, PageHead } from "@/components/Admin";
import { Icon } from "@/components/Logo";
import { api, type Slideshow, type SlideshowSettings, type Song } from "@/lib/api";
import { memoryMonth } from "@/lib/format";
import { useAction, useApi } from "@/lib/useApi";
import { useLocale } from "@/lib/locale";

export default function SlideshowPage() {
  const { locale, t } = useLocale();
  const show = useApi<Slideshow>("/slideshow");
  const songs = useApi<Song[]>("/music");

  return (
    <>
      <PageHead title={t("slideshow")} text={t("slideshowIntro")} />
      <ErrorAlert error={show.error || songs.error} />
      <section className="card spread" style={{ background: "var(--sky)" }}>
        <div className="stack" style={{ gap: 6 }}>
          <p className="eyebrow">{t("photoFrame")}</p>
          <h2>{t("photoFrameHeading")}</h2>
          <p className="muted">{t("slideshowOrder")}</p>
        </div>
        <div className="row">
          <Link href="/admin/photos" className="btn btn-primary"><Icon name="plus" size={18} />{t("addPhotos")}</Link>
          <Link href="/tablet/slideshow" className="btn"><Icon name="preview" size={16} />{t("previewSlideshow")}</Link>
        </div>
      </section>

      {show.loading ? <p className="muted">{t("loading")}</p> : show.data && (
        <div className="two-col">
          <section className="card stack">
            <h2>{t(show.data.photos.length === 1 ? "slideshowCountOne" : "slideshowCountOther", { count: show.data.photos.length })}</h2>
            {show.data.photos.length === 0 && <p className="muted">{t("adminSlideshowEmpty")}</p>}
            <div>
              {show.data.photos.map((photo, i) => (
                <div key={photo.id} className="list-row">
                  <span className="muted" style={{ width: 28 }}>{i + 1}</span>
                  <img className="thumb" src={photo.thumbnailUrl} alt="" />
                  <div>
                    <strong style={{ color: "var(--navy)" }}>{photo.title}</strong>
                    <p className="muted" style={{ fontSize: "0.9rem" }}>{memoryMonth(photo.memoryDate, locale) ?? t("noDate")}</p>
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
  const { t } = useLocale();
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
      <h2>{t("slideshowSettings")}</h2>
      <label className="field">
        <span>{t("secondsPerPhoto")}</span>
        <input className="input" type="number" min={1} max={60} required value={settings.displayDuration}
          onChange={(e) => setSettings({ ...settings, displayDuration: e.target.valueAsNumber })} />
      </label>
      <p className="muted" style={{ fontSize: "0.9rem" }}>{t("slideshowDuration")}</p>
      <label className="check">
        <input type="checkbox" checked={settings.autoplay} onChange={(e) => setSettings({ ...settings, autoplay: e.target.checked })} />
        {t("autoplay")}
      </label>
      <label className="field">
        <span>{t("backgroundMusic")}</span>
        <select value={settings.backgroundSongId ?? ""} onChange={(e) => setSettings({ ...settings, backgroundSongId: e.target.value || null })}>
          <option value="">{t("noMusic")}</option>
          {songs.map((s) => <option key={s.id} value={s.id}>{s.title}{s.artist ? ` – ${s.artist}` : ""}</option>)}
        </select>
      </label>
      <ErrorAlert error={action.error} />
      {saved && <p className="note" role="status">{t("slideshowSaved")}</p>}
      <button className="btn btn-primary" disabled={action.busy}>{t("saveSettings")}</button>
    </form>
  );
}
