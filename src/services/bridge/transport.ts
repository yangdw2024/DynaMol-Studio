/**
 * Unified transport layer for DynaMol-Studio frontend bridge:
 * - Tauri v2 desktop IPC (`invoke_studio_rpc_cmd` -> `gmx_core::rpc::dispatch_studio_rpc`)
 * - Headless web daemon (`POST /api/invoke` -> `gmx_core::rpc::dispatch_studio_rpc`)
 * - Identical RPC contract across Desktop and Headless Web Daemon (zero drift)
 */

import { invoke } from "@tauri-apps/api/core";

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
    (typeof sessionStorage !== "undefined" ? sessionStorage.getItem(DAEMON_TOKEN_STORAGE_KEY) : null) ||
    (typeof localStorage !== "undefined" ? localStorage.getItem(DAEMON_TOKEN_STORAGE_KEY) : null);
  const headers: Record<string, string> = { ...extra };
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }
  return headers;
}

export async function invokeDaemonRpc<T>(
  cmd: string,
  args: Record<string, unknown> = {}
): Promise<T> {
  const res = await fetch("/api/invoke", {
    method: "POST",
    headers: buildDaemonAuthHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ cmd, args }),
  });
  const payload = (await res.json()) as { ok?: boolean; data?: T; error?: string };
  if (!res.ok || !payload.ok) {
    throw new Error(payload.error || `Headless daemon RPC failed (${res.status})`);
  }
  return payload.data as T;
}

/**
 * Invoke any unified `gmx_core::rpc` command across Tauri Desktop or Headless Daemon.
 * Throws if neither native backend is available.
 */
export async function invokeStudioRpc<T>(
  cmd: string,
  args: Record<string, unknown> = {}
): Promise<T> {
  if (isTauriRuntime()) {
    return invoke<T>("invoke_studio_rpc_cmd", { cmd, args });
  }
  if (await isHeadlessDaemonAvailable()) {
    return invokeDaemonRpc<T>(cmd, args);
  }
  throw new Error(`No native backend available for RPC command: ${cmd}`);
}

/**
 * Invoke a unified RPC command when a native backend (Tauri or Daemon) is present,
 * or invoke `previewFallback` cleanly in Browser Preview mode.
 */
export async function invokeOrPreview<T>(
  cmd: string,
  args: Record<string, unknown>,
  previewFallback: () => T | Promise<T>
): Promise<T> {
  if (isTauriRuntime()) {
    return invoke<T>("invoke_studio_rpc_cmd", { cmd, args });
  }
  if (await isHeadlessDaemonAvailable()) {
    return invokeDaemonRpc<T>(cmd, args);
  }
  return previewFallback();
}

/** Native Tauri-only command invocation (dialogs & raw binary IPC response). */
export function invokeTauriNative<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  return invoke<T>(cmd, args);
}
