"use client";

import { ClipboardList, FileText, LayoutDashboard, PenTool } from "lucide-react";
import Link from "next/link";

const stages = [
  { id: "overview", label: "Overview", path: "", icon: LayoutDashboard },
  { id: "drawing", label: "Design", path: "/drawing", icon: PenTool },
  { id: "boq", label: "Quantities & costing", path: "/boq", icon: ClipboardList },
  { id: "proposal", label: "Covering letter", path: "/covering-letter", icon: FileText },
] as const;

export function ProjectStageNav({ projectId, projectName, active }: { projectId: string; projectName?: string; active: "overview" | "drawing" | "boq" | "proposal" }) {
  return <nav aria-label={projectName ? `${projectName} stages` : "Project stages"} className="mb-6 flex gap-1 overflow-x-auto border-b border-slate-200">{stages.map(({ id, label, path, icon: Icon }) => <Link key={id} href={`/projects/${projectId}${path}`} aria-current={active === id ? "page" : undefined} className={`flex min-h-12 shrink-0 items-center gap-2 border-b-2 px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-teal-600 sm:px-4 sm:text-sm ${active === id ? "border-teal-700 text-teal-800" : "border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-800"}`}><Icon size={16} strokeWidth={1.7} />{label}</Link>)}</nav>;
}

export default ProjectStageNav;
