"use client";

import { useState } from "react";
import { ListState, Pager } from "@/components/Pager";
import type { Category, Photo } from "@/lib/api";
import { memoryMonth } from "@/lib/format";
import { useApi } from "@/lib/useApi";
import { useLocale } from "@/lib/locale";

const PAGE_SIZE = 2; // the prototype shows two large photos at a time

export default function PhotosPage() {
  const { locale, t } = useLocale();
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<number | null>(null);
  const categories = useApi<Category[]>("/categories");
  const photos = useApi<Photo[]>(categoryId ? `/photos?categoryId=${encodeURIComponent(categoryId)}` : "/photos");
  const list = photos.data ?? [];

  const choose = (id: string | null) => {
    setCategoryId(id);
    setPage(0);
    setOpen(null);
  };

  if (open !== null && list[open]) {
    const photo = list[open];
    const date = memoryMonth(photo.memoryDate, locale);
    return (
      <>
        <h1>{photo.title}</h1>
        <article className="card detail">
          <div className="media-frame"><img src={photo.imageUrl} alt={photo.title} /></div>
          <div className="detail-text">
            {date && <p className="eyebrow">{date}</p>}
            {photo.description && <p>{photo.description}</p>}
          </div>
        </article>
        <nav className="pager" aria-label={t("photos")}>
          <button className="btn btn-large" onClick={() => setOpen(open - 1)} disabled={open === 0}>{t("previousPhoto")}</button>
          <button className="btn btn-large" onClick={() => { setPage(Math.floor(open / PAGE_SIZE)); setOpen(null); }}>{t("backToPhotos")}</button>
          <button className="btn btn-large" onClick={() => setOpen(open + 1)} disabled={open === list.length - 1}>{t("nextPhoto")}</button>
        </nav>
      </>
    );
  }

  const pages = Math.ceil(list.length / PAGE_SIZE);
  return (
    <>
      <h1>{t("myPhotos")}</h1>
      {(categories.data?.length ?? 0) > 0 && (
        <div className="chips" role="group" aria-label={t("photoCategories")}>
          <button className="chip" aria-pressed={categoryId === null} onClick={() => choose(null)}>{t("all")}</button>
          {categories.data?.map((category) => (
            <button key={category.id} className="chip" aria-pressed={categoryId === category.id} onClick={() => choose(category.id)}>
              {category.name}
            </button>
          ))}
        </div>
      )}
      <ListState loading={photos.loading} error={photos.error} empty={list.length === 0}
        emptyText={categoryId ? t("groupEmpty") : t("tabletPhotosEmpty")} />
      {list.length > 0 && (
        <>
          <div className="grid2">
            {list.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map((photo, i) => (
              <button key={photo.id} className="media-card" onClick={() => setOpen(page * PAGE_SIZE + i)}>
                <img src={photo.thumbnailUrl} alt="" />
                <span className="media-card-label">{photo.title}</span>
              </button>
            ))}
          </div>
          <Pager page={page} pages={pages} onChange={setPage} />
        </>
      )}
    </>
  );
}
