"use client";

import { SmartDrawingEditor } from "@provacx/drawing-engine/editor";
import { useSmartDrawingStore } from "@provacx/drawing-engine/store";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  HardDrive,
  Loader2,
  Save,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import { useCallback, useEffect, useRef, useState } from "react";

import { trpc } from "@/lib/trpc";
import { useWorkspaceOrganization } from "@/lib/use-workspace-organization";

interface DrawingEditorWrapperProps {
  projectId: string;
  projectName?: string;
  initialData?: unknown;
  drawingId?: string;
  drawingUpdatedAt?: Date | string;
  loadWarning?: string;
  onRetryLoad?: () => void;
}

interface DrawingDraft {
  projectId: string;
  data: Record<string, unknown>;
  savedAt: string;
  pending: boolean;
}

function toCanvasObject(input: unknown): Record<string, unknown> {
  const parsed: unknown = typeof input === "string" ? JSON.parse(input) : input;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
    throw new Error("The drawing could not be prepared for saving.");
  return parsed as Record<string, unknown>;
}

function fingerprint(input: unknown): string {
  const { exportedAt: _exportedAt, ...data } = toCanvasObject(input);
  return JSON.stringify(data);
}

// View changes and pointer interaction do not create unsaved drawing work.
const documentKeys = [
  "importedDrawing",
  "dimensions",
  "annotations",
  "sketches",
  "guides",
  "symbols",
  "hvacElements",
  "walls",
  "rooms",
  "sectionLines",
  "elevationViews",
  "activeElevationViewId",
  "elevationSettings",
  "wallSettings",
  "dimensionSettings",
  "hvacDesignConditions",
  "pipeRoutingSettings",
  "condensateSettings",
  "ductSettings",
  "materialLibrary",
  "buildingParts",
  "buildingSettings",
  "boardSettings",
  "pageConfig",
  "displayUnit",
  "showGrid",
  "showRulers",
  "snapToGrid",
] as const;

