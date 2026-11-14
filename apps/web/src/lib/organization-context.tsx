"use client";

import { useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";

interface OrganizationContextType {
  organizationId: string | null;
  isHydrated: boolean;
  isSigningOut: boolean;
  beginSignOut: () => boolean;
  cancelSignOut: () => void;
  setOrganizationId: (id: string | null) => boolean;
}

const OrganizationContext = createContext<OrganizationContextType | undefined>(undefined);
const STORAGE_KEY = "provacx-organization-id";
let selectedOrganizationId: string | null = null;

function readStoredOrganization() {
  try { return window.localStorage.getItem(STORAGE_KEY); }
  catch { return selectedOrganizationId; }
}

export function OrganizationProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [organizationId, setOrganizationIdState] = useState<string | null>(null);
  const [isHydrated, setHydrated] = useState(false);
  const [isSigningOut, setSigningOut] = useState(false);
  const setOrganizationId = useCallback((id: string | null) => {
    if (id !== selectedOrganizationId && selectedOrganizationId && !window.dispatchEvent(new Event("provacx:before-workspace-change", { cancelable: true }))) return false;
    if (id !== selectedOrganizationId) {
      const filters = { predicate: (query: { queryKey: readonly unknown[] }) => {
        const path = query.queryKey[0];
        return Array.isArray(path) && ["project", "drawing", "boq", "pricing", "proposal", "organization"].includes(String(path[0]));
      } };
      void queryClient.cancelQueries(filters);
      queryClient.removeQueries(filters);
    }
    selectedOrganizationId = id;
    try {
      if (id) window.localStorage.setItem(STORAGE_KEY, id);
      else window.localStorage.removeItem(STORAGE_KEY);
    } catch { /* Selection still works when browser storage is unavailable. */ }
    setOrganizationIdState(id);
    return true;
  }, [queryClient]);
  useEffect(() => {
    setOrganizationId(readStoredOrganization());
    setHydrated(true);
    const synchronize = (event: StorageEvent) => {
      if (event.key === STORAGE_KEY) setOrganizationId(event.newValue);
    };
    window.addEventListener("storage", synchronize);
    return () => window.removeEventListener("storage", synchronize);
  }, [setOrganizationId]);
  return <OrganizationContext.Provider value={{ organizationId, setOrganizationId, isHydrated, isSigningOut, beginSignOut: () => { if (!setOrganizationId(null)) return false; setSigningOut(true); return true; }, cancelSignOut: () => setSigningOut(false) }}>{children}</OrganizationContext.Provider>;
}

export function useOrganization() {
  const context = useContext(OrganizationContext);
  if (!context) throw new Error("useOrganization must be used within an OrganizationProvider");
  return context;
}

export function getOrganizationId(): string | null {
  if (typeof window === "undefined") return null;
  return selectedOrganizationId ?? readStoredOrganization();
}
