"use client";

import { useState } from "react";
import { ConfirmButton, ErrorAlert, PageHead } from "@/components/Admin";
import { Icon } from "@/components/Logo";
import { api, type Song } from "@/lib/api";
import { fresh } from "@/lib/format";
import { useAction, useApi } from "@/lib/useApi";
import { useLocale } from "@/lib/locale";

export default function MusicPage() {
  const { t } = useLocale();
  const songs = useApi<Song[]>("/music");
  const [editing, setEditing] = useState<Song | "new" | null>(null);
  const action = useAction();

  if (editing) return <SongForm song={editing === "new" ? null : editing} onClose={() => { setEditing(null); songs.reload(); }} />;

  return (
    <>
      <PageHead title={t("music")} text={t("musicIntro")}>
        <button className="btn btn-primary" onClick={() => setEditing("new")}><Icon name="plus" size={18} />{t("addSong")}</button>
      </PageHead>
      <ErrorAlert error={songs.error || action.error} />
      {songs.loading ? <p className="muted">{t("loading")}</p> : songs.data && (
        <section className="card">
          {songs.data.length === 0 && <p className="muted">{t("adminMusicEmpty")}</p>}
          {songs.data.map((song) => (
            <div key={song.id} className="list-row" style={{ flexWrap: "wrap" }}>
              {song.thumbnailUrl ? <img className="thumb" src={fresh(song.thumbnailUrl, song.updatedAt)} alt="" /> : <span className="thumb icon-chip" style={{ width: 56, height: 56 }}><Icon name="music" /></span>}
              <div>
                <strong style={{ color: "var(--navy)" }}>{song.title}</strong>
                <p className="muted">{song.artist ?? t("unknownArtist")}</p>
              </div>
              <audio controls preload="none" src={song.audioUrl} aria-label={t("playSong", { song: song.title })} />
              <button className="btn" onClick={() => setEditing(song)}>{t("edit")}</button>
              <ConfirmButton label={t("delete")} confirmLabel={t("confirmDelete")} busy={action.busy}
                onConfirm={() => action.run(() => api(`/music/${song.id}`, "DELETE")).then((ok) => ok && songs.reload())} />
            </div>
          ))}
        </section>
      )}
    </>
  );
}

function SongForm({ song, onClose }: { song: Song | null; onClose: () => void }) {
  const { t } = useLocale();
  const [form, setForm] = useState({ title: song?.title ?? "", artist: song?.artist ?? "" });
  const [audio, setAudio] = useState<File | null>(null);
  const [cover, setCover] = useState<File | null>(null);
  const action = useAction();
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value });
  const pickAudio = (file: File | null) => {
    setAudio(file);
    if (file && !form.title.trim()) setForm({ ...form, title: file.name.replace(/\.[^.]+$/, "").slice(0, 200) });
  };
  const coverForm = () => { const body = new FormData(); body.append("cover", cover!); return body; };

  async function save(event: React.FormEvent) {
    event.preventDefault();
    const ok = await action.run(async () => {
      if (!song) {
        const body = new FormData();
        body.append("audio", audio!);
        body.append("title", form.title.trim());
        if (form.artist.trim()) body.append("artist", form.artist.trim());
        if (cover) body.append("cover", cover);
        return api("/music", "POST", { form: body });
      }
      await api(`/music/${song.id}`, "PATCH", { json: { title: form.title.trim(), artist: form.artist.trim() || null } });
      if (cover) await api(`/music/${song.id}/cover`, "PUT", { form: coverForm() });
    });
    if (ok) onClose();
  }

  return (
    <>
      <PageHead title={song ? t("editNamed", { name: song.title }) : t("addASong")} text={t("songFormIntro")} />
      <form className="card stack" onSubmit={save} style={{ maxWidth: 720 }}>
        {!song && (
          <label className="field"><span>{t("mp3File")}</span><input className="input" type="file" accept="audio/mpeg,.mp3" required onChange={(e) => pickAudio(e.target.files?.[0] ?? null)} /></label>
        )}
        <div className="form-grid">
          <label className="field"><span>{t("title")}</span><input className="input" required maxLength={200} value={form.title} onChange={set("title")} /></label>
          <label className="field"><span>{t("artistOptional")}</span><input className="input" maxLength={200} value={form.artist} onChange={set("artist")} /></label>
        </div>
        <label className="field">
          <span>{song?.coverUrl ? t("replaceCoverOptional") : t("coverOptional")}</span>
          <input className="input" type="file" accept="image/*" onChange={(e) => setCover(e.target.files?.[0] ?? null)} />
        </label>
        {song?.thumbnailUrl && (
          <div className="row">
            <img className="thumb" src={fresh(song.thumbnailUrl, song.updatedAt)} alt={t("currentCover")} />
            <ConfirmButton label={t("removeCover")} confirmLabel={t("confirmRemoveCover")} busy={action.busy}
              onConfirm={() => action.run(() => api(`/music/${song.id}/cover`, "DELETE")).then((ok) => ok && onClose())} />
          </div>
        )}
        <ErrorAlert error={action.error} />
        <div className="row">
          <button className="btn btn-primary" disabled={action.busy}>{song ? t("saveChanges") : t("uploadSong")}</button>
          <button type="button" className="btn" onClick={onClose}>{t("cancel")}</button>
        </div>
      </form>
    </>
  );
}
