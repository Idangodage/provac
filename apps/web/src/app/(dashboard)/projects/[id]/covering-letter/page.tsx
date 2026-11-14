"use client";

import type { BOQCategory, QuotationFormData } from "@provacx/document-editor";
import { AlertCircle, ArrowLeft, FileText, HardDrive, Loader2, RefreshCw } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useSession } from "next-auth/react";
import { useEffect, useState } from "react";

import ProjectStageNav from "@/components/navigation/ProjectStageNav";
import { readBOQDraft } from "@/lib/project-drafts";
import { trpc } from "@/lib/trpc";
import { useWorkspaceOrganization } from "@/lib/use-workspace-organization";

const CoveringLetterEditor = dynamic(() => import("@provacx/document-editor").then((module) => module.CoveringLetterEditor), { ssr: false, loading: () => <DocumentLoading /> });
function DocumentLoading() { return <div role="status" className="flex min-h-80 items-center justify-center gap-3 text-sm text-slate-500"><Loader2 size={19} className="animate-spin text-teal-700" />Preparing your document…</div>; }

interface DocumentSeed {
  projectId: string;
  storageKey: string;
  form: Partial<QuotationFormData>;
  boq: BOQCategory[];
}

export default function CoveringLetterPage() {
  const projectId = useParams().id as string;
  const workspace = useWorkspaceOrganization();
  const session = useSession();
  const query = trpc.project.getById.useQuery({ id: projectId }, { enabled: workspace.isReady && Boolean(projectId), retry: 1, refetchOnWindowFocus: false });
  const project = query.data;
  const userId = session.data?.user?.id;
  const [seed, setSeed] = useState<DocumentSeed | null>(null);

  useEffect(() => {
    if (!project || !userId || !workspace.organizationId || seed?.projectId === projectId) return;
    const local = readBOQDraft(userId, workspace.organizationId, projectId);
    const grouped = new Map<string, BOQCategory>();
    for (const item of project.boqItems) {
      if (!grouped.has(item.category)) grouped.set(item.category, { id: `category-${item.category}`, category: item.category.toLowerCase().replace(/_/g, " "), items: [] });
      grouped.get(item.category)!.items.push({ id: item.id, description: item.description, model: item.specification ?? "", quantity: item.quantity, unit: item.unit, unitPrice: item.unitRate, tax: project.taxRate, total: item.quantity * item.unitRate * (1 + project.taxRate / 100) });
    }
    const boq: BOQCategory[] = (local?.categories ?? [...grouped.values()]).map((category) => ({ id: category.id, category: category.category, items: category.items.map((item) => ({ ...item, total: item.quantity * item.unitPrice * (1 + item.tax / 100) })) }));
    const subtotal = boq.reduce((sum, category) => sum + category.items.reduce((amount, item) => amount + item.quantity * item.unitPrice, 0), 0);
    const taxAmount = boq.reduce((sum, category) => sum + category.items.reduce((amount, item) => amount + item.quantity * item.unitPrice * item.tax / 100, 0), 0);
    setSeed({ projectId, storageKey: `provacx-document-${userId}-${workspace.organizationId}-${projectId}`, boq, form: {
      quotationNumber: `QT-${project.id.slice(-6).toUpperCase()}`,
      quotationDate: new Date().toLocaleDateString(),
      customerName: project.clientName ?? "", contactEmail: project.clientEmail ?? "", contactPhone: project.clientPhone ?? "", contactPerson: "", customerAddress: "",
      projectName: project.name, projectLocation: project.location ?? "", projectArea: "", currency: local?.currency ?? workspace.organization?.currency ?? "USD", taxRate: local?.taxRate ?? project.taxRate,
      subtotal, taxAmount, totalAmount: subtotal + taxAmount, validityDays: project.validityDays, warrantyTerms: `${project.warrantyMonths} months`, deliveryPeriod: "", paymentTerms: project.defaultTerms ?? "",
    } });
  }, [project, projectId, userId, workspace.organizationId, workspace.organization?.currency, seed?.projectId]);

  if ((workspace.error && !workspace.organization) || (query.error && !project)) return <div role="alert" className="workspace-panel mx-auto max-w-xl p-8"><AlertCircle size={25} className="mb-4 text-rose-600" /><h1 className="text-xl font-semibold">This document couldn’t open</h1><p className="workspace-muted mt-2">{query.error?.data?.code === "NOT_FOUND" ? "The project is unavailable in this workspace. Check your workspace selection or return to your projects." : "Check your connection and try again. Your existing local document has not been replaced."}</p><div className="mt-5 flex flex-wrap gap-3"><button className="workspace-button-primary" onClick={() => void query.refetch()}><RefreshCw size={15} /> Try again</button><Link href="/dashboard" className="workspace-button-secondary"><ArrowLeft size={15} /> Projects</Link></div></div>;
  if (!workspace.isReady || !project || !seed || seed.projectId !== projectId) return <DocumentLoading />;

  return <div className="workspace-page">
    <div className="mb-5"><p className="workspace-eyebrow mb-2">Project document</p><div className="flex items-center gap-3"><FileText size={24} strokeWidth={1.6} className="shrink-0 text-teal-700" /><h1 className="truncate text-2xl font-semibold tracking-tight text-slate-900">{project.name}</h1></div></div>
    <ProjectStageNav projectId={projectId} projectName={project.name} active="proposal" />
    {query.error && <div role="status" className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">Project details couldn’t refresh. Your document is still open. <button className="font-semibold underline" onClick={() => void query.refetch()}>Retry</button></div>}
    <div className="workspace-panel overflow-hidden"><div className="flex items-start gap-2.5 border-b border-slate-200 bg-slate-50 px-4 py-3 text-xs leading-relaxed text-slate-500"><HardDrive size={15} className="mt-0.5 shrink-0" /><p>This document is saved on this device for this project. Review quantities, client details and terms before exporting a PDF. Changes here do not update the project’s saved estimate.</p></div><div className="h-[max(680px,calc(100dvh-20rem))] min-w-0"><CoveringLetterEditor key={seed.storageKey} storageKey={seed.storageKey} initialFormData={seed.form} initialBOQData={seed.boq} companyDetails={[workspace.organization?.name, workspace.organization?.address, workspace.organization?.phone].filter(Boolean).join("\n")} readOnly={workspace.organization?.role === "VIEWER"} /></div></div>
  </div>;
}
