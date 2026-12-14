"use client";

import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api, ApiError, recoverSession, setSignedOutHandler, type Identity, type Role } from "./api.ts";

type Session =
  | { status: "loading" }
  | { status: "signedOut" }
  | { status: "error" } // server or network failure: keep private UI hidden, offer retry
  | { status: "signedIn"; identity: Identity };

interface SessionValue {
  session: Session;
  refresh: () => Promise<void>;
  signedIn: (identity: Identity) => void;
  signOut: () => Promise<void>;
}

const SessionContext = createContext<SessionValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session>({ status: "loading" });
  const router = useRouter();

  const refresh = useCallback(
    () =>
      api<Identity>("/auth/me").then(
        (identity) => setSession({ status: "signedIn", identity }),
        // A 401 already ran recovery, which sets signedOut through the handler below.
        (error) => { if (!(error instanceof ApiError && error.status === 401)) setSession({ status: "error" }); },
      ),
    [],
  );

  useEffect(() => {
    setSignedOutHandler(() => {
      setSession({ status: "signedOut" });
      router.replace("/");
    });
    void refresh();
  }, [refresh, router]);

  const value: SessionValue = {
    session,
    refresh,
    signedIn: (identity) => setSession({ status: "signedIn", identity }),
    signOut: recoverSession,
  };
  return <SessionContext value={value}>{children}</SessionContext>;
}

export function useSession(): SessionValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error("useSession outside SessionProvider");
  return value;
}

/** Identity for a page that requires one of `roles`; redirects otherwise and renders nothing private until known. */
export function useRequiredIdentity(roles: Role[]): Identity | null {
  const { session } = useSession();
  const router = useRouter();
  const identity = session.status === "signedIn" ? session.identity : null;
  const allowed = identity !== null && roles.includes(identity.role);

  useEffect(() => {
    if (session.status === "signedOut") router.replace("/");
    else if (identity && !allowed) router.replace(identity.role === "ADMIN" ? "/admin" : "/tablet");
  }, [session.status, identity, allowed, router]);

  return allowed ? identity : null;
}
