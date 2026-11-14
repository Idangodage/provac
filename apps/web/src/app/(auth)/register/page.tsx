"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowRight, CheckCircle2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { getProviders, signIn, useSession } from "next-auth/react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

import {
  AuthInput,
  AuthNotice,
  AuthShell,
  AuthSubmit,
  GoogleButton,
  PasswordField,
} from "@/components/auth/AuthShell";

const schema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, "Enter at least two characters for your name."),
    email: z.string().trim().email("Enter a valid email address."),
    password: z.string().min(12, "Use at least 12 characters."),
    confirmPassword: z.string(),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "The passwords don't match.",
    path: ["confirmPassword"],
  });
type FormData = z.infer<typeof schema>;

export default function RegisterPage() {
  const router = useRouter();
  const { status } = useSession();
  const [busy, setBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [googleEnabled, setGoogleEnabled] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<FormData>({ resolver: zodResolver(schema) });
  useEffect(() => {
    void getProviders()
      .then((providers) => setGoogleEnabled(Boolean(providers?.google)))
      .catch(() => setGoogleEnabled(false));
  }, []);
  useEffect(() => {
    if (status === "authenticated" && !created && !busy)
      router.replace("/dashboard");
  }, [router, status, created, busy]);

  const onSubmit = async (data: FormData) => {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: data.name,
          email: data.email,
          password: data.password,
        }),
      });
      if (!response.ok) {
        const body: unknown = await response.json().catch(() => null);
        const message =
          body &&
          typeof body === "object" &&
          "error" in body &&
          typeof body.error === "string"
            ? body.error
            : "We couldn't create your account. Please try again.";
        setError(
          response.status === 429
            ? "Too many attempts. Please try again later."
            : message === "User already exists"
              ? "An account with this email already exists. Sign in to continue."
              : message,
        );
        return;
      }
      setCreated(true);
      try {
        const result = await signIn("credentials", {
          email: data.email,
          password: data.password,
          redirect: false,
        });
        setSignedIn(Boolean(result?.ok && !result.error));
      } catch {
        setSignedIn(false);
      }
    } catch {
      setError("We couldn't connect. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };
  const handleGoogle = async () => {
    setGoogleBusy(true);
    setError(null);
    try {
      await signIn("google", { callbackUrl: "/onboarding/organization" });
    } catch {
      setError("Google sign-up couldn't open. Please try again.");
      setGoogleBusy(false);
    }
  };

  if (created)
    return (
      <AuthShell
        title="You're ready to begin."
        description="Your account has been created. Let's make room for your first project."
      >
        <div className="space-y-6">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-teal-50 text-teal-700">
            <CheckCircle2 size={26} aria-hidden="true" />
          </div>
          <AuthNotice tone="success">
            {busy
              ? "Your account is ready. Finishing sign-in…"
              : signedIn
                ? "You're signed in. Create an organization to keep your team's projects together."
                : "Your account is ready. Sign in to continue with your organization."}
          </AuthNotice>
          <Link
            href={signedIn ? "/onboarding/organization" : "/login"}
            aria-disabled={busy}
            tabIndex={busy ? -1 : undefined}
            className={`inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-3 text-sm font-semibold text-white hover:bg-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 focus-visible:ring-offset-2 ${busy ? "pointer-events-none opacity-60" : ""}`}
          >
            {signedIn ? "Set up organization" : "Continue to sign in"}
            <ArrowRight size={16} aria-hidden="true" />
          </Link>
        </div>
      </AuthShell>
    );

  return (
    <AuthShell
      title="Make space for better work."
      description="Create your account, then bring your team and projects together."
      footer={
        <>
          Already have an account?{" "}
          <Link
            href="/login"
            className="font-semibold text-teal-700 hover:underline"
          >
            Sign in
          </Link>
        </>
      }
    >
      <form
        onSubmit={handleSubmit(onSubmit)}
        noValidate
        className="space-y-4"
        aria-label="Create an account"
        aria-busy={busy || googleBusy}
      >
        {error && <AuthNotice>{error}</AuthNotice>}
        <AuthInput
          {...register("name")}
          id="register-name"
          label="Full name"
          autoComplete="name"
          placeholder="Your name"
          error={errors.name?.message}
        />
        <AuthInput
          {...register("email")}
          id="register-email"
          label="Work email"
          type="email"
          autoComplete="email"
          inputMode="email"
          placeholder="you@company.com"
          error={errors.email?.message}
        />
        <PasswordField
          {...register("password")}
          id="register-password"
          label="Password"
          autoComplete="new-password"
          placeholder="Create a password"
          hint="Use at least 12 characters. A memorable passphrase works well."
          error={errors.password?.message}
        />
        <PasswordField
          {...register("confirmPassword")}
          id="register-confirm-password"
          label="Confirm password"
          autoComplete="new-password"
          placeholder="Enter your password again"
          error={errors.confirmPassword?.message}
        />
        <div className="pt-1">
          <AuthSubmit
            busy={busy}
            disabled={googleBusy}
            busyLabel="Creating your account…"
          >
            Create account
          </AuthSubmit>
        </div>
        {googleEnabled && (
          <GoogleButton
            busy={googleBusy}
            disabled={busy}
            onClick={handleGoogle}
          />
        )}
      </form>
    </AuthShell>
  );
}
