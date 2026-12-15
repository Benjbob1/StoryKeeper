"use client";

import { useState } from "react";
import { ConfirmButton, ErrorAlert, PageHead } from "@/components/Admin";
import { Icon } from "@/components/Logo";
import { api, errorMessage, type Category, type Photo } from "@/lib/api";
import { memoryMonth } from "@/lib/format";
import { maxFiles, maxInFlight, runLimited } from "@/lib/queue";
import { useAction, useApi } from "@/lib/useApi";
import { useLocale } from "@/lib/locale";

export default function PhotosPage() {
  const { locale, t } = useLocale();
  const [categoryId, setCategoryId] = useState("");
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<Photo | null>(null);
  const [adding, setAdding] = useState(false);
  const categories = useApi<Category[]>("/categories");
  const photos = useApi<Photo[]>(categoryId ? `/photos?categoryId=${encodeURIComponent(categoryId)}` : "/photos");
  const action = useAction();

  if (editing) {
    return <EditPhoto photo={editing} categories={categories.data ?? []} onClose={() => { setEditing(null); photos.reload(); }} />;
  }

  const term = search.trim().toLowerCase();
  const shown = photos.data?.filter((p) => !term || p.title.toLowerCase().includes(term) || p.description?.toLowerCase().includes(term)) ?? [];

  return (
    <>
      <PageHead title={t("photos")} text={t("photosIntro")}>
        <button className="btn btn-primary" onClick={() => setAdding(!adding)} aria-expanded={adding}><Icon name="plus" size={18} />{t("addPhotos")}</button>
      </PageHead>

      {adding && <UploadPhotos categories={categories.data ?? []} onUploaded={photos.reload} onClose={() => setAdding(false)} />}

      <section className="card filters">
        <label className="field"><span>{t("search")}</span><input className="input" type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("findPhoto")} /></label>
        <label className="field">
          <span>{t("category")}</span>
          <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            <option value="">{t("allCategories")}</option>
            {categories.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
      </section>

      <ErrorAlert error={photos.error || action.error} />
      {photos.loading ? <p className="muted">{t("loading")}</p> : photos.data && (
        <>
          <p className="muted" aria-live="polite">{t(shown.length === 1 ? "photoCountOne" : "photoCountOther", { count: shown.length })}</p>
          {shown.length === 0 ? (
            <div className="card center" style={{ minHeight: 200 }}>
              <h2>{t("noMatchingPhotos")}</h2>
              <p className="muted">{photos.data.length ? t("tryOtherSearch") : t("addFirstPhotos")}</p>
            </div>
          ) : (
            <div className="cards">
              {shown.map((photo) => (
                <article key={photo.id} className="card item-card">
                  <img src={photo.thumbnailUrl} alt="" />
                  <div>
                    <span className="meta">{[photo.category?.name, memoryMonth(photo.memoryDate, locale)].filter(Boolean).join(" · ") || t("noCategoryOrDate")}</span>
                    <h3>{photo.title}</h3>
                    <div className="row">
                      <button className="btn" onClick={() => setEditing(photo)}>{t("edit")}</button>
                      <ConfirmButton label={t("delete")} confirmLabel={t("confirmDelete")} busy={action.busy}
                        onConfirm={() => action.run(() => api(`/photos/${photo.id}`, "DELETE")).then((ok) => ok && photos.reload())} />
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
        </>
      )}

      <Categories categories={categories.data} onChange={() => { categories.reload(); photos.reload(); }} />
    </>
  );
}

type Upload = { file: File; status: "waiting" | "uploading" | "done" | "failed"; error?: unknown };

function UploadPhotos({ categories, onUploaded, onClose }: { categories: Category[]; onUploaded: () => void; onClose: () => void }) {
  const { locale, t } = useLocale();
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [categoryId, setCategoryId] = useState("");
  const [tooManyFiles, setTooManyFiles] = useState(false);
  const [running, setRunning] = useState(false);
  const patch = (i: number, change: Partial<Upload>) => setUploads((list) => list.map((u, j) => (j === i ? { ...u, ...change } : u)));

  async function start(list: Upload[], indices: number[]) {
    setRunning(true);
    await runLimited(indices.length, maxInFlight, async (n) => {
      const i = indices[n];
      patch(i, { status: "uploading", error: undefined });
      const form = new FormData();
      form.append("image", list[i].file);
      if (categoryId) form.append("categoryId", categoryId);
      try {
        await api("/photos", "POST", { form });
        patch(i, { status: "done" });
      } catch (error) {
        patch(i, { status: "failed", error });
      }
    });
    setRunning(false);
    onUploaded();
  }

  function choose(files: FileList | null) {
    const picked = Array.from(files ?? []);
    setTooManyFiles(picked.length > maxFiles);
    if (picked.length > maxFiles) return;
    const list = picked.map((file): Upload => ({ file, status: "waiting" }));
    setUploads(list);
    if (list.length) void start(list, list.map((_, i) => i));
  }

  const failed = uploads.flatMap((u, i) => (u.status === "failed" ? [i] : []));
  return (
    <section className="card stack" aria-label={t("uploadPhotos")}>
      <div className="spread">
        <h2>{t("uploadPhotos")}</h2>
        <button className="btn" onClick={onClose} disabled={running}>{t("close")}</button>
      </div>
      <div className="form-grid">
        <label className="field">
          <span>{t("uploadCategoryOptional")}</span>
          <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} disabled={running}>
            <option value="">{t("noCategory")}</option>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <label className="field">
          <span>{t("maxPhotosLabel", { count: maxFiles })}</span>
          <input className="input" type="file" accept="image/*" multiple disabled={running} onChange={(e) => { choose(e.target.files); e.target.value = ""; }} />
        </label>
      </div>
      <p className="muted">{t("photoFileNameHint")}</p>
      <ErrorAlert error={tooManyFiles ? t("maxPhotosError", { count: maxFiles }) : ""} />
      {uploads.length > 0 && (
        <ul className="upload-list" aria-live="polite">
          {uploads.map((u, i) => (
            <li key={i}>
              <span>{u.file.name}</span>
              <span className={`status-${u.status}`}>{u.status === "failed"
                ? t("uploadFailed", { error: errorMessage(u.error, locale) })
                : t(u.status === "done" ? "uploaded" : u.status === "uploading" ? "uploading" : "waiting")}</span>
            </li>
          ))}
        </ul>
      )}
      {!running && failed.length > 0 && <div><button className="btn btn-primary" onClick={() => void start(uploads, failed)}>{t("retryFailed", { count: failed.length })}</button></div>}
    </section>
  );
}

function EditPhoto({ photo, categories, onClose }: { photo: Photo; categories: Category[]; onClose: () => void }) {
  const { locale, t } = useLocale();
  const [form, setForm] = useState({ title: photo.title, description: photo.description ?? "", memoryDate: photo.memoryDate ?? "", categoryId: photo.categoryId ?? "" });
  const action = useAction();
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value });
  const category = categories.find((c) => c.id === form.categoryId);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    const ok = await action.run(() => api(`/photos/${photo.id}`, "PATCH", { json: {
      title: form.title.trim(),
      description: form.description.trim() || null,
      memoryDate: form.memoryDate || null,
      categoryId: form.categoryId || null,
    } }));
    if (ok) onClose();
  }

  return (
    <>
      <PageHead title={t("editPhoto")} text={t("editPhotoIntro")} />
      <div className="two-col">
        <form className="card stack" onSubmit={save}>
          <label className="field"><span>{t("title")}</span><input className="input" required maxLength={200} value={form.title} onChange={set("title")} /></label>
          <label className="field"><span>{t("descriptionOptional")}</span><textarea rows={4} maxLength={2000} value={form.description} onChange={set("description")} /></label>
          <div className="form-grid">
            <label className="field"><span>{t("dateOptional")}</span><input className="input" type="date" value={form.memoryDate} onChange={set("memoryDate")} /></label>
            <label className="field">
              <span>{t("categoryOptional")}</span>
              <select value={form.categoryId} onChange={set("categoryId")}>
                <option value="">{t("noCategory")}</option>
                {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
          </div>
          <p className="muted">{t("clearPhotoFields")}</p>
          <ErrorAlert error={action.error} />
          <div className="row">
            <button className="btn btn-primary" disabled={action.busy}>{t("saveChanges")}</button>
            <button type="button" className="btn" onClick={onClose}>{t("cancel")}</button>
          </div>
        </form>
        <aside className="card stack preview-card" aria-label={t("tabletPreview")}>
          <p className="eyebrow">{t("tabletPreview")}</p>
          <img src={photo.imageUrl} alt="" />
          <h2>{form.title || t("untitled")}</h2>
          <p className="meta" style={{ color: "var(--teal)", fontWeight: 600 }}>{[memoryMonth(form.memoryDate, locale), category?.name].filter(Boolean).join(" · ")}</p>
          {form.description && <p>{form.description}</p>}
        </aside>
      </div>
    </>
  );
}

function Categories({ categories, onChange }: { categories: Category[] | null; onChange: () => void }) {
  const { t } = useLocale();
  const [name, setName] = useState("");
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const action = useAction();
  const done = (ok: boolean) => { if (ok) onChange(); return ok; };

  return (
    <section className="card stack">
      <h2>{t("categories")}</h2>
      <p className="muted">{t("categoriesHint")}</p>
      <ErrorAlert error={action.error} />
      {categories?.map((c) => (
        <div key={c.id} className="list-row">
          {renaming?.id === c.id ? (
            <form className="row" style={{ flex: 1 }} onSubmit={(e) => {
              e.preventDefault();
              void action.run(() => api(`/categories/${c.id}`, "PATCH", { json: { name: renaming.name.trim() } })).then((ok) => done(ok) && setRenaming(null));
            }}>
              <label className="sr-only" htmlFor={`rename-${c.id}`}>{t("renameCategory", { name: c.name })}</label>
              <input id={`rename-${c.id}`} className="input" autoFocus required maxLength={80} value={renaming.name} onChange={(e) => setRenaming({ id: c.id, name: e.target.value })} />
              <button className="btn btn-primary" disabled={action.busy}>{t("save")}</button>
              <button type="button" className="btn" onClick={() => setRenaming(null)}>{t("cancel")}</button>
            </form>
          ) : (
            <>
              <div><strong style={{ color: "var(--navy)" }}>{c.name}</strong></div>
              <button className="btn" onClick={() => setRenaming({ id: c.id, name: c.name })}>{t("rename")}</button>
              <ConfirmButton label={t("delete")} confirmLabel={t("confirmDeleteCategory")} busy={action.busy}
                onConfirm={() => action.run(() => api(`/categories/${c.id}`, "DELETE")).then(done)} />
            </>
          )}
        </div>
      ))}
      <form className="row" onSubmit={(e) => {
        e.preventDefault();
        void action.run(() => api("/categories", "POST", { json: { name: name.trim() } })).then((ok) => done(ok) && setName(""));
      }}>
        <label className="sr-only" htmlFor="new-category">{t("newCategoryName")}</label>
        <input id="new-category" className="input" style={{ flex: 1 }} required maxLength={80} placeholder={t("categoryExample")} value={name} onChange={(e) => setName(e.target.value)} />
        <button className="btn btn-primary" disabled={action.busy}><Icon name="plus" size={18} />{t("addCategory")}</button>
      </form>
    </section>
  );
}
