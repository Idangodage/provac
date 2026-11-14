"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import {
  AlertCircle,
  ArrowUpRight,
  Building2,
  Check,
  ChevronRight,
  Globe2,
  Loader2,
  LockKeyhole,
  Mail,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  Users,
  UserRound,
} from "lucide-react";
import Link from "next/link";
import { useSession } from "next-auth/react";
import { useEffect } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { trpc } from "@/lib/trpc";
import { useWorkspaceOrganization } from "@/lib/use-workspace-organization";

const schema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Enter an organization name.")
    .max(100, "Use 100 characters or fewer."),
  address: z.string().trim().max(500, "Use 500 characters or fewer."),
  phone: z.string().trim().max(50, "Use 50 characters or fewer."),
  website: z
    .string()
    .trim()
    .refine((value) => {
      if (!value) return true;
      try {
        return ["https:", "http:"].includes(new URL(value).protocol);
      } catch {
        return false;
      }
    }, "Enter a full website address starting with https://."),
  currency: z
    .string()
    .trim()
    .regex(
      /^[A-Z]{3}$/,
      "Use a three-letter currency code, such as USD or EUR.",
    ),
  timezone: z
    .string()
    .trim()
    .min(1, "Enter a time zone.")
    .refine((value) => {
      try {
        new Intl.DateTimeFormat(undefined, { timeZone: value }).format();
        return true;
      } catch {
        return false;
      }
    }, "Use a time zone such as Europe/Helsinki or UTC."),
});
type WorkspaceForm = z.infer<typeof schema>;
const currencies = [
  "AED",
  "AUD",
  "BHD",
  "CAD",
  "CHF",
  "CNY",
  "DKK",
  "EUR",
  "GBP",
  "INR",
  "JPY",
  "KRW",
  "LKR",
  "MYR",
  "NOK",
  "NZD",
  "OMR",
  "QAR",
  "SAR",
  "SEK",
  "SGD",
  "USD",
  "ZAR",
];
const timezones = [
  "UTC",
  "Europe/Helsinki",
  "Europe/London",
  "Europe/Berlin",
  "Asia/Dubai",
  "Asia/Riyadh",
  "Asia/Colombo",
  "Asia/Kolkata",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Australia/Sydney",
  "America/New_York",
  "America/Chicago",
  "America/Los_Angeles",
];
const roleLabels: Record<string, string> = {
  OWNER: "Owner",
  ADMIN: "Admin",
  MEMBER: "Member",
  VIEWER: "Viewer",
};

