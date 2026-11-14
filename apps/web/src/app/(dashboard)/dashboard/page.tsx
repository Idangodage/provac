"use client";

import {
  ArrowDown,
  ArrowRight,
  Building2,
  Check,
  ChevronDown,
  FileText,
  FolderOpen,
  LayoutGrid,
  List,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

import {
  PROJECT_STATUSES,
  PROJECT_STATUS_LABELS,
  PROJECT_STATUS_STYLES,
  PROJECT_WORKFLOW_LABELS,
  projectContinueLink,
  projectDate,
  type ProjectStatusValue,
} from "@/lib/project-presentation";
import { trpc } from "@/lib/trpc";
import { useWorkspaceOrganization } from "@/lib/use-workspace-organization";

type ProjectRow = {
  id: string;
  name: string;
  clientName: string | null;
  workflow: string;
  status: ProjectStatusValue;
  updatedAt: Date | string;
  _count: { drawings: number; boqItems: number; proposals: number };
};

export default function DashboardPage() {
  const workspace = useWorkspaceOrganization();
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [status, setStatus] = useState<ProjectStatusValue | "ALL">("ALL");
  const [view, setView] = useState<"grid" | "list">("grid");

  useEffect(() => {
    const timer = window.setTimeout(
      () => setDebouncedSearch(search.trim()),
      250,
    );
    return () => window.clearTimeout(timer);
  }, [search]);

  const projectsQuery = trpc.project.list.useInfiniteQuery(
    {
      limit: 12,
      search: debouncedSearch || undefined,
      status: status === "ALL" ? undefined : status,
    },
    { enabled: workspace.isReady, getNextPageParam: (page) => page.nextCursor },
  );
  const projects =
    projectsQuery.data?.pages.flatMap((page) => page.projects) ?? [];
  const canCreate = workspace.organization?.role !== "VIEWER";
  const hasFilters = !!search.trim() || status !== "ALL";
  const resetFilters = () => {
    setSearch("");
    setDebouncedSearch("");
    setStatus("ALL");
  };
  const metrics = [
    { label: "Projects shown", value: projects.length, icon: FolderOpen },
    {
      label: "Drawings in view",
      value: projects.reduce(
        (sum, project) => sum + project._count.drawings,
        0,
      ),
      icon: LayoutGrid,
    },
    {
      label: "BOQ items in view",
      value: projects.reduce(
        (sum, project) => sum + project._count.boqItems,
        0,
      ),
      icon: List,
    },
    {
      label: "Proposal versions",
      value: projects.reduce(
        (sum, project) => sum + project._count.proposals,
        0,
      ),
      icon: FileText,
    },
  ];

  if (workspace.error)
    return (
      <div className="workspace-page">
        <ErrorState
          title="Your workspace could not be loaded"
          retry={() => {
            void workspace.refetch();
          }}
        />
      </div>
    );
  if (
    workspace.isLoading ||
    (!workspace.isReady && workspace.organizations?.length)
  )
    return (
      <div
        className="workspace-page"
        aria-busy="true"
        aria-label="Loading projects"
      >
        <DashboardSkeleton />
      </div>
    );
  if (!workspace.organizations?.length)
    return (
      <div className="workspace-page">
        <div className="workspace-panel mx-auto flex max-w-2xl flex-col items-center px-6 py-16 text-center sm:py-24">
          <div className="mb-6 flex h-16 w-16 items-center justify-center rounded-2xl bg-teal-50 text-teal-700">
            <Building2 size={28} />
          </div>
          <p className="workspace-eyebrow">Your workspace starts here</p>
          <h1 className="mt-3 text-3xl font-semibold tracking-tight text-slate-900">
            A place for your next project.
          </h1>
          <p className="mx-auto mt-4 max-w-md text-sm leading-6 text-slate-500">
            Create an organization to keep your HVAC designs, estimates and
            project documents together.
          </p>
          <Link
            href="/onboarding/organization"
            className="workspace-button-primary mt-8"
          >
            <Plus size={17} />
            Create organization
          </Link>
        </div>
      </div>
    );

  return (
    <div className="workspace-page space-y-7">
      <header className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="workspace-eyebrow">Project workspace</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight text-slate-950 sm:text-4xl">
            Your projects
          </h1>
          <p className="mt-3 max-w-xl text-sm leading-6 text-slate-500">
            Design, quantities and proposals for {workspace.organization?.name}.
          </p>
        </div>
        {canCreate && (
          <Link
            href="/projects/new"
            className="workspace-button-primary self-start sm:self-auto"
          >
            <Plus size={18} />
            New project
          </Link>
        )}
      </header>
      <section
        aria-label="Summary of the projects shown"
        className="grid grid-cols-2 gap-3 lg:grid-cols-4"
      >
        {metrics.map(({ label, value, icon: Icon }) => (
          <div
            key={label}
            className="workspace-panel flex items-center justify-between gap-2 p-4 sm:p-5"
          >
            <div>
              <p className="text-xs font-medium text-slate-500">{label}</p>
              <p className="mt-2 text-2xl font-semibold tabular-nums tracking-tight text-slate-900">
                {projectsQuery.isLoading ? (
                  <span className="inline-block h-7 w-10 animate-pulse rounded bg-slate-100" />
                ) : (
                  value.toLocaleString()
                )}
              </p>
            </div>
            <Icon
              className="hidden text-slate-300 sm:block"
              size={22}
              strokeWidth={1.5}
            />
          </div>
        ))}
      </section>
      <section aria-labelledby="project-list-heading" className="space-y-4">
        <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
          <div>
            <h2
              id="project-list-heading"
              className="text-base font-semibold text-slate-900"
            >
              Project library
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              Most recently updated first
              {projectsQuery.hasNextPage ? " · More projects available" : ""}
            </p>
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <div className="relative w-full min-w-0 sm:w-auto sm:min-w-64 sm:flex-1">
              <Search
                size={17}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
              />
              <input
                type="search"
                aria-label="Search projects by name or client"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search name or client"
                className="workspace-input w-full pl-10"
              />
            </div>
            <div className="relative min-w-0">
              <SlidersHorizontal
                size={15}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
              />
              <select
                aria-label="Filter projects by status"
                value={status}
                onChange={(event) =>
                  setStatus(event.target.value as ProjectStatusValue | "ALL")
                }
                className="workspace-input max-w-full appearance-none pl-9 pr-8"
              >
                <option value="ALL">All statuses</option>
                {PROJECT_STATUSES.map((value) => (
                  <option key={value} value={value}>
                    {PROJECT_STATUS_LABELS[value]}
                  </option>
                ))}
              </select>
              <ChevronDown
                size={14}
                className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400"
              />
            </div>
            <div
              role="group"
              aria-label="Project display"
              className="flex rounded-lg border border-slate-200 bg-white p-1"
            >
              {(["grid", "list"] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  aria-label={`${mode === "grid" ? "Grid" : "List"} view`}
                  aria-pressed={view === mode}
                  onClick={() => setView(mode)}
                  className={`rounded-md p-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 ${view === mode ? "bg-slate-100 text-slate-900" : "text-slate-400 hover:text-slate-700"}`}
                >
                  {mode === "grid" ? (
                    <LayoutGrid size={16} />
                  ) : (
                    <List size={16} />
                  )}
                </button>
              ))}
            </div>
          </div>
        </div>
        {hasFilters && (
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <span>Filtered results</span>
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 py-1.5 font-medium text-slate-600 hover:border-teal-300 hover:text-teal-700"
            >
              <X size={12} />
              Clear filters
            </button>
          </div>
        )}
        {projectsQuery.isError && projects.length === 0 ? (
          <ErrorState
            title="Projects could not be loaded"
            retry={() => {
              void projectsQuery.refetch();
            }}
          />
        ) : projectsQuery.isLoading ? (
          <ProjectSkeletons />
        ) : projects.length === 0 ? (
          <div className="workspace-panel flex flex-col items-center px-6 py-16 text-center">
            <div className="mb-5 flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-50 text-slate-400">
              {hasFilters ? <Search size={25} /> : <FolderOpen size={25} />}
            </div>
            <h3 className="text-lg font-semibold text-slate-900">
              {hasFilters
                ? "No matching projects"
                : "Your first project starts here"}
            </h3>
            <p className="mt-2 max-w-sm text-sm leading-6 text-slate-500">
              {hasFilters
                ? "Try another project name, client or status."
                : "Choose a design, BOQ or quick proposal workflow and keep every step in one project."}
            </p>
            {hasFilters ? (
              <button
                type="button"
                onClick={resetFilters}
                className="workspace-button-secondary mt-6"
              >
                Clear filters
              </button>
            ) : canCreate ? (
              <Link
                href="/projects/new"
                className="workspace-button-primary mt-6"
              >
                <Plus size={17} />
                Create a project
              </Link>
            ) : (
              <p className="mt-5 text-xs text-slate-500">
                An organization member can create a project for you to review.
              </p>
            )}
          </div>
        ) : view === "grid" ? (
          <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
            {projects.map((project) => (
              <ProjectCard key={project.id} project={project} />
            ))}
          </div>
        ) : (
          <ProjectList projects={projects} />
        )}
        {projectsQuery.isError && projects.length > 0 && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900"
          >
            <p>
              The project list could not be updated. The projects already loaded
              are still shown.
            </p>
            <button
              type="button"
              onClick={() => {
                void projectsQuery.refetch();
              }}
              className="inline-flex min-h-8 items-center gap-1.5 rounded font-semibold text-amber-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-600"
            >
              <RefreshCw size={13} />
              Try again
            </button>
          </div>
        )}
        {projectsQuery.hasNextPage && !projectsQuery.isError && (
          <div className="flex flex-col items-center gap-3 py-3">
            <button
              type="button"
              onClick={() => {
                void projectsQuery.fetchNextPage();
              }}
              disabled={projectsQuery.isFetchingNextPage}
              className="workspace-button-secondary"
            >
              {projectsQuery.isFetchingNextPage ? (
                <Loader2 size={16} className="animate-spin" />
              ) : (
                <ArrowDown size={16} />
              )}
              Load more projects
            </button>
            <p className="text-xs text-slate-400">
              Showing {projects.length} projects. Summary counts reflect this
              view.
            </p>
          </div>
        )}
        <p role="status" aria-live="polite" className="sr-only">
          {projectsQuery.isFetching
            ? "Loading projects"
            : `${projects.length} projects shown`}
        </p>
      </section>
      <aside className="flex flex-col gap-3 rounded-xl border border-teal-100 bg-teal-50/50 px-5 py-4 sm:flex-row sm:items-center sm:gap-4">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white text-teal-700">
          <Check size={18} />
        </div>
        <div>
          <p className="text-sm font-medium text-teal-950">
            Pick up where your project left off.
          </p>
          <p className="mt-1 text-xs leading-5 text-teal-800/75">
            Open a project overview to review its drawings, saved quantities and
            document versions.
          </p>
        </div>
      </aside>
    </div>
  );
}

