"use client";

import { useState } from "react";
import { ConfirmButton, ErrorAlert, PageHead } from "@/components/Admin";
import { Icon } from "@/components/Logo";
import { api, type Song } from "@/lib/api";
import { fresh } from "@/lib/format";
import { useAction, useApi } from "@/lib/useApi";

export default function MusicPage() {
  const songs = useApi<Song[]>("/music");
  const [editing, setEditing] = useState<Song | "new" | null>(null);
  const action = useAction();

  if (editing) return <SongForm song={editing === "new" ? null : editing} onClose={() => { setEditing(null); songs.reload(); }} />;

  return (
    <>
      <PageHead title="Music" text="Familiar songs for the Music page and the slideshow.">
        <button className="btn btn-primary" onClick={() => setEditing("new")}><Icon name="plus" size={18} /> Add song</button>
      </PageHead>
      <ErrorAlert error={songs.error || action.error} />
      {songs.loading ? <p className="muted">Loading…</p> : songs.data && (
        <section className="card">
          {songs.data.length === 0 && <p className="muted">No songs yet. Add an MP3 to get started.</p>}
          {songs.data.map((song) => (
            <div key={song.id} className="list-row" style={{ flexWrap: "wrap" }}>
              {song.thumbnailUrl ? <img className="thumb" src={fresh(song.thumbnailUrl, song.updatedAt)} alt="" /> : <span className="thumb icon-chip" style={{ width: 56, height: 56 }}><Icon name="music" /></span>}
              <div>
                <strong style={{ color: "var(--navy)" }}>{song.title}</strong>
                <p className="muted">{song.artist ?? "Unknown artist"}</p>
              </div>
              <audio controls preload="none" src={song.audioUrl} aria-label={`Play ${song.title}`} />
              <button className="btn" onClick={() => setEditing(song)}>Edit</button>
              <ConfirmButton label="Delete" confirmLabel="Yes, delete" busy={action.busy}
                onConfirm={() => action.run(() => api(`/music/${song.id}`, "DELETE")).then((ok) => ok && songs.reload())} />
            </div>
          ))}
        </section>
      )}
    </>
  );
}

function SongForm({ song, onClose }: { song: Song | null; onClose: () => void }) {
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
      <PageHead title={song ? `Edit ${song.title}` : "Add a song"} text="MP3 files only. A cover picture makes the song easier to recognise." />
      <form className="card stack" onSubmit={save} style={{ maxWidth: 720 }}>
        {!song && (
          <label className="field"><span>MP3 file</span><input className="input" type="file" accept="audio/mpeg,.mp3" required onChange={(e) => pickAudio(e.target.files?.[0] ?? null)} /></label>
        )}
        <div className="form-grid">
          <label className="field"><span>Title</span><input className="input" required maxLength={200} value={form.title} onChange={set("title")} /></label>
          <label className="field"><span>Artist (optional)</span><input className="input" maxLength={200} value={form.artist} onChange={set("artist")} /></label>
        </div>
        <label className="field">
          <span>{song?.coverUrl ? "Replace cover picture (optional)" : "Cover picture (optional)"}</span>
          <input className="input" type="file" accept="image/*" onChange={(e) => setCover(e.target.files?.[0] ?? null)} />
        </label>
        {song?.thumbnailUrl && (
          <div className="row">
            <img className="thumb" src={fresh(song.thumbnailUrl, song.updatedAt)} alt="Current cover" />
            <ConfirmButton label="Remove cover" confirmLabel="Yes, remove cover" busy={action.busy}
              onConfirm={() => action.run(() => api(`/music/${song.id}/cover`, "DELETE")).then((ok) => ok && onClose())} />
          </div>
        )}
        <ErrorAlert error={action.error} />
        <div className="row">
          <button className="btn btn-primary" disabled={action.busy}>{song ? "Save changes" : "Upload song"}</button>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
        </div>
      </form>
    </>
  );
}