export default function SettingsPage() {
  const { data: session } = useSession();
  const workspace = useWorkspaceOrganization();
  const utils = trpc.useUtils();
  const organization = workspace.organization;
  const canEdit =
    organization?.role === "OWNER" || organization?.role === "ADMIN";
  const membersQuery = trpc.organization.getMembers.useQuery(undefined, {
    enabled: workspace.isReady,
  });
  const form = useForm<WorkspaceForm>({
    resolver: zodResolver(schema),
    defaultValues: {
      name: "",
      address: "",
      phone: "",
      website: "",
      currency: "USD",
      timezone: "UTC",
    },
  });
  const {
    register,
    reset,
    handleSubmit,
    formState: { errors, isDirty },
  } = form;
  const updateOrganization = trpc.organization.update.useMutation({
    onSuccess: (updated) => {
      utils.user.getOrganizations.setData(undefined, (previous) =>
        previous?.map((entry) =>
          entry.id === updated.id ? { ...entry, ...updated } : entry,
        ),
      );
      reset(toForm(updated));
      void utils.organization.getCurrent.invalidate();
    },
  });

  useEffect(() => {
    if (organization && !isDirty) reset(toForm(organization));
  }, [organization, isDirty, reset]);

  const submit = handleSubmit((values) => {
    if (!canEdit || !workspace.isReady) return;
    updateOrganization.mutate({
      ...values,
      address: values.address || null,
      phone: values.phone || null,
      website: values.website || null,
    });
  });

  return (
    <div className="workspace-page space-y-7">
      <header>
        <p className="workspace-eyebrow">Workspace preferences</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-slate-950 sm:text-4xl">
          Settings
        </h1>
        <p className="mt-3 text-sm leading-6 text-slate-500">
          Manage your organization details and see who shares your workspace.
        </p>
      </header>
      <div className="grid items-start gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <section
            className="workspace-panel overflow-hidden"
            aria-labelledby="organization-settings-heading"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-5 sm:px-6">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
                  <Building2 size={20} />
                </div>
                <div>
                  <h2
                    id="organization-settings-heading"
                    className="text-sm font-semibold text-slate-900"
                  >
                    Organization details
                  </h2>
                  <p className="mt-1 text-xs text-slate-500">
                    Your company identity and regional preferences.
                  </p>
                </div>
              </div>
              {organization && (
                <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-500">
                  {roleLabels[organization.role]}
                </span>
              )}
            </div>
            {workspace.isLoading ? (
              <div
                aria-busy="true"
                aria-label="Loading organization settings"
                className="grid gap-5 p-6 sm:grid-cols-2"
              >
                {Array.from({ length: 6 }, (_, index) => (
                  <div
                    key={index}
                    className="h-16 animate-pulse rounded-lg bg-slate-100"
                  />
                ))}
              </div>
            ) : workspace.error ? (
              <div role="alert" className="p-6">
                <p className="text-sm text-rose-700">
                  Your organization details could not be loaded.
                </p>
                <button
                  type="button"
                  onClick={() => void workspace.refetch()}
                  className="workspace-button-secondary mt-4"
                >
                  <RefreshCw size={15} />
                  Try again
                </button>
              </div>
            ) : !organization ? (
              <div className="px-6 py-12 text-center">
                <Building2 className="mx-auto text-slate-300" size={30} />
                <h3 className="mt-4 text-base font-semibold text-slate-900">
                  Create your organization
                </h3>
                <p className="mt-2 text-sm text-slate-500">
                  Set up a workspace before adding company details.
                </p>
                <Link
                  href="/onboarding/organization"
                  className="workspace-button-primary mt-6"
                >
                  <Plus size={16} />
                  Create organization
                </Link>
              </div>
            ) : (
              <form onSubmit={submit} noValidate>
                <fieldset
                  disabled={updateOrganization.isPending}
                  className="grid min-w-0 gap-5 p-5 sm:grid-cols-2 sm:p-6"
                >
                  <legend className="sr-only">Organization preferences</legend>
                  <div className="sm:col-span-2">
                    <label
                      htmlFor="workspace-name"
                      className="mb-2 block text-xs font-medium text-slate-600"
                    >
                      Organization name <span className="text-teal-700">*</span>
                    </label>
                    <input
                      id="workspace-name"
                      autoComplete="organization"
                      {...register("name")}
                      readOnly={!canEdit}
                      aria-invalid={!!errors.name}
                      aria-describedby={
                        errors.name ? "workspace-name-error" : undefined
                      }
                      className="workspace-input read-only:bg-slate-50"
                    />
                    <FieldError
                      id="workspace-name-error"
                      message={errors.name?.message}
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label
                      htmlFor="workspace-address"
                      className="mb-2 block text-xs font-medium text-slate-600"
                    >
                      Business address
                    </label>
                    <textarea
                      id="workspace-address"
                      rows={3}
                      autoComplete="street-address"
                      {...register("address")}
                      readOnly={!canEdit}
                      aria-invalid={!!errors.address}
                      aria-describedby={
                        errors.address ? "workspace-address-error" : undefined
                      }
                      className="workspace-input resize-y read-only:bg-slate-50"
                      placeholder="Street, city and country"
                    />
                    <FieldError
                      id="workspace-address-error"
                      message={errors.address?.message}
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="workspace-phone"
                      className="mb-2 block text-xs font-medium text-slate-600"
                    >
                      Phone number
                    </label>
                    <input
                      id="workspace-phone"
                      type="tel"
                      autoComplete="tel"
                      {...register("phone")}
                      readOnly={!canEdit}
                      aria-invalid={!!errors.phone}
                      aria-describedby={
                        errors.phone ? "workspace-phone-error" : undefined
                      }
                      className="workspace-input read-only:bg-slate-50"
                      placeholder="Business contact number"
                    />
                    <FieldError
                      id="workspace-phone-error"
                      message={errors.phone?.message}
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="workspace-website"
                      className="mb-2 block text-xs font-medium text-slate-600"
                    >
                      Website
                    </label>
                    <input
                      id="workspace-website"
                      type="url"
                      autoComplete="url"
                      {...register("website")}
                      readOnly={!canEdit}
                      aria-invalid={!!errors.website}
                      aria-describedby={
                        errors.website ? "workspace-website-error" : undefined
                      }
                      className="workspace-input read-only:bg-slate-50"
                      placeholder="https://company.com"
                    />
                    <FieldError
                      id="workspace-website-error"
                      message={errors.website?.message}
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="workspace-currency"
                      className="mb-2 block text-xs font-medium text-slate-600"
                    >
                      Workspace currency{" "}
                      <span className="text-teal-700">*</span>
                    </label>
                    <input
                      id="workspace-currency"
                      list="workspace-currencies"
                      autoCapitalize="characters"
                      maxLength={3}
                      {...register("currency", {
                        setValueAs: (value: string) =>
                          value.toUpperCase().trim(),
                      })}
                      readOnly={!canEdit}
                      aria-invalid={!!errors.currency}
                      aria-describedby={
                        errors.currency
                          ? "workspace-currency-error"
                          : "workspace-currency-help"
                      }
                      className="workspace-input uppercase read-only:bg-slate-50"
                    />
                    <datalist id="workspace-currencies">
                      {currencies.map((value) => (
                        <option key={value} value={value} />
                      ))}
                    </datalist>
                    <p
                      id="workspace-currency-help"
                      className="mt-2 text-[11px] leading-5 text-slate-400"
                    >
                      Used to display workspace amounts. Changing this does not
                      convert existing rates.
                    </p>
                    <FieldError
                      id="workspace-currency-error"
                      message={errors.currency?.message}
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="workspace-timezone"
                      className="mb-2 block text-xs font-medium text-slate-600"
                    >
                      Time zone <span className="text-teal-700">*</span>
                    </label>
                    <input
                      id="workspace-timezone"
                      list="workspace-timezones"
                      {...register("timezone")}
                      readOnly={!canEdit}
                      aria-invalid={!!errors.timezone}
                      aria-describedby={
                        errors.timezone
                          ? "workspace-timezone-error"
                          : "workspace-timezone-help"
                      }
                      className="workspace-input read-only:bg-slate-50"
                    />
                    <datalist id="workspace-timezones">
                      {timezones.map((value) => (
                        <option key={value} value={value} />
                      ))}
                    </datalist>
                    <p
                      id="workspace-timezone-help"
                      className="mt-2 text-[11px] leading-5 text-slate-400"
                    >
                      Use a city-based time zone, such as Europe/Helsinki.
                    </p>
                    <FieldError
                      id="workspace-timezone-error"
                      message={errors.timezone?.message}
                    />
                  </div>
                </fieldset>
                <div className="flex flex-col gap-4 border-t border-slate-100 bg-slate-50/50 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
                  <div className="min-w-0 text-xs">
                    {updateOrganization.isError ? (
                      <p
                        role="alert"
                        className="flex items-start gap-2 leading-5 text-rose-700"
                      >
                        <AlertCircle size={15} className="mt-0.5 shrink-0" />
                        {updateOrganization.error.message ||
                          "Your changes could not be saved. Please try again."}
                      </p>
                    ) : updateOrganization.isSuccess && !isDirty ? (
                      <p
                        role="status"
                        className="flex items-center gap-2 text-teal-700"
                      >
                        <Check size={15} />
                        Changes saved to your workspace.
                      </p>
                    ) : (
                      <p className="flex items-center gap-2 leading-5 text-slate-500">
                        {canEdit ? (
                          <>
                            <ShieldCheck size={15} className="shrink-0" />
                            Changes apply to {organization.name}.
                          </>
                        ) : (
                          <>
                            <LockKeyhole size={15} className="shrink-0" />
                            An owner or admin can update these details.
                          </>
                        )}
                      </p>
                    )}
                  </div>
                  {canEdit && (
                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          reset(toForm(organization));
                          updateOrganization.reset();
                        }}
                        disabled={!isDirty || updateOrganization.isPending}
                        className="workspace-button-secondary"
                      >
                        Discard
                      </button>
                      <button
                        type="submit"
                        disabled={!isDirty || updateOrganization.isPending}
                        className="workspace-button-primary"
                      >
                        {updateOrganization.isPending ? (
                          <Loader2 size={16} className="animate-spin" />
                        ) : (
                          <Save size={16} />
                        )}
                        {updateOrganization.isPending
                          ? "Saving…"
                          : "Save changes"}
                      </button>
                    </div>
                  )}
                </div>
              </form>
            )}
          </section>

          <section
            className="workspace-panel overflow-hidden"
            aria-labelledby="workspace-team-heading"
          >
            <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-5 sm:px-6">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-100 text-slate-500">
                  <Users size={20} />
                </div>
                <div>
                  <h2
                    id="workspace-team-heading"
                    className="text-sm font-semibold text-slate-900"
                  >
                    Workspace members
                  </h2>
                  <p className="mt-1 text-xs text-slate-500">
                    People who can access this organization.
                  </p>
                </div>
              </div>
              {membersQuery.data && (
                <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-medium text-slate-500">
                  {membersQuery.data.length}
                </span>
              )}
            </div>
            {membersQuery.isError ? (
              <div role="alert" className="p-6">
                <p className="text-sm text-rose-700">
                  The member list could not be loaded.
                </p>
                <button
                  type="button"
                  onClick={() => void membersQuery.refetch()}
                  className="workspace-button-secondary mt-4"
                >
                  <RefreshCw size={15} />
                  Try again
                </button>
              </div>
            ) : !workspace.isReady ? (
              <p className="p-6 text-sm text-slate-500">
                Select an organization to see its members.
              </p>
            ) : membersQuery.isLoading ? (
              <div
                aria-busy="true"
                aria-label="Loading workspace members"
                className="space-y-4 p-6"
              >
                {[0, 1, 2].map((value) => (
                  <div
                    key={value}
                    className="h-12 animate-pulse rounded-lg bg-slate-100"
                  />
                ))}
              </div>
            ) : (
              <ul className="divide-y divide-slate-100">
                {membersQuery.data?.map((member) => (
                  <li
                    key={member.id}
                    className="flex min-w-0 items-center gap-3 px-5 py-4 sm:px-6"
                  >
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-teal-100 bg-teal-50 text-xs font-semibold text-teal-800">
                      {initials(member.user.name || member.user.email)}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-slate-800">
                        {member.user.name || member.user.email}
                        {member.user.email === session?.user?.email && (
                          <span className="ml-2 text-[10px] font-normal text-slate-400">
                            You
                          </span>
                        )}
                      </p>
                      {member.user.name && (
                        <p className="mt-1 truncate text-xs text-slate-400">
                          {member.user.email}
                        </p>
                      )}
                    </div>
                    <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[10px] font-medium text-slate-500">
                      {roleLabels[member.role]}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <aside className="space-y-5">
          <section
            className="workspace-panel p-5 sm:p-6"
            aria-labelledby="account-heading"
          >
            <div className="flex items-center gap-2">
              <UserRound size={17} className="text-teal-700" />
              <h2
                id="account-heading"
                className="text-sm font-semibold text-slate-900"
              >
                Your account
              </h2>
            </div>
            <div className="mt-6 flex items-center gap-3">
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-teal-100 bg-teal-50 text-sm font-semibold text-teal-800">
                {initials(session?.user?.name || session?.user?.email || "PX")}
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-slate-800">
                  {session?.user?.name || "Your account"}
                </p>
                <p className="mt-1 break-all text-xs text-slate-500">
                  {session?.user?.email}
                </p>
              </div>
            </div>
            <div className="mt-6 border-t border-slate-100 pt-4">
              <p className="flex items-start gap-2 text-xs leading-5 text-slate-500">
                <Mail size={14} className="mt-0.5 shrink-0" />
                Signed-in account details are shown above.
              </p>
            </div>
          </section>
          <section className="rounded-xl border border-teal-100 bg-teal-50/60 p-5 sm:p-6">
            <Globe2 size={21} className="text-teal-700" />
            <h2 className="mt-4 text-sm font-semibold text-teal-950">
              Keep your teams organized.
            </h2>
            <p className="mt-2 text-xs leading-6 text-teal-800/75">
              Use a separate workspace for each company. Switch organizations
              from the navigation to see the right projects and rate library.
            </p>
            <Link
              href="/onboarding/organization"
              className="mt-5 inline-flex items-center gap-1.5 rounded text-xs font-semibold text-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
            >
              Create another organization
              <ArrowUpRight size={14} />
            </Link>
          </section>
          <Link
            href="/dashboard"
            className="flex items-center justify-between rounded-xl border border-slate-200 bg-white p-4 text-xs font-medium text-slate-600 hover:border-teal-200 hover:text-teal-700"
          >
            Return to projects
            <ChevronRight size={15} />
          </Link>
        </aside>
      </div>
    </div>
  );
}

function toForm(organization: {
  name: string;
  address: string | null;
  phone: string | null;
  website: string | null;
  currency: string;
  timezone: string;
}): WorkspaceForm {
  return {
    name: organization.name,
    address: organization.address || "",
    phone: organization.phone || "",
    website: organization.website || "",
    currency: organization.currency,
    timezone: organization.timezone,
  };
}

function initials(value: string) {
  return value
    .split(/[\s@]+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
}

function FieldError({ id, message }: { id: string; message?: string }) {
  return message ? (
    <p id={id} role="alert" className="mt-2 text-xs text-rose-600">
      {message}
    </p>
  ) : null;
}
