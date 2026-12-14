"use client";

import { useState } from "react";
import { ListState, Pager } from "@/components/Pager";
import type { FamilyMember } from "@/lib/api";
import { fresh } from "@/lib/format";
import { useApi } from "@/lib/useApi";

const PAGE_SIZE = 2;

export default function FamilyPage() {
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<number | null>(null);
  const family = useApi<FamilyMember[]>("/family");
  const list = family.data ?? [];

  if (open !== null && list[open]) {
    const member = list[open];
    return (
      <>
        <h1>{member.name}</h1>
        <article className="card detail">
          <div className="media-frame"><img src={fresh(member.imageUrl, member.updatedAt)} alt={`Portrait of ${member.name}`} style={{ objectFit: "cover" }} /></div>
          <div className="detail-text">
            <p className="eyebrow">{member.relationship}</p>
            {member.description && <p>{member.description}</p>}
          </div>
        </article>
        <nav className="pager" aria-label="Family">
          <button className="btn btn-large" onClick={() => setOpen(open - 1)} disabled={open === 0}>Previous person</button>
          <button className="btn btn-large" onClick={() => { setPage(Math.floor(open / PAGE_SIZE)); setOpen(null); }}>Back to My Family</button>
          <button className="btn btn-large" onClick={() => setOpen(open + 1)} disabled={open === list.length - 1}>Next person</button>
        </nav>
      </>
    );
  }

  return (
    <>
      <h1>My Family</h1>
      <ListState loading={family.loading} error={family.error} empty={list.length === 0} emptyText="There are no family members yet." />
      {list.length > 0 && (
        <>
          <div className="grid2">
            {list.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map((member, i) => (
              <button key={member.id} className="media-card" onClick={() => setOpen(page * PAGE_SIZE + i)}>
                <img src={fresh(member.thumbnailUrl, member.updatedAt)} alt="" />
                <span className="media-card-label">{member.name}<small>{member.relationship}</small></span>
              </button>
            ))}
          </div>
          <Pager page={page} pages={Math.ceil(list.length / PAGE_SIZE)} onChange={setPage} />
        </>
      )}
    </>
  );
}
