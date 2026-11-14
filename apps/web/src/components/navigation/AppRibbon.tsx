"use client";

import { ArrowUpRight, BookOpen, Building2, FolderKanban, Plus, Settings2, Wind } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useId } from "react";

import { useWorkspaceOrganization } from "@/lib/use-workspace-organization";

const items = [
  { label: "Projects", href: "/dashboard", icon: FolderKanban },
  { label: "Rate library", href: "/dashboard/pricing", icon: BookOpen },
  { label: "Workspace settings", href: "/settings", icon: Settings2 },
];

export default function AppRibbon({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const router = useRouter();
  const workspace = useWorkspaceOrganization();
  const workspaceSelectorId = useId();
  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto bg-[#101f2c] text-slate-300">
      <Link href="/dashboard" onClick={onNavigate} className="flex h-20 shrink-0 items-center gap-3 px-6 text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-teal-400">
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-400/15 text-teal-300"><Wind size={23} strokeWidth={1.7} /></span>
        <span className="text-xl font-semibold tracking-tight">Provac<span className="text-teal-300">X</span></span>
      </Link>
      <div className="mx-4 mb-7 rounded-xl border border-white/10 bg-white/[0.035] p-3">
        <label htmlFor={workspaceSelectorId} className="mb-2 flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-400"><Building2 size={13} /> Workspace</label>
        <select id={workspaceSelectorId} value={workspace.organization?.id ?? ""} disabled={workspace.isLoading || !workspace.organizations.length} onChange={(event) => { if (!workspace.setOrganizationId(event.target.value)) return; router.push("/dashboard"); onNavigate?.(); }} className="w-full min-w-0 cursor-pointer rounded-md border-0 bg-[#172936] py-2 pl-2 pr-6 text-sm font-medium text-white outline-none focus-visible:ring-2 focus-visible:ring-teal-400 disabled:cursor-default">
          {!workspace.organization && <option value="">{workspace.isLoading ? "Loading workspaces…" : "No workspace yet"}</option>}
          {workspace.organizations.map((organization) => <option key={organization.id} value={organization.id}>{organization.name}</option>)}
        </select>
        {workspace.organization && <p className="mt-2 px-2 text-[11px] capitalize text-slate-400">{workspace.organization.role.toLowerCase()} access</p>}
      </div>
      <p className="mb-3 px-6 text-[10px] font-semibold uppercase tracking-[0.2em] text-slate-500">Workspace</p>
      <nav aria-label="Workspace navigation" className="space-y-1 px-3">
        {items.map(({ label, href, icon: Icon }) => {
          const active = href === "/dashboard" ? pathname === href || pathname.startsWith("/projects") : pathname === href;
          return <Link key={href} href={href} onClick={onNavigate} aria-current={active ? "page" : undefined} className={`flex min-h-11 items-center gap-3 rounded-lg px-3 text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-400 ${active ? "bg-teal-400/10 text-teal-200" : "text-slate-400 hover:bg-white/5 hover:text-slate-100"}`}><Icon size={18} strokeWidth={1.65} />{label}{active && <span className="ml-auto h-1.5 w-1.5 rounded-full bg-teal-300" />}</Link>;
        })}
      </nav>
      <div className="mt-auto px-5 pb-6 pt-10">
        {workspace.isReady && workspace.organization?.role !== "VIEWER" && <Link href="/projects/new" onClick={onNavigate} className="mb-6 flex min-h-11 items-center justify-center gap-2 rounded-lg bg-teal-500 px-4 text-sm font-semibold text-[#082525] transition-colors hover:bg-teal-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-200"><Plus size={17} /> New project</Link>}
        <Link href="/onboarding/organization" onClick={onNavigate} className="flex items-center justify-between gap-2 border-t border-white/10 pt-4 text-xs text-slate-400 hover:text-white">Create a workspace <ArrowUpRight size={14} /></Link>
        <p className="mt-5 text-[10px] tracking-wide text-slate-500">DESIGN. ESTIMATE. DELIVER.</p>
      </div>
    </div>
  );
}
