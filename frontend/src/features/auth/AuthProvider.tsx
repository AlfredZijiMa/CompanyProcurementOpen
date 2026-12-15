import { createContext, useContext, useState, useEffect, useCallback, type ReactNode } from "react";
import { api, ensureCsrf, setCsrfToken } from "../../api/client";
import type { Envelope, User } from "../../types";

interface AuthState {
  user: User | null;
  loading: boolean;
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  can: (permission: string) => boolean;
  refresh: () => Promise<void>;
}
const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    const expired = () => {
      setUser(null);
      setCsrfToken("");
    };
    window.addEventListener("session-expired", expired);
    void ensureCsrf()
      .then(() => api.get<Envelope<User | null>>("/auth/me?optional=1"))
      .then((r) => setUser(r.data.data))
      .catch(() => setUser(null))
      .finally(() => setLoading(false));
    return () => window.removeEventListener("session-expired", expired);
  }, []);
  const login = useCallback(async (username: string, password: string) => {
    setCsrfToken("");
    const response = await api.post<Envelope<{ user: User; csrf_token: string }>>("/auth/login", {
      username,
      password,
    });
    setCsrfToken(response.data.data.csrf_token);
    setUser(response.data.data.user);
  }, []);
  const logout = useCallback(async () => {
    await api.post("/auth/logout");
    setCsrfToken("");
    setUser(null);
  }, []);
  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        login,
        logout,
        refresh: async () => {
          const response = await api.get<Envelope<User>>("/auth/me");
          setUser(response.data.data);
        },
        can: (permission) => !!user?.permissions.includes(permission),
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}
export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("AuthProvider is required");
  return context;
}
