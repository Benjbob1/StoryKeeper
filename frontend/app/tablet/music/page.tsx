"use client";

import { useRef, useState } from "react";
import { PauseIcon, PlayIcon } from "@/components/Logo";
import { ListState } from "@/components/Pager";
import type { Song } from "@/lib/api";
import { fresh } from "@/lib/format";
import { useApi } from "@/lib/useApi";

export default function MusicPage() {
  const songs = useApi<Song[]>("/music");
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const list = songs.data ?? [];

  function toggle(song: Song) {
    const player = audio.current;
    if (!player) return;
    setMessage("");
    if (playing === song.id) {
      player.pause();
      setPlaying(null);
      return;
    }
    if (!player.src.endsWith(song.audioUrl)) player.src = song.audioUrl;
    setPlaying(song.id);
    player.play().catch(() => {
      setPlaying(null);
      setMessage("The song could not start. Please tap Play again.");
    });
  }

  return (
    <>
      <h1>My Music</h1>
      <ListState loading={songs.loading} error={songs.error} empty={list.length === 0} emptyText="There is no music yet." />
      {message && <p className="note" role="status">{message}</p>}
      {list.map((song) => (
        <article key={song.id} className="card song">
          {song.thumbnailUrl ? <img src={fresh(song.thumbnailUrl, song.updatedAt)} alt="" /> : <span className="cover" aria-hidden="true" />}
          <h2>{song.title}{song.artist && " "}{song.artist && <small className="muted" style={{ display: "block", fontSize: "1.05rem", fontWeight: 500 }}>{song.artist}</small>}</h2>
          <button className="btn btn-primary btn-large" onClick={() => toggle(song)} aria-label={`${playing === song.id ? "Pause" : "Play"} ${song.title}`}>
            {playing === song.id ? <><PauseIcon /> Pause</> : <><PlayIcon /> Play</>}
          </button>
        </article>
      ))}
      {/* Removing the element on leaving the page pauses playback (HTML media spec). */}
      <audio ref={audio} preload="none" onEnded={() => setPlaying(null)}
        onError={() => { if (playing) { setPlaying(null); setMessage("This song can't be played right now."); } }} />
    </>
  );
}
