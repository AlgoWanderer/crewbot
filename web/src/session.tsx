import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import type { UserDTO } from "@crewbot/shared";
import { api, ApiError, type AuthConfig } from "./api.ts";

interface SessionState {
  user: UserDTO | null;
  config: AuthConfig | null;
  loading: boolean;
  refresh: () => Promise<void>;
  setUser: (u: UserDTO | null) => void;
}

const Ctx = createContext<SessionState | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<UserDTO | null>(null);
  const [config, setConfig] = useState<AuthConfig | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      setUser(await api.me());
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 401)) console.error(e);
      setUser(null);
    }
  }, []);

  useEffect(() => {
    Promise.all([refresh(), api.authConfig().then(setConfig).catch(() => setConfig(null))]).finally(() =>
      setLoading(false),
    );
  }, [refresh]);

  return <Ctx.Provider value={{ user, config, loading, refresh, setUser }}>{children}</Ctx.Provider>;
}

export function useSession(): SessionState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useSession outside SessionProvider");
  return v;
}
