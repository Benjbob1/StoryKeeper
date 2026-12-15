"use client";

import { useState } from "react";
import { ListState } from "@/components/Pager";
import type { FamilyMember } from "@/lib/api";
import { makeQuestion, type Question } from "@/lib/training";
import { fresh } from "@/lib/format";
import { useApi } from "@/lib/useApi";
import { useLocale } from "@/lib/locale";

export default function TrainingPage() {
  const { t } = useLocale();
  const family = useApi<FamilyMember[]>("/family");
  const [question, setQuestion] = useState<{ source: FamilyMember[]; value: Question<FamilyMember> | null } | null>(null);
  const [picked, setPicked] = useState<string | null>(null); // a chosen name, or "" for "Show me"

  const members = family.data;
  // Build the first question once the family list arrives (derived during render, no effect needed).
  const current = members && question?.source !== members ? { source: members, value: makeQuestion(members) } : question;
  if (current !== question) setQuestion(current);

  if (!members || !current?.value) {
    return (
      <>
        <h1>{t("training")}</h1>
        <ListState loading={family.loading} error={family.error} empty={!!members}
          emptyText={t("trainingMinTablet")} />
      </>
    );
  }

  const { answer, choices } = current.value;
  const next = () => {
    setQuestion({ source: members, value: makeQuestion(members, answer.id) });
    setPicked(null);
  };
  const feedback = picked === null
    ? t("trainingTakeTime")
    : picked === answer.name.trim()
      ? t("trainingCorrect", { name: answer.name })
      : t("trainingAnswer", { name: answer.name, relationship: answer.relationship });

  return (
    <>
      <h1>{t("training")}</h1>
      <p className="center" style={{ minHeight: 0, fontSize: "1.25rem" }}>{t("trainingQuestion")}</p>
      <div className="portrait"><img src={fresh(answer.imageUrl, answer.updatedAt)} alt={t("trainingPortrait")} /></div>
      <div className="choices">
        {choices.map((name) => (
          <button key={name} className="btn btn-large choice" aria-pressed={picked === name} onClick={() => setPicked(name)}>{name}</button>
        ))}
        <button className="btn btn-large choice" aria-pressed={picked === ""} onClick={() => setPicked("")}>{t("showMe")}</button>
      </div>
      <div className="note spread">
        <p aria-live="polite" style={{ fontSize: "1.15rem" }}>{feedback}</p>
        <button className="btn btn-primary btn-large" onClick={next}>{t("nextPhoto")}</button>
      </div>
    </>
  );
}
