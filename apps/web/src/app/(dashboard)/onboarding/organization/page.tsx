"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import {
  ArrowRight,
  Building2,
  Check,
  FolderKanban,
  Loader2,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { AuthInput, AuthNotice } from "@/components/auth/AuthShell";
import { useOrganization } from "@/lib/organization-context";
import { trpc } from "@/lib/trpc";

const schema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Enter your organization name.")
    .max(100, "Use no more than 100 characters."),
  slug: z
    .string()
    .min(3, "Use at least three characters.")
    .max(50, "Use no more than 50 characters.")
    .regex(/^[a-z0-9-]+$/, "Use lowercase letters, numbers and hyphens."),
});
type FormData = z.infer<typeof schema>;
function suggestedSlug(name: string) {
  return name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .slice(0, 50);
}

export default function OnboardingOrganizationPage() {
  const router = useRouter();
  const utils = trpc.useUtils();
  const { setOrganizationId } = useOrganization();
  const [error, setError] = useState<string | null>(null);
  const [slugEdited, setSlugEdited] = useState(false);
  const {
    register,
    handleSubmit,
    setValue,
    getValues,
    formState: { errors },
  } = useForm<FormData>({ resolver: zodResolver(schema) });
  const createOrganization = trpc.organization.create.useMutation({
    onSuccess: (organization) => {
      utils.user.getOrganizations.setData(undefined, (previous) => [
        ...(previous ?? []).filter((item) => item.id !== organization.id),
        { ...organization, role: "OWNER" as const },
      ]);
      setOrganizationId(organization.id);
      void utils.user.getOrganizations.invalidate();
      router.replace("/dashboard");
    },
    onError: (issue) => setError(issue.message),
  });
  const onSubmit = (data: FormData) => {
    setError(null);
    createOrganization.mutate(data);
  };

  return (
    <div className="workspace-page mx-auto max-w-4xl py-5 sm:py-10">
      <div className="mb-9 flex items-center gap-2 text-xs font-medium text-slate-400">
        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-teal-700 text-white">
          1
        </span>
        <span className="text-teal-800">Organization</span>
        <span className="mx-2 h-px w-8 bg-slate-200" />
        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-slate-100">
          2
        </span>
        <span>Your first project</span>
      </div>
      <div className="mb-8">
        <p className="workspace-eyebrow mb-2">Make yourself at home</p>
        <h1 className="text-3xl font-semibold tracking-tight text-slate-950">
          A workspace for your team.
        </h1>
        <p className="mt-3 max-w-xl text-sm leading-6 text-slate-500">
          Set up your organization to bring your HVAC projects, drawings and
          documents together.
        </p>
      </div>
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_260px]">
        <form
          onSubmit={handleSubmit(onSubmit)}
          noValidate
          aria-label="Create organization"
          aria-busy={createOrganization.isPending}
          className="workspace-panel space-y-6 p-6 sm:p-8"
        >
          <div className="flex items-center gap-3 border-b border-slate-100 pb-5">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
              <Building2 size={21} aria-hidden="true" />
            </span>
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Organization details
              </h2>
              <p className="mt-1 text-xs text-slate-500">
                Use your company or team name.
              </p>
            </div>
          </div>
          {error && <AuthNotice>{error}</AuthNotice>}
          <AuthInput
            {...register("name", {
              onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
                if (!slugEdited)
                  setValue("slug", suggestedSlug(event.target.value));
              },
            })}
            id="organization-name"
            label="Organization name"
            autoComplete="organization"
            placeholder="e.g. Northline Mechanical"
            maxLength={100}
            required
            error={errors.name?.message}
          />
          <div>
            <AuthInput
              {...register("slug", { onChange: () => setSlugEdited(true) })}
              id="organization-slug"
              label="Workspace identifier"
              autoComplete="off"
              spellCheck={false}
              placeholder="northline-mechanical"
              maxLength={50}
              required
              hint="A unique identifier using lowercase letters, numbers and hyphens."
              error={errors.slug?.message}
            />
            {slugEdited && (
              <button
                type="button"
                onClick={() => {
                  setValue("slug", suggestedSlug(getValues("name") || ""), {
                    shouldValidate: true,
                  });
                  setSlugEdited(false);
                }}
                className="mt-2 rounded text-xs font-medium text-teal-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
              >
                Use a suggestion from the name
              </button>
            )}
          </div>
          <div className="border-t border-slate-100 pt-5">
            <button
              type="submit"
              disabled={createOrganization.isPending}
              className="workspace-button-primary w-full justify-center"
            >
              {createOrganization.isPending ? (
                <Loader2
                  size={16}
                  className="animate-spin"
                  aria-hidden="true"
                />
              ) : (
                <ArrowRight size={16} aria-hidden="true" />
              )}
              {createOrganization.isPending
                ? "Creating organization…"
                : "Create organization"}
            </button>
          </div>
        </form>
        <aside className="space-y-6 px-1 py-4" aria-label="Next steps">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-500">
            <FolderKanban size={20} aria-hidden="true" />
          </div>
          <h2 className="text-sm font-semibold text-slate-900">
            A good foundation.
          </h2>
          <div className="space-y-4">
            {[
              "Keep projects under one organization.",
              "Move between drawings, quantities and documents.",
              "Choose the right starting point for each project.",
            ].map((item) => (
              <p
                key={item}
                className="flex gap-2.5 text-xs leading-6 text-slate-500"
              >
                <Check
                  size={14}
                  className="mt-1 shrink-0 text-teal-700"
                  aria-hidden="true"
                />
                {item}
              </p>
            ))}
          </div>
          <p className="border-t border-slate-200 pt-5 text-xs leading-5 text-slate-400">
            You can edit organization details from Settings later.
          </p>
        </aside>
      </div>
    </div>
  );
}
