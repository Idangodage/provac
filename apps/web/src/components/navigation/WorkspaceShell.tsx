"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { AlertCircle, ChevronRight, Menu, RefreshCw, Wind, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";


import AppRibbon from "./AppRibbon";
import { SignOutButton } from "./SignOutButton";

import { useWorkspaceOrganization } from "@/lib/use-workspace-organization";

export function WorkspaceShell({ children, user }: { children: ReactNode; user: { name?: string | null; email?: string | null } }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const pathname = usePathname();
  const workspace = useWorkspaceOrganization();
  const section = pathname.startsWith("/settings") ? "Settings" : pathname.includes("/pricing") ? "Rate library" : pathname.startsWith("/onboarding") ? "Workspace setup" : "Projects";
  const initials = (user.name || user.email || "PX").split(/[\s@]+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();

  return (
    <div className="workspace-shell min-h-dvh bg-[#f5f7f8] text-slate-800">
      <a href="#workspace-content" className="sr-only fixed left-4 top-4 z-[100] rounded-lg bg-white px-4 py-3 text-teal-800 shadow-lg focus:not-sr-only">Skip to content</a>
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-[236px] lg:block"><AppRibbon /></aside>
      <div className="min-w-0 lg:pl-[236px]">
        <header className="flex h-[72px] items-center justify-between gap-3 border-b border-slate-200/80 bg-white/95 px-4 sm:px-7 lg:px-10">
          <div className="flex min-w-0 items-center gap-3">
            <Dialog.Root open={menuOpen} onOpenChange={setMenuOpen}>
              <Dialog.Trigger asChild><button type="button" aria-label="Open workspace navigation" className="workspace-icon-button lg:hidden"><Menu size={20} /></button></Dialog.Trigger>
              <Dialog.Portal>
                <Dialog.Overlay className="fixed inset-0 z-[80] bg-slate-950/50 backdrop-blur-sm" />
                <Dialog.Content className="fixed inset-y-0 left-0 z-[90] w-[min(300px,85vw)] bg-[#101f2c] shadow-2xl">
                  <Dialog.Title className="sr-only">Workspace navigation</Dialog.Title>
                  <Dialog.Description className="sr-only">Choose a workspace or navigate to your projects and settings.</Dialog.Description>
                  <Dialog.Close asChild><button className="absolute right-3 top-6 rounded-md p-2 text-slate-400 hover:text-white focus-visible:ring-2 focus-visible:ring-teal-300" aria-label="Close navigation"><X size={18} /></button></Dialog.Close>
                  <AppRibbon onNavigate={() => setMenuOpen(false)} />
                </Dialog.Content>
              </Dialog.Portal>
            </Dialog.Root>
            <Wind className="hidden text-teal-700 sm:block lg:hidden" size={22} />
            <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-2 text-xs sm:text-sm"><span className="hidden text-slate-400 sm:inline">Workspace</span><ChevronRight size={13} className="hidden shrink-0 text-slate-300 sm:block" /><span className="truncate font-medium text-slate-700">{section}</span></nav>
          </div>
          <div className="flex shrink-0 items-center gap-3 sm:gap-5">
            <Link href="/settings" aria-label="Account settings" className="flex items-center gap-2.5 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600">
              <span className="flex h-8 w-8 items-center justify-center rounded-full border border-teal-100 bg-teal-50 text-[11px] font-semibold text-teal-800">{initials}</span>
              <span className="hidden max-w-[180px] truncate text-xs font-medium text-slate-600 sm:block">{user.name || user.email}</span>
            </Link>
            <span className="h-5 w-px bg-slate-200" /><SignOutButton />
          </div>
        </header>
        <main id="workspace-content" tabIndex={-1} className="min-w-0 px-4 pb-10 pt-7 outline-none sm:px-7 lg:px-10 lg:pt-9">
          {workspace.error && workspace.organization && <div role="status" className="mb-5 flex flex-wrap items-center gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900"><AlertCircle size={16} /><span>Workspace details couldn’t refresh. Your current work is still open.</span><button className="ml-auto font-semibold underline underline-offset-2" onClick={() => void workspace.refetch()}>Retry</button></div>}
          {workspace.error && !workspace.organization ? <div role="alert" className="workspace-panel mx-auto max-w-xl p-8"><AlertCircle className="mb-4 text-rose-600" size={26} /><h1 className="text-xl font-semibold">Your workspace couldn’t load</h1><p className="mt-2 text-sm text-slate-500">Check your connection and try again. Your saved projects haven’t changed.</p><button className="workspace-button-secondary mt-5" onClick={() => void workspace.refetch()}><RefreshCw size={15} /> Try again</button></div> : <div key={workspace.organizationId ?? "no-workspace"}>{children}</div>}
        </main>
      </div>
    </div>
  );
}
