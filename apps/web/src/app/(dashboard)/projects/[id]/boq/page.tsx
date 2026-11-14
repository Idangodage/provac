"use client";

import type { BOQCategory, BOQData } from "@provacx/boq-engine";
import { AlertCircle, ArrowLeft, Loader2, RefreshCw } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useMemo } from "react";

import ProjectStageNav from "@/components/navigation/ProjectStageNav";
import { trpc } from "@/lib/trpc";
import { useWorkspaceOrganization } from "@/lib/use-workspace-organization";

const BOQEditorWrapper = dynamic<{
  projectId: string;
  projectName?: string;
  initialData?: BOQData;
}>(() => import("@/components/editors/BOQEditorWrapper"), {
  ssr: false,
  loading: () => <EditorLoading />,
});

function EditorLoading() {
  return (
    <div
      role="status"
      className="flex min-h-80 flex-1 items-center justify-center gap-3 text-sm text-slate-500"
    >
      <Loader2 size={19} className="animate-spin text-teal-700" aria-hidden />
      Preparing your estimate…
    </div>
  );
}

export default function BOQPage() {
  const params = useParams();
  const projectId = params.id as string;
  const workspace = useWorkspaceOrganization();
  const projectQuery = trpc.project.getById.useQuery(
    { id: projectId },
    { enabled: workspace.isReady && !!projectId, refetchOnWindowFocus: false },
  );
  const project = projectQuery.data;
  const initialData = useMemo<BOQData | undefined>(() => {
    if (!project) return undefined;
    const categories = new Map<string, BOQCategory>();
    for (const item of project.boqItems) {
      if (!categories.has(item.category))
        categories.set(item.category, {
          id: `category-${item.category}`,
          category: item.category
            .toLowerCase()
            .replace(/_/g, " ")
            .replace(/\b\w/g, (letter) => letter.toUpperCase()),
          expanded: true,
          items: [],
        });
      categories
        .get(item.category)!
        .items.push({
          id: item.id,
          description: item.description,
          model: item.specification || "",
          quantity: item.quantity,
          unit: item.unit,
          unitPrice: item.unitRate,
          tax: project.taxRate,
          total: item.quantity * item.unitRate * (1 + project.taxRate / 100),
        });
    }
    return {
      projectId,
      categories: [...categories.values()],
      currency: workspace.organization?.currency || "USD",
      taxRate: project.taxRate,
    };
  }, [project, projectId, workspace.organization?.currency]);

  if ((workspace.error || projectQuery.error) && !project)
    return (
      <div className="workspace-panel mx-auto max-w-xl p-8">
        <AlertCircle size={24} className="mb-4 text-red-600" aria-hidden />
        <h1 className="text-lg font-semibold text-slate-900">
          We couldn’t open this estimate
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-slate-500">
          {projectQuery.error?.data?.code === "NOT_FOUND"
            ? "This project is unavailable in the selected workspace. Choose the correct workspace or return to your projects."
            : "Your estimate has not been replaced. Check your connection and try again."}
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => {
              void workspace.refetch();
              void projectQuery.refetch();
            }}
            className="workspace-button-primary"
          >
            <RefreshCw size={15} aria-hidden />
            Try again
          </button>
          <Link href="/dashboard" className="workspace-button-secondary">
            <ArrowLeft size={15} aria-hidden />
            Projects
          </Link>
        </div>
      </div>
    );
  if (!workspace.isReady || projectQuery.isLoading || !project)
    return <EditorLoading />;

  return (
    <div className="flex min-h-[calc(100dvh-10rem)] min-w-0 flex-col gap-4 lg:h-[calc(100dvh-10rem)] lg:min-h-[38rem]">
      <ProjectStageNav
        projectId={projectId}
        projectName={project.name}
        active="boq"
      />
      {(workspace.error || projectQuery.error) && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-900"
        >
          <p>
            We couldn’t refresh the project. Your open estimate is preserved.
          </p>
          <button
            type="button"
            onClick={() => {
              void workspace.refetch();
              void projectQuery.refetch();
            }}
            className="min-h-8 font-semibold underline underline-offset-2"
          >
            Retry refresh
          </button>
        </div>
      )}
      <BOQEditorWrapper
        key={`${workspace.organizationId}-${projectId}`}
        projectId={projectId}
        projectName={project.name}
        initialData={initialData}
      />
    </div>
  );
}
