"use client";

import { HardDrive, PanelRightClose, PanelRightOpen } from "lucide-react";
import React, { useEffect, useRef, useState } from "react";

import { useBOQStore } from "../store";
import type { BOQEditorProps } from "../types";

import { BOQHeader } from "./BOQHeader";
import { BOQSidebar } from "./BOQSidebar";
import { BOQTable } from "./BOQTable";

export function BOQEditor({
  projectId,
  projectName = "Project",
  initialData,
  onSave,
  onDataChange,
  className = "",
  backLink,
  nextLink,
  saveLocation = "local",
  readOnly = false,
}: BOQEditorProps) {
  const {
    initialize,
    getData,
    markSaved,
    categories,
    currency,
    taxRate,
    isDirty,
    projectId: loadedProjectId,
  } = useBOQStore();
  const initializedProject = useRef<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [showSummary, setShowSummary] = useState(false);
  const savingRef = useRef(false);

  useEffect(() => {
    if (initializedProject.current === projectId) return;
    initializedProject.current = projectId;
    initialize({ ...initialData, projectId });
    setSaveError(null);
  }, [projectId, initialData, initialize]);

  useEffect(() => {
    if (loadedProjectId === projectId) onDataChange?.(getData());
  }, [
    categories,
    currency,
    taxRate,
    onDataChange,
    getData,
    loadedProjectId,
    projectId,
  ]);

  useEffect(() => {
    if (!isDirty || readOnly) return;
    const protectDraft = (event: BeforeUnloadEvent) => {
      if (useBOQStore.getState().isDirty) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", protectDraft);
    return () => window.removeEventListener("beforeunload", protectDraft);
  }, [isDirty, readOnly]);

  const handleSave = async (): Promise<boolean> => {
    if (!onSave || readOnly || savingRef.current) return false;
    savingRef.current = true;
    setIsSaving(true);
    setSaveError(null);
    const snapshot = getData();
    try {
      await onSave(snapshot);
      if (
        getData().categories === snapshot.categories &&
        getData().currency === snapshot.currency &&
        getData().taxRate === snapshot.taxRate
      )
        markSaved();
      return true;
    } catch (error) {
      setSaveError(
        error instanceof Error ? error.message : "Unable to save this draft.",
      );
      return false;
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  };

  const handleContinue = async () => {
    if (await handleSave()) {
      if (useBOQStore.getState().isDirty) {
        setSaveError(
          "The estimate changed while saving. Save the latest changes before continuing.",
        );
        return;
      }
      if (nextLink) window.location.assign(nextLink.href);
    }
  };

  const handleExport = () => {
    const data = getData();
    const escape = (value: unknown) => {
      let content = String(value ?? "");
      if (/^[=+@\-\t\r]/.test(content)) content = `'${content}`;
      return `"${content.replace(/"/g, '""')}"`;
    };
    const rows: unknown[][] = [
      [
        "Category",
        "Description",
        "Model",
        "Quantity",
        "Unit",
        "Unit price",
        "Tax %",
        "Total",
        "Currency",
      ],
    ];
    for (const category of data.categories)
      for (const item of category.items)
        rows.push([
          category.category,
          item.description,
          item.model,
          item.quantity,
          item.unit,
          item.unitPrice,
          item.tax,
          item.total,
          data.currency,
        ]);
    const blob = new Blob(
      ["\uFEFF" + rows.map((row) => row.map(escape).join(",")).join("\r\n")],
      { type: "text/csv;charset=utf-8;" },
    );
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `boq-${projectId}.csv`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  if (loadedProjectId !== projectId)
    return (
      <div role="status" className="p-8 text-sm text-slate-500">
        Preparing your estimate…
      </div>
    );

  return (
    <div
      className={`flex min-h-0 flex-col overflow-hidden rounded-xl border border-slate-200 bg-[#f5f7f8] ${className}`}
    >
      <BOQHeader
        projectName={projectName}
        onSave={
          onSave
            ? () => {
                void handleSave();
              }
            : undefined
        }
        onExport={handleExport}
        onContinue={
          onSave
            ? () => {
                void handleContinue();
              }
            : undefined
        }
        isSaving={isSaving}
        saveError={saveError}
        saveLocation={saveLocation}
        readOnly={readOnly}
        backLink={backLink}
        nextLink={nextLink}
      />
      {saveLocation === "local" && (
        <div className="flex shrink-0 items-start gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2.5 text-xs leading-relaxed text-slate-500 sm:px-6">
          <HardDrive size={14} className="mt-0.5 shrink-0" aria-hidden />
          <p>
            This estimate is a browser draft, saved on this device. Export a CSV
            for your records. Project totals on other screens may differ.
          </p>
        </div>
      )}
      <div className="flex shrink-0 items-center justify-between border-b border-slate-200 px-4 py-2 lg:hidden">
        <span className="text-xs font-medium text-slate-500">
          Estimate workspace
        </span>
        <button
          type="button"
          aria-expanded={showSummary}
          aria-controls="boq-summary"
          onClick={() => setShowSummary(!showSummary)}
          className="inline-flex min-h-9 items-center gap-2 rounded-lg px-2 text-xs font-semibold text-teal-700 hover:bg-teal-50"
        >
          {showSummary ? (
            <PanelRightClose size={15} aria-hidden />
          ) : (
            <PanelRightOpen size={15} aria-hidden />
          )}
          {showSummary ? "Hide summary" : "Summary & settings"}
        </button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:flex-row lg:overflow-hidden">
        <aside
          id="boq-summary"
          className={`${showSummary ? "block" : "hidden"} order-first shrink-0 border-b border-slate-200 bg-white lg:order-last lg:block lg:w-72 lg:overflow-y-auto lg:border-b-0 lg:border-l xl:w-80`}
        >
          <BOQSidebar readOnly={readOnly} />
        </aside>
        <div className="min-w-0 flex-1 p-3 sm:p-5 lg:order-first lg:overflow-y-auto">
          <BOQTable readOnly={readOnly} />
        </div>
      </div>
    </div>
  );
}
