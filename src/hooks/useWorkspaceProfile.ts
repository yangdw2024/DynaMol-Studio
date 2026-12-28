import { useCallback, useState } from "react";

export type WorkspaceProfile = "standard" | "opv_ecosystem";

const STORAGE_KEY = "dynamol_studio_workspace_profile";

export function normalizeWorkspaceProfile(raw: string | null | undefined): WorkspaceProfile {
  return raw === "opv_ecosystem" ? "opv_ecosystem" : "standard";
}

export function loadWorkspaceProfile(): WorkspaceProfile {
  try {
    if (typeof localStorage === "undefined") return "standard";
    return normalizeWorkspaceProfile(localStorage.getItem(STORAGE_KEY));
  } catch {
    return "standard";
  }
}

export function saveWorkspaceProfile(profile: WorkspaceProfile): void {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(STORAGE_KEY, profile);
    }
  } catch {
    /* ignore storage errors */
  }
}

export function useWorkspaceProfile() {
  const [profile, setProfileState] = useState<WorkspaceProfile>(() => loadWorkspaceProfile());

  const setProfile = useCallback((next: WorkspaceProfile) => {
    setProfileState(next);
    saveWorkspaceProfile(next);
  }, []);

  const toggleProfile = useCallback(() => {
    setProfileState((prev) => {
      const next: WorkspaceProfile = prev === "standard" ? "opv_ecosystem" : "standard";
      saveWorkspaceProfile(next);
      return next;
    });
  }, []);

  return {
    profile,
    isOpvEcosystem: profile === "opv_ecosystem",
    setProfile,
    toggleProfile,
  };
}
