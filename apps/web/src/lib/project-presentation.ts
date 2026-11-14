export const PROJECT_STATUSES = [
  "DRAFT",
  "IN_PROGRESS",
  "SUBMITTED",
  "APPROVED",
  "REJECTED",
  "COMPLETED",
  "ARCHIVED",
] as const;

export type ProjectStatusValue = (typeof PROJECT_STATUSES)[number];

export const PROJECT_STATUS_LABELS: Record<ProjectStatusValue, string> = {
  DRAFT: "Draft",
  IN_PROGRESS: "In progress",
  SUBMITTED: "Submitted",
  APPROVED: "Approved",
  REJECTED: "Needs revision",
  COMPLETED: "Completed",
  ARCHIVED: "Archived",
};

export const PROJECT_STATUS_STYLES: Record<ProjectStatusValue, string> = {
  DRAFT: "border-slate-200 bg-slate-50 text-slate-600",
  IN_PROGRESS: "border-teal-200 bg-teal-50 text-teal-800",
  SUBMITTED: "border-sky-200 bg-sky-50 text-sky-800",
  APPROVED: "border-emerald-200 bg-emerald-50 text-emerald-800",
  REJECTED: "border-amber-200 bg-amber-50 text-amber-800",
  COMPLETED: "border-emerald-200 bg-emerald-50 text-emerald-800",
  ARCHIVED: "border-slate-200 bg-slate-100 text-slate-500",
};

export const PROJECT_WORKFLOW_LABELS: Record<string, string> = {
  FULL: "Design + estimate",
  BOQ: "BOQ estimate",
  QUICK: "Quick proposal",
  IMPORT: "Imported estimate",
};

export function projectContinueLink(project: { id: string; workflow: string }) {
  const base = `/projects/${encodeURIComponent(project.id)}`;
  if (project.workflow === "QUICK")
    return { href: `${base}/covering-letter`, label: "Open letter" };
  if (project.workflow === "BOQ" || project.workflow === "IMPORT")
    return { href: `${base}/boq`, label: "Open BOQ" };
  return { href: `${base}/drawing`, label: "Open drawing" };
}

export function projectDate(value: Date | string) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "Date unavailable";
  return new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(date);
}

export function projectMoney(value: number, currency: string) {
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency,
      maximumFractionDigits: 2,
    }).format(value);
  } catch {
    return `${currency} ${value.toFixed(2)}`;
  }
}
