import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import {
  api,
  hasSessionHint,
  refreshAccessToken,
  setAccessToken,
  setAuthExpiredHandler,
  setSessionHint,
} from "@/services/api";
import type { AppSettings, User } from "@/types";

interface RegisterInput {
  fullName: string;
  username: string;
  email: string;
  password: string;
  confirmPassword: string;
}

interface RegisterOtpResponse {
  requiresOtp: boolean;
  email: string;
  expiresInSeconds: number;
  cooldownSeconds: number;
  message: string;
}

interface LoginInput {
  identifier: string;
  password: string;
  rememberMe?: boolean;
}

interface AuthContextValue {
  user: User | null;
  settings: AppSettings | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  login: (input: LoginInput) => Promise<void>;
  register: (input: RegisterInput) => Promise<RegisterOtpResponse>;
  verifyRegisterOtp: (input: { email: string; otp: string }) => Promise<void>;
  resendRegisterOtp: (email: string) => Promise<{ cooldownSeconds: number; message: string }>;
  logout: () => Promise<void>;
  refreshSettings: () => Promise<void>;
  setUser: (user: User | null) => void;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const refreshSettings = useCallback(async () => {
    try {
      const res = await api.get("/settings");
      setSettings(res.data?.data || null);
    } catch {
      // Ignore transient settings errors
    }
  }, []);

  useEffect(() => {
    setAuthExpiredHandler(() => {
      setSessionHint(false);
      setUser(null);
      setSettings(null);
    });

    let active = true;
    (async () => {
      // First-time visitors have no session cookie — skip /auth/refresh to avoid a 401 console error & splash delay
      if (!hasSessionHint()) {
        if (active) setIsLoading(false);
        return;
      }

      try {
        const token = await refreshAccessToken();
        if (token && active) {
          const [meRes, settingsRes] = await Promise.all([
            api.get("/auth/me"),
            api.get("/settings").catch(() => null),
          ]);
          if (active) {
            setUser(meRes.data?.data?.user || null);
            setSettings(settingsRes?.data?.data || null);
          }
        }
      } catch {
        if (active) {
          setAccessToken(null);
          setSessionHint(false);
          setUser(null);
        }
      } finally {
        if (active) setIsLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, []);

  const login = useCallback(
    async (input: LoginInput) => {
      const res = await api.post("/auth/login", input);
      const nextToken = res.data?.data?.accessToken;
      const nextUser = res.data?.data?.user;
      setAccessToken(nextToken);
      setSessionHint(true);
      setUser(nextUser);
      await refreshSettings();
    },
    [refreshSettings]
  );

  const register = useCallback(
    async (input: RegisterInput): Promise<RegisterOtpResponse> => {
      const res = await api.post("/auth/register", input);
      const data = res.data?.data || {};
      const requiresOtp = Boolean(data.requiresOtp);

      if (!requiresOtp && data.accessToken && data.user) {
        setAccessToken(data.accessToken);
        setSessionHint(true);
        setUser(data.user);
        await refreshSettings();
      }

      return {
        requiresOtp,
        email: data.email || data.user?.email || input.email,
        expiresInSeconds: data.expiresInSeconds || 600,
        cooldownSeconds: data.cooldownSeconds || 60,
        message: res.data?.message || "Account created successfully!",
      };
    },
    [refreshSettings]
  );

  const verifyRegisterOtp = useCallback(
    async (input: { email: string; otp: string }) => {
      const res = await api.post("/auth/register/verify-otp", input);
      const nextToken = res.data?.data?.accessToken;
      const nextUser = res.data?.data?.user;
      setAccessToken(nextToken);
      setSessionHint(true);
      setUser(nextUser);
      await refreshSettings();
    },
    [refreshSettings]
  );

  const resendRegisterOtp = useCallback(async (email: string) => {
    const res = await api.post("/auth/register/resend-otp", { email });
    return {
      cooldownSeconds: res.data?.data?.cooldownSeconds || 60,
      message: res.data?.message || "A new verification code has been sent.",
    };
  }, []);

  const logout = useCallback(async () => {
    try {
      await api.post("/auth/logout");
    } finally {
      setAccessToken(null);
      setSessionHint(false);
      setUser(null);
      setSettings(null);
    }
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        settings,
        isLoading,
        isAuthenticated: Boolean(user),
        login,
        register,
        verifyRegisterOtp,
        resendRegisterOtp,
        logout,
        refreshSettings,
        setUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