export default function DrawingEditorWrapper({
  projectId,
  projectName,
  initialData,
  drawingId: initialDrawingId,
  drawingUpdatedAt,
  loadWarning,
  onRetryLoad,
}: DrawingEditorWrapperProps) {
  const router = useRouter();
  const { data: session } = useSession();
  const { organizationId, organization } = useWorkspaceOrganization();
  const readOnly = organization?.role === "VIEWER";
  const storageKey =
    session?.user?.id && organizationId
      ? `provacx-drawing-data-${session.user.id}-${organizationId}-${projectId}`
      : null;
  const drawingIdRef = useRef(initialDrawingId);
  const baselineRef = useRef<string | null>(null);
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const [localBackup, setLocalBackup] = useState(false);
  const [draftChecked, setDraftChecked] = useState(false);
  const [recovery, setRecovery] = useState<DrawingDraft | null>(null);
  const recoveryRef = useRef<DrawingDraft | null>(null);
  const editorSurfaceRef = useRef<HTMLDivElement>(null);
  const [editorData, setEditorData] = useState<unknown>(initialData);
  const [editorGeneration, setEditorGeneration] = useState(0);
  const { mutateAsync: createDrawing } = trpc.drawing.create.useMutation();
  const { mutateAsync: updateDrawing } = trpc.drawing.update.useMutation();

  const writeLocalDraft = useCallback(
    (input: unknown, pending: boolean) => {
      if (!storageKey || readOnly) return false;
      try {
        const draft: DrawingDraft = {
          projectId,
          data: toCanvasObject(input),
          savedAt: new Date().toISOString(),
          pending,
        };
        localStorage.setItem(storageKey, JSON.stringify(draft));
        return true;
      } catch {
        return false;
      }
    },
    [storageKey, readOnly, projectId],
  );

  useEffect(() => {
    let timer: number | undefined;
    const baselineTimer = window.setTimeout(() => {
      baselineRef.current = fingerprint(
        useSmartDrawingStore.getState().exportData(),
      );
      if (storageKey && !readOnly) {
        try {
          const raw = localStorage.getItem(storageKey);
          if (raw) {
            const parsed = JSON.parse(raw) as Partial<DrawingDraft>;
            if (
              parsed.projectId === projectId &&
              parsed.pending === true &&
              typeof parsed.savedAt === "string" &&
              Number.isFinite(Date.parse(parsed.savedAt)) &&
              parsed.data &&
              typeof parsed.data === "object" &&
              !Array.isArray(parsed.data) &&
              fingerprint(parsed.data) !== baselineRef.current
            ) {
              const draft = parsed as DrawingDraft;
              recoveryRef.current = draft;
              setRecovery(draft);
            }
          }
        } catch {
          /* A malformed or unavailable draft must not replace server data. */
        }
      }
      setDraftChecked(true);
    }, 0);

    const unsubscribe = useSmartDrawingStore.subscribe((state, previous) => {
      if (readOnly || !documentKeys.some((key) => state[key] !== previous[key]))
        return;
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (baselineRef.current === null || recoveryRef.current) return;
        const data = useSmartDrawingStore.getState().exportData();
        const dirty = fingerprint(data) !== baselineRef.current;
        setIsDirty(dirty);
        if (dirty) setLocalBackup(writeLocalDraft(data, true));
      }, 400);
    });

    const protectWork = (event: BeforeUnloadEvent) => {
      if (readOnly || baselineRef.current === null || recoveryRef.current)
        return;
      const data = useSmartDrawingStore.getState().exportData();
      if (fingerprint(data) !== baselineRef.current) {
        writeLocalDraft(data, true);
        event.preventDefault();
        event.returnValue = "";
      }
    };
    const flushLocalWork = () => {
      if (readOnly || baselineRef.current === null || recoveryRef.current)
        return true;
      const data = useSmartDrawingStore.getState().exportData();
      if (fingerprint(data) === baselineRef.current) return true;
      const saved = writeLocalDraft(data, true);
      setLocalBackup(saved);
      if (!saved)
        setSaveError(
          "Your drawing could not be backed up on this device. Save it to the project before leaving this workspace.",
        );
      return saved;
    };
    const beforeWorkspaceChange = (event: Event) => {
      if (!flushLocalWork()) event.preventDefault();
    };
    const beforeLink = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      const link =
        event.target instanceof Element
          ? event.target.closest<HTMLAnchorElement>("a[href]")
          : null;
      if (
        !link ||
        link.target === "_blank" ||
        link.hasAttribute("download") ||
        link.href === window.location.href
      )
        return;
      if (!flushLocalWork()) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    const beforeHistory = () => {
      flushLocalWork();
    };
    window.addEventListener("beforeunload", protectWork);
    window.addEventListener(
      "provacx:before-workspace-change",
      beforeWorkspaceChange,
    );
    window.addEventListener("popstate", beforeHistory);
    window.addEventListener("pagehide", beforeHistory);
    document.addEventListener("click", beforeLink, true);
    return () => {
      unsubscribe();
      window.clearTimeout(baselineTimer);
      if (timer) window.clearTimeout(timer);
      window.removeEventListener("beforeunload", protectWork);
      window.removeEventListener(
        "provacx:before-workspace-change",
        beforeWorkspaceChange,
      );
      window.removeEventListener("popstate", beforeHistory);
      window.removeEventListener("pagehide", beforeHistory);
      document.removeEventListener("click", beforeLink, true);
    };
  }, [projectId, storageKey, readOnly, writeLocalDraft]);

  useEffect(() => {
    if (editorSurfaceRef.current)
      editorSurfaceRef.current.inert = !draftChecked || !!recovery;
  }, [draftChecked, recovery]);

  const handleSave = useCallback(
    (input: unknown) => {
      if (readOnly) return Promise.resolve();
      const canvasData = toCanvasObject(input);
      const savedFingerprint = fingerprint(canvasData);
      setIsSaving(true);
      setSaveError(null);
      setLocalBackup(writeLocalDraft(canvasData, true));
      const task = saveQueueRef.current
        .catch(() => undefined)
        .then(async () => {
          try {
            if (!drawingIdRef.current) {
              const created = await createDrawing({
                projectId,
                name: projectName?.trim()
                  ? `${projectName.trim().slice(0, 180)} — Drawing`
                  : "Untitled Drawing",
                viewType: "PLAN",
                canvasData,
              });
              drawingIdRef.current = created.id;
            } else {
              await updateDrawing({ id: drawingIdRef.current, canvasData });
            }
            baselineRef.current = savedFingerprint;
            const current = useSmartDrawingStore.getState().exportData();
            const dirty = fingerprint(current) !== savedFingerprint;
            setIsDirty(dirty);
            setLocalBackup(writeLocalDraft(current, dirty));
          } catch (error) {
            setSaveError(
              error instanceof Error
                ? error.message
                : "Unable to save the drawing.",
            );
            throw error;
          } finally {
            setIsSaving(false);
          }
        });
      saveQueueRef.current = task;
      return task;
    },
    [
      readOnly,
      writeLocalDraft,
      createDrawing,
      updateDrawing,
      projectId,
      projectName,
    ],
  );

  const saveAndGo = async (href: string) => {
    if (readOnly) {
      router.push(href);
      return;
    }
    try {
      await handleSave(useSmartDrawingStore.getState().exportData());
      if (
        fingerprint(useSmartDrawingStore.getState().exportData()) !==
        baselineRef.current
      ) {
        setSaveError(
          "Your drawing changed while saving. Save the latest changes before continuing.",
        );
        return;
      }
      router.push(href);
    } catch {
      /* Keep the drawing open and show the save error. */
    }
  };

  const restoreDraft = () => {
    if (!recovery) return;
    setEditorData(recovery.data);
    setEditorGeneration((value) => value + 1);
    setIsDirty(true);
    setLocalBackup(true);
    recoveryRef.current = null;
    setRecovery(null);
  };
  const useServerDrawing = () => {
    if (storageKey) {
      try {
        localStorage.removeItem(storageKey);
      } catch {
        /* Keep editing available. */
      }
    }
    recoveryRef.current = null;
    setRecovery(null);
  };

  const status = readOnly
    ? "View only"
    : isSaving
      ? "Saving to server…"
      : isDirty
        ? localBackup
          ? "Saved locally · not synced"
          : "Unsaved changes"
        : initialDrawingId || drawingIdRef.current
          ? "Saved to server"
          : "Ready to draw";
  const disabled = isSaving || !draftChecked || !!recovery;
  return (
    <div className="fixed inset-0 z-[60] flex h-dvh w-screen flex-col overflow-hidden bg-slate-100">
      <header className="shrink-0 border-b border-slate-200/90 bg-white px-3 py-2 shadow-[0_1px_2px_rgba(15,23,42,0.03)] sm:px-4">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            <button
              type="button"
              disabled={disabled}
              onClick={() => {
                void saveAndGo(`/projects/${projectId}`);
              }}
              aria-label="Save drawing and return to project overview"
              title={
                readOnly ? "Project overview" : "Save and return to project"
              }
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 disabled:opacity-50"
            >
              <ArrowLeft size={16} aria-hidden />
            </button>
            <span className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-teal-800 text-[10px] font-bold text-white sm:flex">
              PX
            </span>
            <div className="min-w-0">
              <p className="max-w-[45vw] truncate text-xs font-semibold text-slate-900 sm:max-w-[35vw] sm:text-sm">
                {projectName || "Untitled project"}
              </p>
              <p className="mt-0.5 text-[10px] text-slate-400">
                Design workspace
              </p>
            </div>
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span
              role="status"
              aria-live="polite"
              className={`mr-1 hidden items-center gap-1.5 text-[11px] sm:inline-flex ${saveError ? "text-red-700" : isDirty ? "text-amber-700" : "text-slate-500"}`}
            >
              {isSaving ? (
                <Loader2 size={13} className="animate-spin" aria-hidden />
              ) : isDirty ? (
                <HardDrive size={13} aria-hidden />
              ) : (
                <Check size={13} className="text-teal-700" aria-hidden />
              )}
              {saveError ? "Save failed" : status}
            </span>
            {!readOnly && (
              <button
                type="button"
                disabled={disabled}
                onClick={() => {
                  void handleSave(
                    useSmartDrawingStore.getState().exportData(),
                  ).catch(() => undefined);
                }}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 disabled:opacity-50"
              >
                <Save size={14} aria-hidden />
                <span className="hidden sm:inline">Save</span>
              </button>
            )}
            <button
              type="button"
              disabled={disabled}
              onClick={() => {
                void saveAndGo(`/projects/${projectId}/boq`);
              }}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-teal-700 px-3 text-xs font-semibold text-white hover:bg-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 focus-visible:ring-offset-2 disabled:opacity-50"
            >
              <span className="hidden sm:inline">
                {readOnly ? "Quantities" : "Save & continue"}
              </span>
              <span className="sm:hidden">BOQ</span>
              <ArrowRight size={14} aria-hidden />
            </button>
          </div>
        </div>
        <p
          role="status"
          className={`mt-1.5 text-[10px] sm:hidden ${isDirty ? "text-amber-700" : "text-slate-500"}`}
        >
          {status}
        </p>
      </header>
      {loadWarning && (
        <div
          role="status"
          className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-900"
        >
          <p>{loadWarning}</p>
          {onRetryLoad && (
            <button
              type="button"
              onClick={onRetryLoad}
              className="min-h-8 font-semibold underline underline-offset-2"
            >
              Retry refresh
            </button>
          )}
        </div>
      )}
      {saveError && (
        <div
          role="alert"
          className="flex shrink-0 items-start gap-2 border-b border-red-200 bg-red-50 px-4 py-2 text-xs leading-relaxed text-red-800"
        >
          <AlertCircle size={15} className="shrink-0" aria-hidden />
          <p>
            {saveError}{" "}
            {localBackup
              ? "A browser recovery copy is available on this device."
              : "Keep this tab open and try saving again."}
          </p>
        </div>
      )}
      <div className="relative min-h-0 flex-1 overflow-hidden">
        <div
          ref={editorSurfaceRef}
          className="h-full"
          aria-busy={!draftChecked}
        >
          <SmartDrawingEditor
            key={`${projectId}-${editorGeneration}`}
            projectId={projectId}
            initialData={editorData}
            onSave={readOnly ? undefined : handleSave}
            readOnly={readOnly}
            className="h-full"
          />
        </div>
        {(!draftChecked || recovery) && (
          <div className="absolute inset-0 z-50 flex items-center justify-center bg-slate-950/20 p-4 backdrop-blur-sm">
            {recovery ? (
              <section
                role="dialog"
                aria-modal="true"
                aria-labelledby="drawing-recovery-title"
                onKeyDown={(event) => {
                  if (event.key !== "Tab") return;
                  const buttons =
                    event.currentTarget.querySelectorAll<HTMLButtonElement>(
                      "button",
                    );
                  const first = buttons[0];
                  const last = buttons[buttons.length - 1];
                  if (event.shiftKey && document.activeElement === first) {
                    event.preventDefault();
                    last?.focus();
                  } else if (
                    !event.shiftKey &&
                    document.activeElement === last
                  ) {
                    event.preventDefault();
                    first?.focus();
                  }
                }}
                className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl"
              >
                <span className="mb-4 flex h-11 w-11 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
                  <HardDrive size={22} aria-hidden />
                </span>
                <h2
                  id="drawing-recovery-title"
                  className="text-lg font-semibold tracking-tight text-slate-900"
                >
                  Pick up your unsaved work
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-slate-500">
                  A browser draft was saved on{" "}
                  {new Date(recovery.savedAt).toLocaleString()}. Restore it to
                  continue editing, then save it to your project.
                </p>
                {drawingUpdatedAt && (
                  <p className="mt-3 text-xs text-slate-400">
                    Server version saved{" "}
                    {new Date(drawingUpdatedAt).toLocaleString()}.
                  </p>
                )}
                <div className="mt-6 flex flex-wrap gap-2">
                  <button
                    type="button"
                    autoFocus
                    onClick={restoreDraft}
                    className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-teal-700 px-4 text-sm font-semibold text-white hover:bg-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 focus-visible:ring-offset-2"
                  >
                    Restore browser draft
                  </button>
                  <button
                    type="button"
                    onClick={useServerDrawing}
                    className="inline-flex min-h-10 items-center rounded-lg border border-slate-200 px-4 text-sm font-medium text-slate-600 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500"
                  >
                    Use server version
                  </button>
                </div>
              </section>
            ) : (
              <div
                role="status"
                className="flex items-center gap-3 rounded-xl bg-white px-5 py-4 text-sm text-slate-600 shadow"
              >
                <Loader2
                  size={18}
                  className="animate-spin text-teal-700"
                  aria-hidden
                />
                Preparing your drawing…
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
