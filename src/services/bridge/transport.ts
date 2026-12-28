/**
 * Core transport layer for DynaMol-Studio frontend bridge:
 * - Tauri v2 desktop IPC detection
 * - Headless web daemon health probe & token auth header builder
 * - Unified JSON-RPC POST helper
 */

export const DAEMON_TOKEN_STORAGE_KEY = "gmx_studio_daemon_token";

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

let cachedDaemonAvailable: boolean | null = null;

export function resetDaemonAvailabilityCache(): void {
  cachedDaemonAvailable = null;
}

export async function isHeadlessDaemonAvailable(): Promise<boolean> {
  if (isTauriRuntime() || typeof window === "undefined") return false;
  if (cachedDaemonAvailable !== null) return cachedDaemonAvailable;
  try {
    const res = await fetch("/api/health", { method: "GET" });
    if (!res.ok) {
      cachedDaemonAvailable = false;
      return false;
    }
    const json = (await res.json()) as { ok?: boolean; mode?: string };
    cachedDaemonAvailable = Boolean(json.ok && json.mode === "headless_daemon");
    return cachedDaemonAvailable;
  } catch {
    cachedDaemonAvailable = false;
    return false;
  }
}

export async function hasNativeBackend(): Promise<boolean> {
  if (isTauriRuntime()) return true;
  return isHeadlessDaemonAvailable();
}

export function buildDaemonAuthHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const token =
    typeof localStorage !== "undefined" ? localStorage.getItem(DAEMON_TOKEN_STORAGE_KEY) : null;
  const headers: Record<string, string> = { ...extra };
  if (token) {
    headers["X-Gmx-Studio-Token"] = token;
  }
  return headers;
}
