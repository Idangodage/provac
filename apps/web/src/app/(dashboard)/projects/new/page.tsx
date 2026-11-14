"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  ClipboardList,
  DraftingCompass,
  FileText,
  Loader2,
  LockKeyhole,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { AuthInput, AuthNotice } from "@/components/auth/AuthShell";
import { getOrganizationId } from "@/lib/organization-context";
import { trpc } from "@/lib/trpc";
import { useWorkspaceOrganization } from "@/lib/use-workspace-organization";

const projectSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Give your project a name.")
    .max(200, "Use no more than 200 characters."),
  description: z
    .string()
    .max(1000, "Use no more than 1,000 characters.")
    .optional(),
  clientName: z
    .string()
    .max(200, "Use no more than 200 characters.")
    .optional(),
  clientEmail: z
    .string()
    .email("Enter a valid client email.")
    .optional()
    .or(z.literal("")),
  location: z.string().max(500, "Use no more than 500 characters.").optional(),
  workflow: z.enum(["FULL", "BOQ", "QUICK"]).default("FULL"),
});
type ProjectFormData = z.infer<typeof projectSchema>;
const workflows = [
  {
    id: "FULL",
    name: "Design first",
    icon: DraftingCompass,
    description: "Start with equipment, ductwork and your drawing layout.",
    next: "Drawing workspace",
  },
  {
    id: "BOQ",
    name: "Quantities first",
    icon: ClipboardList,
    description: "Begin with a bill of quantities and develop your estimate.",
    next: "Bill of quantities",
  },
  {
    id: "QUICK",
    name: "Document first",
    icon: FileText,
    description: "Start with a covering letter. Add project quantities later.",
    next: "Covering letter",
  },
] as const;

