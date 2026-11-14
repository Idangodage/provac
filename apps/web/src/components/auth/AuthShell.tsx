"use client";

import {
  ArrowLeft,
  ArrowRight,
  Check,
  Eye,
  EyeOff,
  Fan,
  Loader2,
  ShieldCheck,
} from "lucide-react";
import Link from "next/link";
import {
  forwardRef,
  useState,
  type InputHTMLAttributes,
  type ReactNode,
} from "react";

export function AuthShell({
  title,
  description,
  children,
  footer,
}: {
  title: string;
  description: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <main className="grid min-h-dvh bg-[#f5f7f8] lg:grid-cols-[minmax(0,1fr)_minmax(0,0.9fr)]">
      <div className="flex min-w-0 flex-col px-5 py-7 sm:px-10 lg:px-16 lg:py-10">
        <Link
          href="/"
          className="inline-flex w-fit items-center gap-2.5 rounded-lg text-lg font-semibold tracking-tight text-slate-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 focus-visible:ring-offset-4"
          aria-label="ProvacX home"
        >
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-700 text-white">
            <Fan size={21} aria-hidden="true" />
          </span>
          <span>
            Provac<span className="text-teal-700">X</span>
          </span>
        </Link>
        <div className="mx-auto flex w-full max-w-[400px] flex-1 flex-col justify-center py-12 lg:py-14">
          <div className="mb-8">
            <p className="mb-3 text-[11px] font-semibold uppercase tracking-[0.2em] text-teal-700">
              Your engineering workspace
            </p>
            <h1 className="text-3xl font-semibold tracking-tight text-slate-950 sm:text-[34px]">
              {title}
            </h1>
            <p className="mt-3 text-sm leading-6 text-slate-500">
              {description}
            </p>
          </div>
          {children}
          {footer && (
            <div className="mt-7 border-t border-slate-200 pt-6 text-sm leading-6 text-slate-500">
              {footer}
            </div>
          )}
        </div>
        <p className="text-xs text-slate-400">
          A considered workspace for HVAC projects.
        </p>
      </div>
      <aside
        className="relative hidden min-w-0 flex-col justify-between overflow-hidden bg-[#102d32] p-12 text-white lg:flex xl:p-16"
        aria-label="About ProvacX"
      >
        <div className="relative z-10 flex items-center gap-2 text-xs font-medium tracking-wide text-teal-100">
          <span className="h-1.5 w-1.5 rounded-full bg-teal-300" /> BUILT FOR
          THE WAY ENGINEERS WORK
        </div>
        <div className="relative z-10 py-10">
          <div
            className="mb-10 aspect-[1.4] w-full max-w-md overflow-hidden rounded-2xl border border-white/10 bg-white/[0.025] p-6"
            aria-hidden="true"
          >
            <svg viewBox="0 0 420 270" fill="none" className="h-full w-full">
              <defs>
                <pattern
                  id="auth-grid"
                  width="24"
                  height="24"
                  patternUnits="userSpaceOnUse"
                >
                  <path d="M24 0H0V24" stroke="#d6f5ef" strokeOpacity=".07" />
                </pattern>
              </defs>
              <rect width="420" height="270" fill="url(#auth-grid)" />
              <path
                d="M32 44H376V231H32V44Z M172 44V111H32 M172 180V231 M260 44V111H376 M260 180V231"
                stroke="#a4c8c3"
                strokeOpacity=".45"
                strokeWidth="2"
              />
              <path
                d="M82 140H320 M206 140V83 M206 140V198 M320 140V83 M82 140V198"
                stroke="#2dd4bf"
                strokeOpacity=".18"
                strokeWidth="18"
                strokeLinejoin="round"
              />
              <path
                d="M82 140H320 M206 140V83 M206 140V198 M320 140V83 M82 140V198"
                stroke="#64dec9"
                strokeWidth="2"
                strokeLinejoin="round"
              />
              {[
                { x: 192, y: 69 },
                { x: 306, y: 69 },
                { x: 192, y: 184 },
                { x: 68, y: 184 },
              ].map(({ x, y }) => (
                <g key={`${x}-${y}`}>
                  <rect
                    x={x}
                    y={y}
                    width="28"
                    height="28"
                    rx="3"
                    fill="#183d40"
                    stroke="#64dec9"
                  />
                  <path
                    d={`M${x + 7} ${y + 7}L${x + 21} ${y + 21}M${x + 21} ${y + 7}L${x + 7} ${y + 21}`}
                    stroke="#64dec9"
                    strokeOpacity=".6"
                  />
                </g>
              ))}
              <rect
                x="40"
                y="122"
                width="42"
                height="36"
                rx="4"
                fill="#245353"
                stroke="#a2e5d9"
              />
              <path d="M52 134H70M52 141H70M52 148H70" stroke="#a2e5d9" />
              <path
                d="M32 249H376M32 244V254M376 244V254"
                stroke="#a4c8c3"
                strokeOpacity=".4"
              />
              <text
                x="184"
                y="262"
                fill="#a4c8c3"
                fontSize="9"
                fontFamily="monospace"
              >
                DESIGN IN CONTEXT
              </text>
              <circle
                cx="206"
                cy="140"
                r="5"
                fill="#102d32"
                stroke="#a2e5d9"
                strokeWidth="2"
              />
            </svg>
          </div>
          <h2 className="max-w-sm text-4xl font-medium leading-[1.15] tracking-tight xl:text-[44px]">
            Good projects start
            <br />
            with a clear plan.
          </h2>
          <p className="mt-5 max-w-sm text-sm leading-7 text-slate-300">
            Bring your drawings, quantities and project documents into one
            focused workspace.
          </p>
          <div className="mt-8 flex flex-wrap gap-x-5 gap-y-3 text-xs text-teal-100">
            {["HVAC drafting", "Quantity planning", "Project documents"].map(
              (label) => (
                <span key={label} className="inline-flex items-center gap-1.5">
                  <Check size={13} aria-hidden="true" />
                  {label}
                </span>
              ),
            )}
          </div>
        </div>
        <div className="relative z-10 flex items-center gap-2 border-t border-white/10 pt-6 text-xs text-slate-300">
          <ShieldCheck size={15} aria-hidden="true" />A dedicated space for your
          team and projects.
        </div>
      </aside>
    </main>
  );
}

