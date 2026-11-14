"use client";

import {
  ArrowLeft,
  ArrowRight,
  Building2,
  CalendarDays,
  CheckCircle2,
  ChevronRight,
  ClipboardList,
  Clock3,
  DraftingCompass,
  FileText,
  FolderOpen,
  Layers3,
  Loader2,
  Mail,
  MapPin,
  Phone,
  RefreshCw,
  UserRound,
} from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState, type ReactNode } from "react";

import { ProjectStageNav } from "@/components/navigation/ProjectStageNav";
import {
  PROJECT_STATUSES,
  PROJECT_STATUS_LABELS,
  PROJECT_STATUS_STYLES,
  PROJECT_WORKFLOW_LABELS,
  projectContinueLink,
  projectDate,
  projectMoney,
  type ProjectStatusValue,
} from "@/lib/project-presentation";
import { trpc } from "@/lib/trpc";
import { useWorkspaceOrganization } from "@/lib/use-workspace-organization";

export default function ProjectOverviewPage() {
  const params = useParams<{ id: string }>();
  const workspace = useWorkspaceOrganization();
  const utils = trpc.useUtils();
  const [statusMessage, setStatusMessage] = useState("");
  const projectQuery = trpc.project.getById.useQuery(
    { id: params.id },
    { enabled: workspace.isReady },
  );
  const updateProject = trpc.project.update.useMutation({
    onSuccess: async () => {
      setStatusMessage("Project status saved.");
      await Promise.all([
        utils.project.getById.invalidate({ id: params.id }),
        utils.project.list.invalidate(),
      ]);
    },
    onError: () =>
      setStatusMessage("The status could not be saved. Please try again."),
  });

  if (workspace.isLoading || (workspace.isReady && projectQuery.isLoading)) {
    return (
      <div
        className="workspace-page space-y-6"
        aria-busy="true"
        aria-label="Loading project"
      >
        <div className="h-5 w-40 animate-pulse rounded bg-slate-200/60" />
        <div className="h-12 w-3/4 animate-pulse rounded-lg bg-slate-200/60" />
        <div className="grid gap-5 lg:grid-cols-3">
          <div className="workspace-panel h-80 animate-pulse lg:col-span-2" />
          <div className="workspace-panel h-80 animate-pulse" />
        </div>
      </div>
    );
  }

  if (workspace.error || projectQuery.isError || !projectQuery.data) {
    const notFound = projectQuery.error?.data?.code === "NOT_FOUND";
    const noAccess =
      !workspace.error &&
      (projectQuery.error?.data?.code === "FORBIDDEN" ||
        !workspace.organizations.length);
    return (
      <div className="workspace-page">
        <Link
          href="/dashboard"
          className="mb-6 inline-flex items-center gap-2 text-sm font-medium text-slate-500 hover:text-teal-700"
        >
          <ArrowLeft size={16} />
          All projects
        </Link>
        <div
          role="alert"
          className="workspace-panel flex flex-col items-center px-6 py-16 text-center"
        >
          <FolderOpen size={34} className="mb-5 text-slate-400" />
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            {notFound
              ? "Project not found"
              : noAccess
                ? "This project is not available in this workspace"
                : "The project could not be loaded"}
          </h1>
          <p className="mt-3 max-w-md text-sm leading-6 text-slate-500">
            {notFound || noAccess
              ? "Check that you have selected the correct organization, or return to your project library."
              : "Check your connection and try again. Your saved project has not been changed."}
          </p>
          {!notFound && !noAccess && (
            <button
              type="button"
              onClick={() => {
                void (workspace.error
                  ? workspace.refetch()
                  : projectQuery.refetch());
              }}
              className="workspace-button-secondary mt-6"
            >
              <RefreshCw size={16} />
              Try again
            </button>
          )}
        </div>
      </div>
    );
  }

  const project = projectQuery.data;
  const next = projectContinueLink(project);
  const currency = workspace.organization?.currency ?? "USD";
  const canEdit = workspace.organization?.role !== "VIEWER";
  const stages = [
    {
      title: "Drawing",
      caption: "Plan and coordinate your HVAC layout.",
      detail: `${project.drawings.length} saved drawing${project.drawings.length === 1 ? "" : "s"}`,
      href: `/projects/${project.id}/drawing`,
      icon: DraftingCompass,
      color: "bg-teal-50 text-teal-700",
      action: project.drawings.length ? "Continue design" : "Open drawing",
    },
    {
      title: "Bill of quantities",
      caption: "Review the quantities and cost of your work.",
      detail: `${project.boqItems.length} saved line item${project.boqItems.length === 1 ? "" : "s"}`,
      href: `/projects/${project.id}/boq`,
      icon: ClipboardList,
      color: "bg-sky-50 text-sky-700",
      action: "Open BOQ",
    },
    {
      title: "Proposal letter",
      caption: "Prepare the covering letter and project document.",
      detail: `${project.proposals.length} saved proposal version${project.proposals.length === 1 ? "" : "s"}`,
      href: `/projects/${project.id}/covering-letter`,
      icon: FileText,
      color: "bg-slate-100 text-slate-600",
      action: "Open letter",
    },
  ];

  return (
    <div className="workspace-page space-y-7">
      <nav
        aria-label="Project breadcrumb"
        className="flex min-w-0 items-center gap-2 text-xs text-slate-400"
      >
        <Link
          href="/dashboard"
          className="shrink-0 rounded font-medium text-slate-500 hover:text-teal-700"
        >
          Projects
        </Link>
        <ChevronRight size={13} className="shrink-0" />
        <span className="truncate text-slate-600" aria-current="page">
          {project.name}
        </span>
      </nav>

      <header className="flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium ${PROJECT_STATUS_STYLES[project.status]}`}
            >
              <span className="h-1.5 w-1.5 rounded-full bg-current" />
              {PROJECT_STATUS_LABELS[project.status]}
            </span>
            <span className="text-xs text-slate-400">
              {PROJECT_WORKFLOW_LABELS[project.workflow]}
            </span>
          </div>
          <h1 className="break-words text-3xl font-semibold tracking-tight text-slate-950 sm:text-4xl">
            {project.name}
          </h1>
          <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-slate-500">
            {project.clientName && (
              <span className="inline-flex min-w-0 items-center gap-1.5">
                <Building2 size={15} className="shrink-0" />
                <span className="break-words">{project.clientName}</span>
              </span>
            )}
            {project.location && (
              <span className="inline-flex min-w-0 items-center gap-1.5">
                <MapPin size={15} className="shrink-0" />
                <span className="break-words">{project.location}</span>
              </span>
            )}
            <span className="inline-flex items-center gap-1.5 text-xs">
              <Clock3 size={14} />
              Updated {projectDate(project.updatedAt)}
            </span>
          </div>
        </div>
        <Link
          href={next.href}
          className="workspace-button-primary shrink-0 self-start"
        >
          {next.label}
          <ArrowRight size={17} />
        </Link>
      </header>

      <ProjectStageNav
        projectId={project.id}
        projectName={project.name}
        active="overview"
      />

      <section
        aria-labelledby="project-workspace-heading"
        className="space-y-4"
      >
        <div className="flex items-end justify-between gap-3">
          <div>
            <p className="workspace-eyebrow">From design to document</p>
            <h2
              id="project-workspace-heading"
              className="mt-1.5 text-lg font-semibold text-slate-900"
            >
              Project workspace
            </h2>
          </div>
          <span className="hidden text-xs text-slate-400 sm:block">
            Choose a stage to continue
          </span>
        </div>
        <div className="grid gap-4 lg:grid-cols-3">
          {stages.map(
            (
              { title, caption, detail, href, icon: Icon, color, action },
              index,
            ) => (
              <Link
                key={title}
                href={href}
                className="workspace-panel group flex flex-col p-5 transition-all hover:border-teal-200 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 sm:p-6"
              >
                <div className="flex items-center justify-between">
                  <div
                    className={`flex h-11 w-11 items-center justify-center rounded-xl ${color}`}
                  >
                    <Icon size={22} strokeWidth={1.6} />
                  </div>
                  <span className="text-xs font-medium tabular-nums text-slate-300">
                    0{index + 1}
                  </span>
                </div>
                <h3 className="mt-5 text-base font-semibold text-slate-900 group-hover:text-teal-800">
                  {title}
                </h3>
                <p className="mt-2 flex-1 text-xs leading-5 text-slate-500">
                  {caption}
                </p>
                <p className="mt-5 text-[11px] font-medium text-slate-400">
                  {detail}
                </p>
                <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-4 text-xs font-semibold text-teal-700">
                  {action}
                  <ArrowRight
                    size={15}
                    className="transition-transform group-hover:translate-x-0.5"
                  />
                </div>
              </Link>
            ),
          )}
        </div>
      </section>

      <div className="grid items-start gap-5 xl:grid-cols-3">
        <div className="space-y-5 xl:col-span-2">
          <section
            className="workspace-panel overflow-hidden"
            aria-labelledby="details-heading"
          >
            <div className="border-b border-slate-100 px-5 py-4 sm:px-6">
              <h2
                id="details-heading"
                className="text-sm font-semibold text-slate-900"
              >
                Project details
              </h2>
            </div>
            <div className="p-5 sm:p-6">
              {project.description ? (
                <p className="mb-6 whitespace-pre-wrap break-words text-sm leading-7 text-slate-600">
                  {project.description}
                </p>
              ) : (
                <p className="mb-6 text-sm text-slate-400">
                  No project description has been added.
                </p>
              )}
              <dl className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
                <Detail
                  label="Client"
                  icon={Building2}
                  value={project.clientName || "Not provided"}
                />
                <Detail
                  label="Contact email"
                  icon={Mail}
                  value={
                    project.clientEmail ? (
                      <a
                        href={`mailto:${project.clientEmail}`}
                        className="break-all hover:text-teal-700"
                      >
                        {project.clientEmail}
                      </a>
                    ) : (
                      "Not provided"
                    )
                  }
                />
                <Detail
                  label="Contact phone"
                  icon={Phone}
                  value={
                    project.clientPhone ? (
                      <a
                        href={`tel:${project.clientPhone}`}
                        className="hover:text-teal-700"
                      >
                        {project.clientPhone}
                      </a>
                    ) : (
                      "Not provided"
                    )
                  }
                />
                <Detail
                  label="Created by"
                  icon={UserRound}
                  value={project.createdBy.name || project.createdBy.email}
                />
                <Detail
                  label="Created"
                  icon={CalendarDays}
                  value={projectDate(project.createdAt)}
                />
                <Detail
                  label="Workflow"
                  icon={Layers3}
                  value={
                    PROJECT_WORKFLOW_LABELS[project.workflow] ??
                    project.workflow
                  }
                />
              </dl>
            </div>
          </section>

          <section
            className="workspace-panel overflow-hidden"
            aria-labelledby="drawings-heading"
          >
            <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-4 sm:px-6">
              <h2
                id="drawings-heading"
                className="text-sm font-semibold text-slate-900"
              >
                Saved drawings
              </h2>
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-500">
                {project.drawings.length}
              </span>
            </div>
            {project.drawings.length ? (
              <ul className="divide-y divide-slate-100">
                {project.drawings.slice(0, 5).map((drawing) => (
                  <li
                    key={drawing.id}
                    className="flex min-w-0 items-center gap-3 px-5 py-4 sm:px-6"
                  >
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-teal-50 text-teal-700">
                      <DraftingCompass size={17} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-slate-800">
                        {drawing.name}
                      </p>
                      <p className="mt-1 text-[11px] text-slate-400">
                        Revision {drawing.version} ·{" "}
                        {projectDate(drawing.updatedAt)}
                      </p>
                    </div>
                    <span className="text-[10px] font-medium uppercase tracking-wide text-slate-400">
                      {drawing.viewType.toLowerCase()}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="flex flex-col gap-3 px-5 py-7 text-sm text-slate-500 sm:flex-row sm:items-center sm:justify-between sm:px-6">
                <p>Start a layout and save it to this project.</p>
                <Link
                  href={`/projects/${project.id}/drawing`}
                  className="inline-flex items-center gap-1.5 self-start text-xs font-semibold text-teal-700"
                >
                  Open drawing
                  <ArrowRight size={14} />
                </Link>
              </div>
            )}
          </section>

          <section
            className="workspace-panel overflow-hidden"
            aria-labelledby="proposals-heading"
          >
            <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-4 sm:px-6">
              <h2
                id="proposals-heading"
                className="text-sm font-semibold text-slate-900"
              >
                Saved proposal versions
              </h2>
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-500">
                {project.proposals.length}
              </span>
            </div>
            {project.proposals.length ? (
              <ul className="divide-y divide-slate-100">
                {project.proposals.slice(0, 5).map((proposal) => (
                  <li
                    key={proposal.id}
                    className="flex items-center gap-3 px-5 py-4 sm:px-6"
                  >
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-500">
                      <FileText size={17} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-slate-800">
                        Version {proposal.version}
                      </p>
                      <p className="mt-1 text-[11px] text-slate-400">
                        {projectDate(proposal.createdAt)}
                      </p>
                    </div>
                    <span className="text-xs capitalize text-slate-500">
                      {proposal.status.toLowerCase().replace(/_/g, " ")}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="px-5 py-7 sm:px-6">
                <p className="text-sm text-slate-500">
                  No saved proposal versions yet.
                </p>
                <p className="mt-1.5 text-xs leading-5 text-slate-400">
                  Prepare your project letter from the workspace above.
                </p>
              </div>
            )}
          </section>
        </div>

        <aside className="space-y-5">
          <section
            className="workspace-panel p-5 sm:p-6"
            aria-labelledby="saved-summary-heading"
          >
            <div className="flex items-center gap-2">
              <ClipboardList size={17} className="text-teal-700" />
              <h2
                id="saved-summary-heading"
                className="text-sm font-semibold text-slate-900"
              >
                Saved BOQ summary
              </h2>
            </div>
            <p className="mt-2 text-xs leading-5 text-slate-500">
              Based on {project.boqItems.length} items saved to this project.
            </p>
            <dl className="mt-6 space-y-3 text-sm">
              <div className="flex items-center justify-between gap-3">
                <dt className="text-slate-500">Subtotal</dt>
                <dd className="font-medium tabular-nums text-slate-700">
                  {projectMoney(project.totals.subtotal, currency)}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-slate-500">Tax ({project.taxRate}%)</dt>
                <dd className="font-medium tabular-nums text-slate-700">
                  {projectMoney(project.totals.taxAmount, currency)}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3 border-t border-slate-100 pt-4">
                <dt className="font-semibold text-slate-900">Saved total</dt>
                <dd className="text-lg font-semibold tabular-nums tracking-tight text-slate-900">
                  {projectMoney(project.totals.total, currency)}
                </dd>
              </div>
            </dl>
            <Link
              href={`/projects/${project.id}/boq`}
              className="workspace-button-secondary mt-6 w-full justify-center"
            >
              Review quantities
              <ArrowRight size={15} />
            </Link>
          </section>

          <section
            className="workspace-panel p-5 sm:p-6"
            aria-labelledby="project-status-heading"
          >
            <h2
              id="project-status-heading"
              className="text-sm font-semibold text-slate-900"
            >
              Project status
            </h2>
            <p className="mt-2 text-xs leading-5 text-slate-500">
              Keep the team informed as this project progresses.
            </p>
            {canEdit ? (
              <>
                <label htmlFor="project-status" className="sr-only">
                  Project status
                </label>
                <div className="relative mt-4">
                  <select
                    id="project-status"
                    value={
                      updateProject.isPending
                        ? (updateProject.variables?.status ?? project.status)
                        : project.status
                    }
                    disabled={updateProject.isPending}
                    onChange={(event) => {
                      setStatusMessage("");
                      updateProject.mutate({
                        id: project.id,
                        status: event.target.value as ProjectStatusValue,
                      });
                    }}
                    className="workspace-input w-full disabled:opacity-60"
                  >
                    {PROJECT_STATUSES.map((value) => (
                      <option key={value} value={value}>
                        {PROJECT_STATUS_LABELS[value]}
                      </option>
                    ))}
                  </select>
                  {updateProject.isPending && (
                    <Loader2
                      size={15}
                      className="absolute right-8 top-1/2 -translate-y-1/2 animate-spin text-teal-700"
                    />
                  )}
                </div>
                <p
                  role={updateProject.isError ? "alert" : "status"}
                  aria-live="polite"
                  className={`mt-3 text-xs ${updateProject.isError ? "text-red-600" : "text-teal-700"}`}
                >
                  {statusMessage ||
                    (updateProject.isPending ? "Saving status…" : "")}
                </p>
              </>
            ) : (
              <div className="mt-4 flex items-center gap-2 text-sm text-slate-600">
                <CheckCircle2 size={16} className="text-teal-600" />
                {PROJECT_STATUS_LABELS[project.status]}
              </div>
            )}
          </section>

          <div className="rounded-xl border border-slate-200/70 bg-slate-100/50 px-5 py-4">
            <p className="text-xs font-medium text-slate-600">
              Keep each stage up to date.
            </p>
            <p className="mt-2 text-xs leading-5 text-slate-500">
              Save your work in each editor before moving to the next stage. You
              can return here at any time.
            </p>
          </div>
        </aside>
      </div>
    </div>
  );
}

function Detail({
  label,
  value,
  icon: Icon,
}: {
  label: string;
  value: ReactNode;
  icon: typeof Building2;
}) {
  return (
    <div className="min-w-0">
      <dt className="flex items-center gap-1.5 text-[11px] font-medium text-slate-400">
        <Icon size={13} />
        {label}
      </dt>
      <dd className="mt-1.5 break-words text-sm text-slate-700">{value}</dd>
    </div>
  );
}