function ProjectCard({ project }: { project: ProjectRow }) {
  const next = projectContinueLink(project);
  return (
    <article className="workspace-panel group flex min-w-0 flex-col overflow-hidden transition-shadow hover:shadow-md">
      <div className="flex items-center justify-between gap-3 px-5 pt-5">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-teal-100 bg-teal-50/70 text-teal-700">
          <Building2 size={21} strokeWidth={1.6} />
        </div>
        <StatusBadge status={project.status} />
      </div>
      <div className="flex-1 px-5 pb-5 pt-4">
        <p className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
          {PROJECT_WORKFLOW_LABELS[project.workflow] ?? project.workflow}
        </p>
        <h3 className="mt-2 break-words text-lg font-semibold tracking-tight text-slate-900">
          <Link
            href={`/projects/${project.id}`}
            className="rounded hover:text-teal-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500"
          >
            {project.name}
          </Link>
        </h3>
        <p className="mt-1.5 truncate text-sm text-slate-500">
          {project.clientName || "No client added"}
        </p>
        <div className="mt-5 grid grid-cols-3 gap-2 border-y border-slate-100 py-3">
          {[
            { label: "Drawings", value: project._count.drawings },
            { label: "BOQ items", value: project._count.boqItems },
            { label: "Proposals", value: project._count.proposals },
          ].map(({ label, value }) => (
            <div key={label}>
              <p className="text-base font-semibold tabular-nums text-slate-800">
                {value}
              </p>
              <p className="mt-0.5 text-[10px] text-slate-500">{label}</p>
            </div>
          ))}
        </div>
        <p className="mt-3 text-[11px] text-slate-400">
          Updated{" "}
          <time
            dateTime={
              typeof project.updatedAt === "string"
                ? project.updatedAt
                : project.updatedAt.toISOString()
            }
          >
            {projectDate(project.updatedAt)}
          </time>
        </p>
      </div>
      <div className="flex items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/50 px-5 py-3">
        <Link
          href={`/projects/${project.id}`}
          className="rounded text-xs font-medium text-slate-500 hover:text-teal-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500"
        >
          Overview
        </Link>
        <Link
          href={next.href}
          className="inline-flex items-center gap-1.5 rounded text-xs font-semibold text-teal-700 hover:text-teal-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500"
        >
          {next.label}
          <ArrowRight size={14} />
        </Link>
      </div>
    </article>
  );
}