export function AuthNotice({
  children,
  tone = "error",
}: {
  children: ReactNode;
  tone?: "error" | "success";
}) {
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={`rounded-xl border px-4 py-3 text-sm leading-6 ${tone === "error" ? "border-red-200 bg-red-50 text-red-800" : "border-teal-200 bg-teal-50 text-teal-900"}`}
    >
      {children}
    </div>
  );
}

type FieldProps = InputHTMLAttributes<HTMLInputElement> & {
  label: string;
  error?: string;
  hint?: string;
};

export const AuthInput = forwardRef<HTMLInputElement, FieldProps>(
  function AuthInput(
    { label, id, error, hint, className = "", ...props },
    ref,
  ) {
    const description =
      [hint ? `${id}-hint` : null, error ? `${id}-error` : null]
        .filter(Boolean)
        .join(" ") || undefined;
    return (
      <div>
        <label
          htmlFor={id}
          className="mb-2 block text-sm font-medium text-slate-700"
        >
          {label}
        </label>
        <input
          {...props}
          ref={ref}
          id={id}
          aria-invalid={Boolean(error)}
          aria-describedby={description}
          className={`block min-h-11 w-full rounded-xl border bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-teal-600 focus:ring-4 focus:ring-teal-600/10 disabled:opacity-60 ${error ? "border-red-400" : "border-slate-200"} ${className}`}
        />
        {hint && (
          <p
            id={`${id}-hint`}
            className="mt-2 text-xs leading-5 text-slate-500"
          >
            {hint}
          </p>
        )}
        {error && (
          <p id={`${id}-error`} className="mt-2 text-xs text-red-700">
            {error}
          </p>
        )}
      </div>
    );
  },
);

