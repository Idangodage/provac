"use client";

import {
  ArrowLeft,
  ArrowRight,
  Check,
  Download,
  Loader2,
  Save,
} from "lucide-react";
import React from "react";

import { useBOQStore } from "../store";

interface BOQHeaderProps {
  projectName?: string;
  onSave?: () => void;
  onExport?: () => void;
  onContinue?: () => void;
  isSaving?: boolean;
  saveError?: string | null;
  saveLocation?: "local" | "server";
  readOnly?: boolean;
  backLink?: { href: string; label: string };
  nextLink?: { href: string; label: string };
  LinkComponent?: React.ComponentType<{
    href: string;
    className?: string;
    children: React.ReactNode;
  }>;
}

export function BOQHeader({
  projectName = "Project",
  onSave,
  onExport,
  onContinue,
  isSaving = false,
  saveError,
  saveLocation = "local",
  readOnly = false,
  backLink,
  nextLink,
  LinkComponent,
}: BOQHeaderProps) {
  const { isDirty, lastSaved } = useBOQStore();
  const Link =
    LinkComponent ||
    (({ href, className, children }) => (
      <a href={href} className={className}>
        {children}
      </a>
    ));
  const status = saveError
    ? "Save failed"
    : isSaving
      ? "Saving…"
      : isDirty
        ? "Unsaved changes"
        : lastSaved
          ? saveLocation === "local"
            ? "Saved locally"
            : "Saved to server"
          : "Ready to edit";
  const secondary =
    "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 disabled:opacity-50";

  return (
    <header className="shrink-0 border-b border-slate-200 bg-white px-4 py-4 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          {backLink && (
            <Link
              href={backLink.href}
              className="mb-2 inline-flex min-h-6 items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-teal-700"
            >
              <ArrowLeft size={13} aria-hidden />
              {backLink.label}
            </Link>
          )}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h1 className="text-lg font-semibold tracking-tight text-slate-900">
              Bill of quantities
            </h1>
            <span className="max-w-[22rem] truncate text-sm text-slate-500">
              {projectName}
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Organize quantities, review rates, and build your estimate.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span
            role="status"
            aria-live="polite"
            className={`mr-1 inline-flex items-center gap-1.5 text-xs ${saveError ? "text-red-700" : isDirty ? "text-amber-700" : "text-slate-500"}`}
          >
            {isSaving ? (
              <Loader2 className="animate-spin" size={13} aria-hidden />
            ) : lastSaved && !isDirty && !saveError ? (
              <Check size={13} className="text-teal-600" aria-hidden />
            ) : null}
            {readOnly ? "View only" : status}
          </span>
          {onExport && (
            <button type="button" onClick={onExport} className={secondary}>
              <Download size={14} aria-hidden />
              Export CSV
            </button>
          )}
          {onSave && !readOnly && (
            <button
              type="button"
              disabled={isSaving}
              onClick={onSave}
              className={secondary}
            >
              <Save size={14} aria-hidden />
              {saveLocation === "local" ? "Save draft" : "Save"}
            </button>
          )}
          {nextLink &&
            (onContinue && !readOnly ? (
              <button
                type="button"
                disabled={isSaving}
                onClick={onContinue}
                className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-teal-700 px-4 text-xs font-semibold text-white transition hover:bg-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 focus-visible:ring-offset-2 disabled:opacity-50"
              >
                Save & continue
                <ArrowRight size={14} aria-hidden />
              </button>
            ) : (
              <Link
                href={nextLink.href}
                className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-teal-700 px-4 text-xs font-semibold text-white hover:bg-teal-800"
              >
                {nextLink.label}
                <ArrowRight size={14} aria-hidden />
              </Link>
            ))}
        </div>
      </div>
      {saveError && (
        <p
          role="alert"
          className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800"
        >
          {saveError} Your changes are still open. Try saving again or export a
          copy.
        </p>
      )}
    </header>
  );
}
