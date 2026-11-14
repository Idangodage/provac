"use client";

import { AlertCircle, ArrowLeft, Loader2, RefreshCw } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useMemo, useRef } from "react";

import { trpc } from "@/lib/trpc";
import { useWorkspaceOrganization } from "@/lib/use-workspace-organization";

const DrawingEditorWrapper = dynamic(
  () => import("@/components/editors/DrawingEditorWrapper"),
  { ssr: false, loading: () => <CanvasLoading /> },
);

function CanvasLoading() {
  return (
    <div
      role="status"
      className="flex min-h-[65dvh] items-center justify-center gap-3 text-sm text-slate-500"
    >
      <Loader2 size={20} className="animate-spin text-teal-700" aria-hidden />
      Opening your drawing workspace…
    </div>
  );
}

export default function DrawingPage() {
  const params = useParams();
  const projectId = params.id as string;
  const workspace = useWorkspaceOrganization();
  const options = {
    enabled: workspace.isReady && !!projectId,
    refetchOnWindowFocus: false,
  };
  const projectQuery = trpc.project.getById.useQuery(
    { id: projectId },
    options,
  );
  const drawingsQuery = trpc.drawing.listByProject.useQuery(
    { projectId },
    options,
  );
  const latestDrawing = drawingsQuery.data?.[0];
  const openedDocument = useRef<{
    projectId: string;
    projectName: string;
    data: unknown;
    drawingId?: string;
    updatedAt?: Date;
  } | null>(null);
  const canvas = useMemo(() => {
    try {
      const raw = latestDrawing?.canvasData;
      if (raw === null || raw === undefined)
        return { data: undefined, error: false };
      const parsed: unknown = typeof raw === "string" ? JSON.parse(raw) : raw;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
        return { data: undefined, error: true };
      return { data: parsed, error: false };
    } catch {
      return { data: undefined, error: true };
    }
  }, [latestDrawing?.canvasData]);

  const error =
    workspace.error ||
    projectQuery.error ||
    drawingsQuery.error ||
    canvas.error;
  if (
    workspace.isReady &&
    projectQuery.data &&
    drawingsQuery.data &&
    !canvas.error &&
    openedDocument.current?.projectId !== projectId
  )
    openedDocument.current = {
      projectId,
      projectName: projectQuery.data.name,
      data: canvas.data,
      drawingId: latestDrawing?.id,
      updatedAt: latestDrawing?.updatedAt,
    };
  const document =
    openedDocument.current?.projectId === projectId
      ? openedDocument.current
      : null;
  if (error && !document)
    return (
      <div className="workspace-panel mx-auto max-w-xl p-8">
        <AlertCircle size={24} className="mb-4 text-red-600" aria-hidden />
        <h1 className="text-lg font-semibold text-slate-900">
          Your drawing couldn’t be opened
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-slate-500">
          {canvas.error
            ? "The saved drawing needs attention before editing. Your existing data has been preserved."
            : projectQuery.error?.data?.code === "NOT_FOUND"
              ? "This project is unavailable in the selected workspace. Check the workspace or return to your projects."
              : "Check your connection and try again. We’ll keep the editor closed until your saved drawing can be loaded."}
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => {
              void workspace.refetch();
              void projectQuery.refetch();
              void drawingsQuery.refetch();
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
  if (!document) return <CanvasLoading />;

  return (
    <DrawingEditorWrapper
      key={`${workspace.organizationId}-${projectId}`}
      projectId={projectId}
      projectName={projectQuery.data?.name || document.projectName}
      initialData={document.data}
      drawingId={document.drawingId}
      drawingUpdatedAt={document.updatedAt}
      loadWarning={
        error
          ? "We couldn’t refresh this project. Your open drawing and changes are preserved."
          : undefined
      }
      onRetryLoad={() => {
        void workspace.refetch();
        void projectQuery.refetch();
        void drawingsQuery.refetch();
      }}
    />
  );
}
