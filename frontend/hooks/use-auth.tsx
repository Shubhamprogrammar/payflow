"use client";

import type { AuthSession, User } from "@/types/api";
import { useQueryClient } from "@tanstack/react-query";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { onSessionChange, refreshSession, setSession } from "@/lib/http";
import { authApi } from "@/services/auth";

type AuthState =
  | { readonly status: "loading"; readonly user: null }
  | { readonly status: "anonymous"; readonly user: null }
  | { readonly status: "signed-in"; readonly user: User };

interface AuthContextValue {
  readonly state: AuthState;
  readonly user: User | null;
  readonly login: (email: string, password: string) => Promise<User>;
  readonly register: (body: { email: string; password: string; name: string }) => Promise<User>;
  readonly logout: () => Promise<void>;
  // after a password change or role change
  readonly adopt: (session: AuthSession) => void;
  readonly reloadUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: "loading", user: null });
  const queryClient = useQueryClient();

  useEffect(() => {
    const stop = onSessionChange((session) =>
      setState(
        session ? { status: "signed-in", user: session.user } : { status: "anonymous", user: null },
      ),
    );
    // the refresh cookie survives a reload; the access token does not
    void refreshSession();
    return () => {
      stop();
    };
  }, []);

  const adopt = useCallback((session: AuthSession) => setSession(session), []);

  const login = useCallback(async (email: string, password: string) => {
    const session = await authApi.login({ email, password });
    setSession(session);
    return session.user;
  }, []);

  const register = useCallback(async (body: { email: string; password: string; name: string }) => {
    const session = await authApi.register(body);
    setSession(session);
    return session.user;
  }, []);

  const logout = useCallback(async () => {
    await authApi.logout().catch(() => undefined);
    setSession(null);
    queryClient.clear();
  }, [queryClient]);

  const reloadUser = useCallback(async () => {
    const user = await authApi.me();
    setState({ status: "signed-in", user });
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({ state, user: state.user, login, register, logout, adopt, reloadUser }),
    [state, login, register, logout, adopt, reloadUser],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used inside <AuthProvider>");
  return context;
};
