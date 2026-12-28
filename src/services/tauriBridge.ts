/**
 * Barrel re-export for the modularized DynaMol-Studio backend bridge (`src/services/bridge/*`).
 * Keeps all UI imports 100% stable while enforcing clean per-domain boundaries (< 500 lines/file)
 * and unified `gmx_core::rpc` dispatch across Tauri v2 Desktop and Headless Web Daemon.
 */

export * from "./bridge/transport";
export * from "./bridge/workspace";
export * from "./bridge/visualization";
export * from "./bridge/simulation";
export * from "./bridge/remoteAndAi";
export * from "./bridge/ecosystem";