export const PasswordField = forwardRef<HTMLInputElement, FieldProps>(
  function PasswordField({ label, id, error, hint, ...props }, ref) {
    const [visible, setVisible] = useState(false);
    const description =
      [hint ? `${id}-hint` : null, error ? `${id}-error` : null]
        .filter(Boolean)
        .join(" ") || undefined;
    return (
      <div>
        <label
          htmlFor={id}
          className="mb-2 block text-sm font-medium text-slate-700"
        >
          {label}
        </label>
        <div className="relative">
          <input
            {...props}
            ref={ref}
            id={id}
            type={visible ? "text" : "password"}
            aria-invalid={Boolean(error)}
            aria-describedby={description}
            className={`block min-h-11 w-full rounded-xl border bg-white py-2.5 pl-3.5 pr-12 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-teal-600 focus:ring-4 focus:ring-teal-600/10 disabled:opacity-60 ${error ? "border-red-400" : "border-slate-200"}`}
          />
          <button
            type="button"
            aria-label={`${visible ? "Hide" : "Show"} ${label.toLowerCase()}`}
            aria-pressed={visible}
            aria-controls={id}
            onClick={() => setVisible((value) => !value)}
            className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-xl text-slate-400 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-teal-600"
          >
            {visible ? (
              <EyeOff size={17} aria-hidden="true" />
            ) : (
              <Eye size={17} aria-hidden="true" />
            )}
          </button>
        </div>
        {hint && (
          <p
            id={`${id}-hint`}
            className="mt-2 text-xs leading-5 text-slate-500"
          >
            {hint}
          </p>
        )}
        {error && (
          <p id={`${id}-error`} className="mt-2 text-xs text-red-700">
            {error}
          </p>
        )}
      </div>
    );
  },
);

export function AuthSubmit({
  busy,
  disabled,
  children,
  busyLabel,
}: {
  busy: boolean;
  disabled?: boolean;
  children: ReactNode;
  busyLabel: string;
}) {
  return (
    <button
      type="submit"
      disabled={disabled || busy}
      className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-3 text-sm font-semibold text-white transition hover:bg-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
      aria-busy={busy}
    >
      {busy ? (
        <Loader2 size={17} className="animate-spin" aria-hidden="true" />
      ) : null}
      {busy ? busyLabel : children}
      {!busy && <ArrowRight size={16} aria-hidden="true" />}
    </button>
  );
}

export function GoogleButton({
  busy,
  disabled,
  onClick,
}: {
  busy: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <>
      <div className="flex items-center gap-3 py-1" aria-hidden="true">
        <span className="h-px flex-1 bg-slate-200" />
        <span className="text-xs text-slate-400">or continue with</span>
        <span className="h-px flex-1 bg-slate-200" />
      </div>
      <button
        type="button"
        disabled={busy || disabled}
        onClick={onClick}
        aria-busy={busy}
        className="inline-flex min-h-11 w-full items-center justify-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-medium text-slate-700 transition hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {busy ? (
          <Loader2 size={18} className="animate-spin" aria-hidden="true" />
        ) : (
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24">
            <path
              fill="#4285F4"
              d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
            />
            <path
              fill="#34A853"
              d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
            />
            <path
              fill="#FBBC05"
              d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z"
            />
            <path
              fill="#EA4335"
              d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
            />
          </svg>
        )}
        {busy ? "Opening Google…" : "Google"}
      </button>
    </>
  );
}

export function BackToSignIn() {
  return (
    <Link
      href="/login"
      className="inline-flex items-center gap-2 rounded text-sm font-medium text-teal-700 hover:text-teal-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
    >
      <ArrowLeft size={15} aria-hidden="true" />
      Back to sign in
    </Link>
  );
}
