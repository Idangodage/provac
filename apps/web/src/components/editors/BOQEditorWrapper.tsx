"use client";

/**
 * BOQ Editor Wrapper
 * Thin wrapper around @provacx/boq-engine for app-specific integration
 */

import { BOQEditor, useBOQStore } from "@provacx/boq-engine";
import type { BOQData } from "@provacx/boq-engine";
import { useSession } from "next-auth/react";
import { useCallback, useEffect, useState } from "react";

import { useWorkspaceOrganization } from "@/lib/use-workspace-organization";

interface BOQEditorWrapperProps {
  projectId: string;
  projectName?: string;
  initialData?: BOQData;
}

export default function BOQEditorWrapper({
  projectId,
  projectName,
  initialData,
}: BOQEditorWrapperProps) {
  const { data: session } = useSession();
  const { organizationId, organization, isReady } = useWorkspaceOrganization();
  const [draft, setDraft] = useState<{
    key: string;
    data: BOQData;
    warning?: string;
  } | null>(null);
  const [storageError, setStorageError] = useState<string | null>(null);
  const userId = session?.user?.id;
  const storageKey =
    userId && organizationId
      ? `provacx-boq-data-${userId}-${organizationId}-${projectId}`
      : null;

  useEffect(() => {
    if (!storageKey || !isReady) return;
    const empty: BOQData = {
      projectId,
      categories: [],
      currency: organization?.currency || "USD",
      taxRate: 0,
    };
    let data = initialData ?? empty;
    let warning: string | undefined;
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (isBOQDraft(parsed, projectId)) data = parsed;
        else {
          localStorage.setItem(`${storageKey}-unreadable-backup`, raw);
          warning =
            "A previous browser draft could not be opened. A recovery copy has been kept on this device; this estimate will use the project’s saved inputs.";
        }
      }
    } catch {
      warning =
        "Browser storage is unavailable. Keep this tab open and export a CSV to preserve your estimate.";
    }
    setDraft({ key: storageKey, data, warning });
  }, [storageKey, isReady, projectId, initialData, organization?.currency]);

  const persistDraft = useCallback(
    (data: BOQData) => {
      if (!storageKey)
        throw new Error("Your workspace is not ready. Please try again.");
      if (data.projectId !== projectId)
        throw new Error(
          "This estimate belongs to a different project. Reopen the project before saving.",
        );
      try {
        localStorage.setItem(
          storageKey,
          JSON.stringify({
            ...data,
            projectId,
            savedAt: new Date().toISOString(),
          }),
        );
      } catch {
        throw new Error(
          "This browser could not store the draft. Storage may be full or disabled.",
        );
      }
    },
    [storageKey, projectId],
  );

  const handleSave = useCallback(
    async (data: BOQData) => {
      persistDraft(data);
      setStorageError(null);
    },
    [persistDraft],
  );

  useEffect(() => {
    if (!storageKey || organization?.role === "VIEWER") return;
    let timeout: number | undefined;
    let pending: BOQData | null = null;
    const flush = (notify: boolean) => {
      if (timeout) window.clearTimeout(timeout);
      const current = useBOQStore.getState();
      const data =
        current.projectId === projectId && current.isDirty
          ? current.getData()
          : pending;
      if (!data || data.projectId !== projectId) return true;
      try {
        persistDraft(data);
        pending = null;
        if (
          current.projectId === projectId &&
          current.categories === data.categories &&
          current.currency === data.currency &&
          current.taxRate === data.taxRate
        )
          current.markSaved();
        if (notify) setStorageError(null);
        return true;
      } catch {
        if (notify)
          setStorageError(
            "Your changes could not be saved on this device. Keep this tab open, export a CSV, or free browser storage and try saving again.",
          );
        return false;
      }
    };
    const unsubscribe = useBOQStore.subscribe((state, previous) => {
      if (
        state.projectId !== projectId ||
        !state.isDirty ||
        (state.categories === previous.categories &&
          state.currency === previous.currency &&
          state.taxRate === previous.taxRate)
      )
        return;
      pending = state.getData();
      if (timeout) window.clearTimeout(timeout);
      timeout = window.setTimeout(() => {
        flush(true);
      }, 600);
    });
    const onLink = (event: MouseEvent) => {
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
      if (!flush(true)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    const beforeWorkspaceChange = (event: Event) => {
      if (!flush(true)) event.preventDefault();
    };
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (!flush(false)) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    document.addEventListener("click", onLink, true);
    window.addEventListener(
      "provacx:before-workspace-change",
      beforeWorkspaceChange,
    );
    window.addEventListener("beforeunload", beforeUnload);
    return () => {
      unsubscribe();
      document.removeEventListener("click", onLink, true);
      window.removeEventListener(
        "provacx:before-workspace-change",
        beforeWorkspaceChange,
      );
      window.removeEventListener("beforeunload", beforeUnload);
      // The captured draft always keeps this effect's user/org/project key.
      flush(false);
    };
  }, [storageKey, projectId, organization?.role, persistDraft]);

  if (!draft || draft.key !== storageKey)
    return (
      <div role="status" className="p-8 text-sm text-slate-500">
        Opening your estimate…
      </div>
    );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {draft.warning && (
        <p
          role="alert"
          className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
        >
          {draft.warning}
        </p>
      )}
      {storageError && (
        <p
          role="alert"
          className="mb-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          {storageError}
        </p>
      )}
      <BOQEditor
        key={storageKey}
        projectId={projectId}
        projectName={projectName}
        initialData={draft.data}
        onSave={handleSave}
        saveLocation="local"
        readOnly={organization?.role === "VIEWER"}
        backLink={{
          href: `/projects/${projectId}`,
          label: "Project overview",
        }}
        nextLink={{
          href: `/projects/${projectId}/covering-letter`,
          label: "Continue to proposal",
        }}
        className="min-h-[36rem] flex-1 lg:min-h-0"
      />
    </div>
  );
}

function isBOQDraft(input: unknown, projectId: string): input is BOQData {
  if (!input || typeof input !== "object") return false;
  const value = input as Partial<BOQData>;
  return (
    value.projectId === projectId &&
    typeof value.currency === "string" &&
    /^[A-Z]{3}$/.test(value.currency) &&
    typeof value.taxRate === "number" &&
    Number.isFinite(value.taxRate) &&
    value.taxRate >= 0 &&
    value.taxRate <= 100 &&
    Array.isArray(value.categories) &&
    value.categories.every(
      (category) =>
        category &&
        typeof category.id === "string" &&
        typeof category.category === "string" &&
        typeof category.expanded === "boolean" &&
        Array.isArray(category.items) &&
        category.items.every(
          (item) =>
            item &&
            typeof item.id === "string" &&
            typeof item.description === "string" &&
            typeof item.model === "string" &&
            typeof item.unit === "string" &&
            [item.quantity, item.unitPrice, item.tax, item.total].every(
              (amount) =>
                typeof amount === "number" &&
                Number.isFinite(amount) &&
                amount >= 0,
            ),
        ),
    )
  );
}