export default function NewProjectPage() {
  const router = useRouter();
  const utils = trpc.useUtils();
  const [error, setError] = useState<string | null>(null);
  const {
    organization,
    isLoading,
    isReady,
    error: organizationError,
    refetch,
  } = useWorkspaceOrganization();
  const {
    register,
    handleSubmit,
    watch,
    formState: { errors },
  } = useForm<ProjectFormData>({
    resolver: zodResolver(projectSchema),
    defaultValues: { workflow: "FULL" },
  });
  const selectedWorkflow =
    workflows.find((workflow) => workflow.id === watch("workflow")) ??
    workflows[0];
  const projectName = watch("name");
  const createProject = trpc.project.create.useMutation({
    onSuccess: (project) => {
      // A request can finish after the user switches to another workspace.
      if (getOrganizationId() !== project.organizationId) return;
      void utils.project.list.invalidate();
      const destination =
        project.workflow === "FULL"
          ? "drawing"
          : project.workflow === "QUICK"
            ? "covering-letter"
            : "boq";
      router.push(`/projects/${project.id}/${destination}`);
    },
    onError: (issue) => setError(issue.message),
  });
  const onSubmit = (data: ProjectFormData) => {
    if (!isReady || !organization) {
      setError("Choose an organization before creating a project.");
      return;
    }
    setError(null);
    createProject.mutate({
      ...data,
      clientEmail: data.clientEmail || undefined,
    });
  };

  if (isLoading)
    return (
      <div
        role="status"
        className="workspace-page flex min-h-64 items-center justify-center gap-3 text-sm text-slate-500"
      >
        <Loader2 size={18} className="animate-spin" aria-hidden="true" />
        Preparing your workspace…
      </div>
    );
  if (organizationError)
    return (
      <div className="workspace-page max-w-xl space-y-4 py-10">
        <AuthNotice>
          We couldn’t load your organization. Your project hasn’t been created.
        </AuthNotice>
        <button
          type="button"
          onClick={() => void refetch()}
          className="workspace-button-secondary"
        >
          Try again
        </button>
      </div>
    );
  if (!organization)
    return (
      <div className="workspace-page max-w-xl py-10">
        <div className="workspace-panel space-y-5 p-8">
          <Building2 size={28} className="text-teal-700" aria-hidden="true" />
          <h1 className="text-2xl font-semibold tracking-tight text-slate-950">
            Create your organization first.
          </h1>
          <p className="text-sm leading-6 text-slate-500">
            Your organization keeps your projects and team together.
          </p>
          <Link
            href="/onboarding/organization"
            className="workspace-button-primary"
          >
            Set up organization
            <ArrowRight size={16} aria-hidden="true" />
          </Link>
        </div>
      </div>
    );
  if (organization.role === "VIEWER")
    return (
      <div className="workspace-page max-w-xl py-10">
        <div className="workspace-panel space-y-5 p-8">
          <LockKeyhole size={28} className="text-teal-700" aria-hidden="true" />
          <h1 className="text-2xl font-semibold tracking-tight text-slate-950">
            You have view access.
          </h1>
          <p className="text-sm leading-6 text-slate-500">
            Ask an owner or administrator to update your role to create projects
            in {organization.name}.
          </p>
          <Link href="/dashboard" className="workspace-button-secondary">
            Back to projects
          </Link>
        </div>
      </div>
    );

  return (
    <div className="workspace-page">
      <Link
        href="/dashboard"
        className="mb-7 inline-flex items-center gap-2 rounded text-xs font-medium text-slate-500 transition hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
      >
        <ArrowLeft size={14} aria-hidden="true" />
        All projects
      </Link>
      <div className="mb-8">
        <p className="workspace-eyebrow mb-2">A new beginning</p>
        <h1 className="text-3xl font-semibold tracking-tight text-slate-950">
          Set your next project in motion.
        </h1>
        <p className="mt-3 max-w-2xl text-sm leading-6 text-slate-500">
          A few details, a clear starting point. You can build out the rest as
          your project develops.
        </p>
      </div>
      <form
        onSubmit={handleSubmit(onSubmit)}
        noValidate
        aria-label="Create project"
        aria-busy={createProject.isPending}
      >
        <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_280px]">
          <div className="space-y-6">
            {error && <AuthNotice>{error}</AuthNotice>}
            <section
              className="workspace-panel p-5 sm:p-7"
              aria-labelledby="workflow-heading"
            >
              <div className="mb-5 flex items-start gap-3">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-xs font-semibold text-slate-500">
                  01
                </span>
                <div>
                  <h2
                    id="workflow-heading"
                    className="text-sm font-semibold text-slate-900"
                  >
                    Choose your starting point
                  </h2>
                  <p className="mt-1 text-xs leading-5 text-slate-500">
                    Every workflow belongs to the same project workspace.
                  </p>
                </div>
              </div>
              <fieldset>
                <legend className="sr-only">Project workflow</legend>
                <div className="grid gap-3 md:grid-cols-3">
                  {workflows.map((workflow) => {
                    const Icon = workflow.icon;
                    const selected = selectedWorkflow.id === workflow.id;
                    return (
                      <label
                        key={workflow.id}
                        className={`relative flex cursor-pointer flex-col rounded-xl border p-4 transition focus-within:outline-none focus-within:ring-2 focus-within:ring-teal-600 focus-within:ring-offset-2 ${selected ? "border-teal-600 bg-teal-50/60" : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50"}`}
                      >
                        <input
                          {...register("workflow")}
                          type="radio"
                          value={workflow.id}
                          className="sr-only"
                        />
                        <span
                          className={`mb-5 flex h-9 w-9 items-center justify-center rounded-lg ${selected ? "bg-teal-100 text-teal-800" : "bg-slate-100 text-slate-500"}`}
                        >
                          <Icon size={19} aria-hidden="true" />
                        </span>
                        <span className="text-sm font-semibold text-slate-900">
                          {workflow.name}
                        </span>
                        <span className="mt-2 text-xs leading-5 text-slate-500">
                          {workflow.description}
                        </span>
                        {selected && (
                          <span className="absolute right-3 top-3 flex h-5 w-5 items-center justify-center rounded-full bg-teal-700 text-white">
                            <Check size={12} aria-hidden="true" />
                          </span>
                        )}
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            </section>
            <section
              className="workspace-panel p-5 sm:p-7"
              aria-labelledby="details-heading"
            >
              <div className="mb-6 flex items-start gap-3">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-xs font-semibold text-slate-500">
                  02
                </span>
                <div>
                  <h2
                    id="details-heading"
                    className="text-sm font-semibold text-slate-900"
                  >
                    Project details
                  </h2>
                  <p className="mt-1 text-xs leading-5 text-slate-500">
                    Only the project name is required.
                  </p>
                </div>
              </div>
              <div className="space-y-5">
                <AuthInput
                  {...register("name")}
                  id="project-name"
                  label="Project name *"
                  autoComplete="off"
                  maxLength={200}
                  placeholder="e.g. Riverside Office · HVAC Fit-out"
                  error={errors.name?.message}
                  required
                />
                <div className="grid gap-5 sm:grid-cols-2">
                  <AuthInput
                    {...register("clientName")}
                    id="project-client"
                    label="Client name"
                    autoComplete="organization"
                    placeholder="Company or client"
                    error={errors.clientName?.message}
                  />
                  <AuthInput
                    {...register("clientEmail")}
                    id="project-client-email"
                    label="Client email"
                    type="email"
                    inputMode="email"
                    autoComplete="email"
                    placeholder="client@company.com"
                    error={errors.clientEmail?.message}
                  />
                </div>
                <AuthInput
                  {...register("location")}
                  id="project-location"
                  label="Project location"
                  autoComplete="street-address"
                  placeholder="Site address or city"
                  error={errors.location?.message}
                />
                <div>
                  <label
                    htmlFor="project-description"
                    className="mb-2 block text-sm font-medium text-slate-700"
                  >
                    Brief / project notes
                  </label>
                  <textarea
                    {...register("description")}
                    id="project-description"
                    rows={3}
                    maxLength={1000}
                    aria-invalid={Boolean(errors.description)}
                    aria-describedby={
                      errors.description
                        ? "project-description-error"
                        : undefined
                    }
                    className="workspace-input resize-y"
                    placeholder="Scope, design intent or anything your team should know…"
                  />
                  {errors.description && (
                    <p
                      id="project-description-error"
                      className="mt-2 text-xs text-red-700"
                    >
                      {errors.description.message}
                    </p>
                  )}
                </div>
              </div>
            </section>
            <div className="flex flex-col-reverse justify-end gap-3 border-t border-slate-200 pt-5 sm:flex-row">
              <Link
                href="/dashboard"
                className="workspace-button-secondary justify-center"
              >
                Cancel
              </Link>
              <button
                type="submit"
                disabled={!isReady || createProject.isPending}
                className="workspace-button-primary justify-center"
              >
                {createProject.isPending ? (
                  <Loader2
                    size={16}
                    className="animate-spin"
                    aria-hidden="true"
                  />
                ) : (
                  <ArrowRight size={16} aria-hidden="true" />
                )}
                {createProject.isPending
                  ? "Creating project…"
                  : "Create project"}
              </button>
            </div>
          </div>
          <aside
            className="workspace-panel hidden overflow-hidden xl:block"
            aria-label="Project setup summary"
          >
            <div className="border-b border-slate-100 px-5 py-4">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                At a glance
              </h2>
            </div>
            <div className="space-y-6 p-5">
              <div>
                <p className="text-[11px] font-medium uppercase tracking-wide text-slate-400">
                  Project
                </p>
                <p className="mt-2 break-words text-sm font-semibold text-slate-900">
                  {projectName?.trim() || "Your next project"}
                </p>
              </div>
              <div>
                <p className="text-[11px] font-medium uppercase tracking-wide text-slate-400">
                  Organization
                </p>
                <p className="mt-2 break-words text-sm text-slate-700">
                  {organization.name}
                </p>
              </div>
              <div>
                <p className="text-[11px] font-medium uppercase tracking-wide text-slate-400">
                  Opens after creation
                </p>
                <p className="mt-2 flex items-center gap-2 text-sm text-teal-800">
                  <selectedWorkflow.icon size={16} aria-hidden="true" />
                  {selectedWorkflow.next}
                </p>
              </div>
            </div>
            <div className="border-t border-slate-100 bg-slate-50 px-5 py-4 text-xs leading-5 text-slate-500">
              You can return to all your project tools from the project
              overview.
            </div>
          </aside>
        </div>
      </form>
    </div>
  );
}