function StatusBadge({ status }: { status: ProjectStatusValue }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 text-[11px] font-medium ${PROJECT_STATUS_STYLES[status]}`}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
      {PROJECT_STATUS_LABELS[status]}
    </span>
  );
}

function ProjectList({ projects }: { projects: ProjectRow[] }) {
  return (
    <div className="workspace-panel overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[680px] text-left text-sm">
          <caption className="sr-only">
            Projects in the selected workspace
          </caption>
          <thead className="border-b border-slate-100 bg-slate-50/70 text-[11px] uppercase tracking-wider text-slate-500">
            <tr>
              <th scope="col" className="px-5 py-3 font-medium">
                Project
              </th>
              <th scope="col" className="px-4 py-3 font-medium">
                Status
              </th>
              <th scope="col" className="px-4 py-3 font-medium">
                Workflow
              </th>
              <th scope="col" className="px-4 py-3 font-medium">
                Updated
              </th>
              <th scope="col" className="px-5 py-3 font-medium">
                <span className="sr-only">Open project</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {projects.map((project) => (
              <tr key={project.id} className="hover:bg-slate-50/60">
                <td className="px-5 py-4">
                  <Link
                    href={`/projects/${project.id}`}
                    className="font-semibold text-slate-900 hover:text-teal-700"
                  >
                    {project.name}
                  </Link>
                  <p className="mt-1 text-xs text-slate-500">
                    {project.clientName || "No client added"}
                  </p>
                </td>
                <td className="px-4 py-4">
                  <StatusBadge status={project.status} />
                </td>
                <td className="px-4 py-4 text-xs text-slate-500">
                  {PROJECT_WORKFLOW_LABELS[project.workflow]}
                </td>
                <td className="whitespace-nowrap px-4 py-4 text-xs text-slate-500">
                  {projectDate(project.updatedAt)}
                </td>
                <td className="px-5 py-4">
                  <Link
                    href={`/projects/${project.id}`}
                    aria-label={`Open ${project.name}`}
                    className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:border-teal-200 hover:text-teal-700"
                  >
                    <ArrowRight size={16} />
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ErrorState({ title, retry }: { title: string; retry: () => void }) {
  return (
    <div
      role="alert"
      className="workspace-panel flex flex-col items-center px-6 py-14 text-center"
    >
      <RefreshCw className="mb-4 text-slate-400" size={27} />
      <h2 className="text-lg font-semibold text-slate-900">{title}</h2>
      <p className="mt-2 text-sm text-slate-500">
        Check your connection and try again.
      </p>
      <button
        type="button"
        onClick={retry}
        className="workspace-button-secondary mt-6"
      >
        <RefreshCw size={15} />
        Try again
      </button>
    </div>
  );
}

function ProjectSkeletons() {
  return (
    <div
      aria-label="Loading projects"
      aria-busy="true"
      className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3"
    >
      {Array.from({ length: 6 }, (_, index) => (
        <div key={index} className="workspace-panel space-y-5 p-5">
          <div className="h-11 w-11 animate-pulse rounded-xl bg-slate-100" />
          <div className="h-5 w-3/4 animate-pulse rounded bg-slate-100" />
          <div className="h-3 w-1/2 animate-pulse rounded bg-slate-100" />
          <div className="h-16 animate-pulse rounded-lg bg-slate-50" />
        </div>
      ))}
    </div>
  );
}

function DashboardSkeleton() {
  return (
    <div className="space-y-8">
      <div className="h-10 w-56 animate-pulse rounded-lg bg-slate-200/60" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, index) => (
          <div key={index} className="workspace-panel h-24 animate-pulse" />
        ))}
      </div>
      <ProjectSkeletons />
    </div>
  );
}
