"use client";

import { LogOut } from "lucide-react";
import { signOut } from "next-auth/react";
import { useState } from "react";

import { useOrganization } from "@/lib/organization-context";

export function SignOutButton() {
  const { beginSignOut, cancelSignOut } = useOrganization();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const handleSignOut = async () => {
    setPending(true);
    setError(false);
    if (!beginSignOut()) { setPending(false); return; }
    // Clear all auth-related cookies and redirect to landing page
    try { await signOut({
      callbackUrl: "/",
      redirect: true,
    }); } catch { cancelSignOut(); setPending(false); setError(true); }
  };

  return (
    <button
      onClick={handleSignOut}
      disabled={pending}
      aria-label={error ? "Sign out failed. Try again" : pending ? "Signing out" : "Sign out"}
      title={error ? "Sign out failed. Try again" : undefined}
      className="inline-flex min-h-9 items-center gap-2 rounded-lg px-2 text-xs font-medium text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
    >
      <LogOut size={15} /><span className="hidden sm:inline">{pending ? "Signing out…" : error ? "Try sign out again" : "Sign out"}</span>
    </button>
  );
}
