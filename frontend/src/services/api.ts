import axios, { type InternalAxiosRequestConfig } from "axios";

function resolveApiBaseUrl(): string {
  const configured = (import.meta.env.VITE_API_URL || "").trim();
  const isRemoteHost =
    typeof window !== "undefined" &&
    !["localhost", "127.0.0.1"].includes(window.location.hostname);

  // Guard against accidentally baking localhost API URLs into a deployed Render/cloud bundle
  if (isRemoteHost) {
    if (!configured || /localhost|127\.0\.0\.1/i.test(configured)) {
      return "/api";
    }
    return configured;
  }

  return configured || (import.meta.env.PROD ? "/api" : "http://localhost:5001/api");
}

export const API_BASE_URL = resolveApiBaseUrl();

// Access token kept strictly in memory (never written to localStorage to reduce XSS exposure).
// Refresh token is kept in an HTTP-only cookie managed by the backend.
// A non-sensitive boolean hint avoids firing a guaranteed-401 /auth/refresh call for first-time visitors.
const SESSION_HINT_KEY = "chatbot_plus_session_hint";
let inMemoryAccessToken: string | null = null;

export function hasSessionHint(): boolean {
  try {
    return typeof window !== "undefined" && localStorage.getItem(SESSION_HINT_KEY) === "1";
  } catch {
    return false;
  }
}

export function setSessionHint(active: boolean) {
  try {
    if (typeof window === "undefined") return;
    if (active) localStorage.setItem(SESSION_HINT_KEY, "1");
    else localStorage.removeItem(SESSION_HINT_KEY);
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function setAccessToken(token: string | null) {
  inMemoryAccessToken = token;
}

export function getAccessToken(): string | null {
  return inMemoryAccessToken;
}

export const api = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
  headers: {
    "Content-Type": "application/json",
  },
});

api.interceptors.request.use((config: InternalAxiosRequestConfig) => {
  if (inMemoryAccessToken && config.headers) {
    config.headers.Authorization = `Bearer ${inMemoryAccessToken}`;
  }
  return config;
});

let refreshPromise: Promise<string | null> | null = null;

export async function refreshAccessToken(): Promise<string | null> {
  if (!refreshPromise) {
    refreshPromise = axios
      .post(`${API_BASE_URL}/auth/refresh`, {}, { withCredentials: true, timeout: 12000 })
      .then((res) => {
        const nextToken = res.data?.data?.accessToken || null;
        setAccessToken(nextToken);
        setSessionHint(Boolean(nextToken));
        return nextToken;
      })
      .catch(() => {
        setAccessToken(null);
        setSessionHint(false);
        return null;
      })
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
}

let onAuthExpired: (() => void) | null = null;
export function setAuthExpiredHandler(fn: () => void) {
  onAuthExpired = fn;
}

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const original = error.config as InternalAxiosRequestConfig & { _retry?: boolean };
    const status = error.response?.status;
    const isAuthRoute =
      original?.url?.includes("/auth/login") ||
      original?.url?.includes("/auth/register") ||
      original?.url?.includes("/auth/refresh");

    if (status === 401 && !original?._retry && !isAuthRoute) {
      original._retry = true;
      const newToken = await refreshAccessToken();
      if (newToken) {
        original.headers.Authorization = `Bearer ${newToken}`;
        return api(original);
      }
      if (onAuthExpired) onAuthExpired();
    }
    return Promise.reject(error);
  }
);
