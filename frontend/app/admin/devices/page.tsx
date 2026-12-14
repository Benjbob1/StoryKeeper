"use client";

import { useCallback, useEffect, useState } from "react";
import { api, errorMessage, type Device, type LinkCode } from "@/lib/api";

const time = (iso: string) => new Date(iso).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });

export default function DevicesPage() {
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [code, setCode] = useState<LinkCode | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => api<Device[]>("/devices").then(setDevices, (e) => setError(errorMessage(e))), []);
  useEffect(() => void load(), [load]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(errorMessage(e));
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
        <p className="eyebrow">Your family space</p>
        <h1>Tablets</h1>
        <p className="muted">Connect the tablet once with a code. It stays signed in until you disconnect it here.</p>
      </div>
      {error && <p className="alert" role="alert">{error}</p>}

      <section className="card stack">
        <h2>Connect a tablet</h2>
        {code ? (
          <div className="stack" aria-live="polite">
            <p>On the tablet, choose <strong>Set up this tablet</strong> and enter:</p>
            <p className="pair-code">{code.code}</p>
            <p className="muted">Works once, until {time(code.expiresAt)}.</p>
            <div><button className="btn" onClick={createCode} disabled={busy}>Create a new code</button></div>
          </div>
        ) : (
          <div><button className="btn btn-primary" onClick={createCode} disabled={busy}>Create pairing code</button></div>
        )}
      </section>

      <section className="card stack">
        <h2>Connected tablets</h2>
        {devices === null ? (
          <p className="muted">Loading…</p>
        ) : devices.length === 0 ? (
          <p className="muted">No tablets yet. Create a pairing code above to connect one.</p>
        ) : (
          <table className="table">
            <thead><tr><th>Name</th><th>Connected</th><th>Status</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {devices.map((device) => (
                <tr key={device.id}>
                  <td>{device.name}</td>
                  <td>{time(device.createdAt)}</td>
                  <td>{device.revokedAt
                    ? <span className="badge badge-off">Disconnected {time(device.revokedAt)}</span>
                    : <span className="badge">Active</span>}</td>
                  <td style={{ textAlign: "right" }}>
                    {!device.revokedAt && (confirming === device.id ? (
                      <span className="row" style={{ justifyContent: "flex-end" }}>
                        <button className="btn btn-danger" onClick={() => void revoke(device.id)} disabled={busy}>Yes, disconnect</button>
                        <button className="btn" onClick={() => setConfirming(null)}>Cancel</button>
                      </span>
                    ) : (
                      <button className="btn btn-danger" onClick={() => setConfirming(device.id)}>Disconnect</button>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}
