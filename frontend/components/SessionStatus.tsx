"use client";

import { useSession } from "@/lib/session";

/** Shown instead of private content while the session is unknown or unreachable. */
export function SessionStatus() {
  const { session, refresh } = useSession();
  if (session.status === "error") {
    return (
      <div className="center" role="alert">
        <h2>We can&apos;t reach StoryKeeper right now</h2>
        <p className="muted">Check the connection, then try again.</p>
        <button className="btn btn-primary btn-large" onClick={() => void refresh()}>Try again</button>
      </div>
    );
  }
  return <div className="center muted" aria-live="polite">Loading…</div>;
}
