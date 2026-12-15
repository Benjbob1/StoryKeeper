"use client";

import { useEffect, useRef, useState } from "react";
import { PauseIcon, PlayIcon } from "@/components/Logo";
import { ListState } from "@/components/Pager";
import type { Slideshow, Song } from "@/lib/api";
import { useApi } from "@/lib/useApi";
import { useLocale } from "@/lib/locale";

export default function SlideshowPage() {
  const { t } = useLocale();
  const show = useApi<Slideshow>("/slideshow");
  const settings = show.data?.settings;
  const photos = show.data?.photos ?? [];
  // A missing or deleted song leaves the slideshow playable without music.
  const song = useApi<Song>(settings?.backgroundSongId ? `/music/${settings.backgroundSongId}` : null);
  const songUrl = song.data?.audioUrl ?? null;

  const [index, setIndex] = useState(0);
  const [pausedChoice, setPausedChoice] = useState<boolean | null>(null);
  const [musicBlocked, setMusicBlocked] = useState(false);
  const audio = useRef<HTMLAudioElement>(null);
  const paused = pausedChoice ?? !settings?.autoplay; // until the viewer chooses, follow the saved autoplay

  const count = photos.length;
  const go = (step: number) => setIndex((i) => (i + step + count) % count);

  useEffect(() => {
    if (paused || count < 2 || !settings) return;
    const timer = setTimeout(() => setIndex((i) => (i + 1) % count), settings.displayDuration * 1000);
    return () => clearTimeout(timer);
  }, [index, paused, count, settings]);

  useEffect(() => {
    const player = audio.current;
    if (!player || !songUrl) return;
    if (paused) player.pause();
    else player.play().then(() => setMusicBlocked(false), () => setMusicBlocked(true)); // browsers may block autoplay
  }, [paused, songUrl]);

  if (show.loading || show.error || count === 0) {
    return (
      <>
        <h1>{t("slideshow")}</h1>
        <ListState loading={show.loading} error={show.error} empty={count === 0} emptyText={t("tabletSlideshowEmpty")} />
      </>
    );
  }

  const photo = photos[index % count];
  return (
    <>
      <h1 className="sr-only">{t("slideshow")}</h1>
      <div className="slide"><img src={photo.imageUrl} alt={photo.title} /></div>
      {musicBlocked && !paused && (
        <p className="note row" role="status" style={{ justifyContent: "space-between" }}>
          {t("musicReady")}
          <button className="btn btn-primary" onClick={() => audio.current?.play().then(() => setMusicBlocked(false), () => {})}><PlayIcon />{t("playMusic")}</button>
        </p>
      )}
      <div className="controls">
        <button className="btn btn-primary btn-large" onClick={() => go(-1)} disabled={count < 2}>{t("previous")}</button>
        <button className="btn btn-navy btn-large" onClick={() => setPausedChoice(!paused)}>{paused ? <><PlayIcon />{t("play")}</> : <><PauseIcon />{t("pause")}</>}</button>
        <button className="btn btn-primary btn-large" onClick={() => go(1)} disabled={count < 2}>{t("next")}</button>
      </div>
      <p className="sr-only" aria-live="polite">{t("slideProgress", { index: index % count + 1, count, title: photo.title })}</p>
      {songUrl && <audio ref={audio} src={songUrl} loop preload="auto" />}
    </>
  );
}
