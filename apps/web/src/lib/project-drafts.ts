import type { BOQData } from "@provacx/boq-engine";

/** Drafts are private to the signed-in user, workspace and project on this device. */
export function boqDraftKey(userId: string, organizationId: string, projectId: string) {
  return `provacx-boq-data-${userId}-${organizationId}-${projectId}`;
}

export function readBOQDraft(userId: string, organizationId: string, projectId: string): BOQData | null {
  try {
    const raw = localStorage.getItem(boqDraftKey(userId, organizationId, projectId));
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<BOQData>;
    if (value.projectId !== projectId || typeof value.currency !== "string" || !Number.isFinite(value.taxRate) || !Array.isArray(value.categories)) return null;
    const valid = value.categories.every((category) => typeof category.id === "string" && typeof category.category === "string" && Array.isArray(category.items) && category.items.every((item) => typeof item.id === "string" && typeof item.description === "string" && typeof item.unit === "string" && [item.quantity, item.unitPrice, item.tax].every((number) => Number.isFinite(number) && number >= 0)));
    return valid ? value as BOQData : null;
  } catch { return null; }
}
