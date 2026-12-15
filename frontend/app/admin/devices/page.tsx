"use client";

import { useCallback, useEffect, useState } from "react";
import { api, errorMessage, type Device, type LinkCode } from "@/lib/api";
import { dateTime } from "@/lib/format";
import { useLocale } from "@/lib/locale";

export default function DevicesPage() {
  const { locale, t } = useLocale();
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [code, setCode] = useState<LinkCode | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [failure, setFailure] = useState<{ cause: unknown } | null>(null);
  const [busy, setBusy] = useState(false);
  const error = failure && errorMessage(failure.cause, locale);

  const load = useCallback(() => api<Device[]>("/devices").then(setDevices, (cause) => setFailure({ cause })), []);
  useEffect(() => void load(), [load]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setFailure(null);
    try {
      await action();
    } catch (cause) {
      setFailure({ cause });
    } finally {
      setBusy(false);
    }
  }

  const createCode = () => run(async () => setCode(await api<LinkCode>("/auth/link-codes", "POST")));
  const revoke = (id: string) => run(async () => {
    await api(`/devices/${id}`, "DELETE");
    setConfirming(null);
    await load();
  });

  return (
    <>
      <div className="stack" style={{ gap: 8 }}>
        <p className="eyebrow">{t("familySpace")}</p>
        <h1>{t("tablets")}</h1>
        <p className="muted">{t("devicesIntro")}</p>
      </div>
      {error && <p className="alert" role="alert">{error}</p>}

      <section className="card stack">
        <h2>{t("connectTablet")}</h2>
        {code ? (
          <div className="stack" aria-live="polite">
            <p>{t("pairingInstructions", { setup: t("setUpTablet") })}</p>
            <p className="pair-code">{code.code}</p>
            <p className="muted">{t("codeExpiration", { time: dateTime(code.expiresAt, locale) })}</p>
            <div><button className="btn" onClick={createCode} disabled={busy}>{t("newCode")}</button></div>
          </div>
        ) : (
          <div><button className="btn btn-primary" onClick={createCode} disabled={busy}>{t("createCode")}</button></div>
        )}
      </section>

      <section className="card stack">
        <h2>{t("connectedTablets")}</h2>
        {devices === null ? (
          <p className="muted">{t("loading")}</p>
        ) : devices.length === 0 ? (
          <p className="muted">{t("noTablets")}</p>
        ) : (
          <div className="table-scroll" role="region" aria-label={t("connectedTablets")} tabIndex={0}>
            <table className="table">
              <thead><tr><th>{t("name")}</th><th>{t("connected")}</th><th>{t("status")}</th><th><span className="sr-only">{t("actions")}</span></th></tr></thead>
              <tbody>
                {devices.map((device) => (
                  <tr key={device.id}>
                    <td>{device.name}</td>
                    <td>{dateTime(device.createdAt, locale)}</td>
                    <td>{device.revokedAt
                      ? <span className="badge badge-off">{t("disconnectedAt", { time: dateTime(device.revokedAt, locale) })}</span>
                      : <span className="badge">{t("active")}</span>}</td>
                    <td style={{ textAlign: "right" }}>
                      {!device.revokedAt && (confirming === device.id ? (
                        <span className="row" style={{ justifyContent: "flex-end" }}>
                          <button className="btn btn-danger" onClick={() => void revoke(device.id)} disabled={busy}>{t("confirmDisconnect")}</button>
                          <button className="btn" onClick={() => setConfirming(null)}>{t("cancel")}</button>
                        </span>
                      ) : (
                        <button className="btn btn-danger" onClick={() => setConfirming(device.id)}>{t("disconnect")}</button>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
