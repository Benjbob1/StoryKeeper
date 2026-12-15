"use client";

import { useState } from "react";
import { ConfirmButton, ErrorAlert, PageHead } from "@/components/Admin";
import { Icon } from "@/components/Logo";
import { api, type FamilyMember } from "@/lib/api";
import { fresh } from "@/lib/format";
import { useAction, useApi } from "@/lib/useApi";
import { useLocale } from "@/lib/locale";

export default function FamilyPage() {
  const { t } = useLocale();
  const family = useApi<FamilyMember[]>("/family");
  const [editing, setEditing] = useState<FamilyMember | "new" | null>(null);
  const action = useAction();

  if (editing) return <PersonForm member={editing === "new" ? null : editing} onClose={() => { setEditing(null); family.reload(); }} />;

  return (
    <>
      <PageHead title={t("familyMembers")} text={t("familyIntro")}>
        <button className="btn btn-primary" onClick={() => setEditing("new")}><Icon name="plus" size={18} />{t("addPerson")}</button>
      </PageHead>
      <ErrorAlert error={family.error || action.error} />
      {family.loading ? <p className="muted">{t("loading")}</p> : family.data && (
        <>
          <h2>{t(family.data.length === 1 ? "familyCountOne" : "familyCountOther", { count: family.data.length })}</h2>
          {family.data.length < 4 && <p className="note">{t("trainingMinAdmin")}</p>}
          <div className="cards">
            {family.data.map((member) => (
              <article key={member.id} className="card person">
                <div className="person-head">
                  <img className="portrait-sm" src={fresh(member.thumbnailUrl, member.updatedAt)} alt="" />
                  <div>
                    <h3>{member.name}</h3>
                    <span className="tag">{member.relationship}</span>
                  </div>
                </div>
                {member.description && <p className="muted">{member.description}</p>}
                <div className="row">
                  <button className="btn" onClick={() => setEditing(member)}>{t("editDetails")}</button>
                  <ConfirmButton label={t("delete")} confirmLabel={t("confirmDelete")} busy={action.busy}
                    onConfirm={() => action.run(() => api(`/family/${member.id}`, "DELETE")).then((ok) => ok && family.reload())} />
                </div>
              </article>
            ))}
          </div>
        </>
      )}
    </>
  );
}

function PersonForm({ member, onClose }: { member: FamilyMember | null; onClose: () => void }) {
  const { t } = useLocale();
  const [form, setForm] = useState({ name: member?.name ?? "", relationship: member?.relationship ?? "", description: member?.description ?? "" });
  const [portrait, setPortrait] = useState<File | null>(null);
  const [preview, setPreview] = useState(member ? fresh(member.imageUrl, member.updatedAt) : "");
  const action = useAction();
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value });

  function pick(file: File | null) {
    setPortrait(file);
    if (preview.startsWith("blob:")) URL.revokeObjectURL(preview);
    setPreview(file ? URL.createObjectURL(file) : member ? fresh(member.imageUrl, member.updatedAt) : "");
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    const ok = await action.run(async () => {
      if (!member) {
        const body = new FormData();
        body.append("image", portrait!);
        body.append("name", form.name.trim());
        body.append("relationship", form.relationship.trim());
        if (form.description.trim()) body.append("description", form.description.trim());
        return api("/family", "POST", { form: body });
      }
      await api(`/family/${member.id}`, "PATCH", { json: { name: form.name.trim(), relationship: form.relationship.trim(), description: form.description.trim() || null } });
      if (portrait) {
        const body = new FormData();
        body.append("image", portrait);
        await api(`/family/${member.id}/image`, "PUT", { form: body });
      }
    });
    if (ok) onClose();
  }

  return (
    <>
      <PageHead title={member ? t("editNamed", { name: member.name }) : t("addAPerson")} text={t("portraitHint")} />
      <div className="two-col">
        <form className="card stack" onSubmit={save}>
          <div className="form-grid">
            <label className="field"><span>{t("name")}</span><input className="input" required maxLength={120} value={form.name} onChange={set("name")} /></label>
            <label className="field"><span>{t("relationship")}</span><input className="input" required maxLength={120} placeholder={t("relationshipExample")} value={form.relationship} onChange={set("relationship")} /></label>
          </div>
          <label className="field"><span>{t("shortDescriptionOptional")}</span><textarea rows={3} maxLength={2000} placeholder={t("descriptionExample")} value={form.description} onChange={set("description")} /></label>
          <label className="field">
            <span>{member ? t("replacePortraitOptional") : t("portrait")}</span>
            <input className="input" type="file" accept="image/*" required={!member} onChange={(e) => pick(e.target.files?.[0] ?? null)} />
          </label>
          <ErrorAlert error={action.error} />
          <div className="row">
            <button className="btn btn-primary" disabled={action.busy}>{member ? t("saveChanges") : t("addPerson")}</button>
            <button type="button" className="btn" onClick={onClose}>{t("cancel")}</button>
          </div>
        </form>
        <aside className="card stack preview-card" aria-label={t("tabletPreview")}>
          <p className="eyebrow">{t("tabletPreview")}</p>
          {preview ? <img src={preview} alt="" /> : <p className="note">{t("portraitPreviewHint")}</p>}
          <h2>{form.name || t("name")}</h2>
          <p style={{ color: "var(--teal)", fontWeight: 700 }}>{form.relationship}</p>
          {form.description && <p>{form.description}</p>}
        </aside>
      </div>
    </>
  );
}
