"use client";

import { useState } from "react";
import { ConfirmButton, ErrorAlert, PageHead } from "@/components/Admin";
import { Icon } from "@/components/Logo";
import { api, type FamilyMember } from "@/lib/api";
import { fresh } from "@/lib/format";
import { useAction, useApi } from "@/lib/useApi";

export default function FamilyPage() {
  const family = useApi<FamilyMember[]>("/family");
  const [editing, setEditing] = useState<FamilyMember | "new" | null>(null);
  const action = useAction();

  if (editing) return <PersonForm member={editing === "new" ? null : editing} onClose={() => { setEditing(null); family.reload(); }} />;

  return (
    <>
      <PageHead title="Family members" text="Familiar faces for the Family page and Memory training.">
        <button className="btn btn-primary" onClick={() => setEditing("new")}><Icon name="plus" size={18} /> Add person</button>
      </PageHead>
      <ErrorAlert error={family.error || action.error} />
      {family.loading ? <p className="muted">Loading…</p> : family.data && (
        <>
          <h2>{family.data.length} familiar face{family.data.length === 1 ? "" : "s"}</h2>
          {family.data.length < 4 && <p className="note">Memory training needs at least four people with different names.</p>}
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
                  <button className="btn" onClick={() => setEditing(member)}>Edit details</button>
                  <ConfirmButton label="Delete" confirmLabel="Yes, delete" busy={action.busy}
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
      <PageHead title={member ? `Edit ${member.name}` : "Add a person"} text="A clear, recent portrait works best for Memory training." />
      <div className="two-col">
        <form className="card stack" onSubmit={save}>
          <div className="form-grid">
            <label className="field"><span>Name</span><input className="input" required maxLength={120} value={form.name} onChange={set("name")} /></label>
            <label className="field"><span>Relationship</span><input className="input" required maxLength={120} placeholder="e.g. Daughter" value={form.relationship} onChange={set("relationship")} /></label>
          </div>
          <label className="field"><span>Short description (optional)</span><textarea rows={3} maxLength={2000} placeholder="e.g. Loves gardening and Sunday walks." value={form.description} onChange={set("description")} /></label>
          <label className="field">
            <span>{member ? "Replace portrait (optional)" : "Portrait"}</span>
            <input className="input" type="file" accept="image/*" required={!member} onChange={(e) => pick(e.target.files?.[0] ?? null)} />
          </label>
          <ErrorAlert error={action.error} />
          <div className="row">
            <button className="btn btn-primary" disabled={action.busy}>{member ? "Save changes" : "Add person"}</button>
            <button type="button" className="btn" onClick={onClose}>Cancel</button>
          </div>
        </form>
        <aside className="card stack preview-card" aria-label="Tablet preview">
          <p className="eyebrow">Tablet preview</p>
          {preview ? <img src={preview} alt="" /> : <p className="note">Choose a portrait to see it here.</p>}
          <h2>{form.name || "Name"}</h2>
          <p style={{ color: "var(--teal)", fontWeight: 700 }}>{form.relationship}</p>
          {form.description && <p>{form.description}</p>}
        </aside>
      </div>
    </>
  );
}
