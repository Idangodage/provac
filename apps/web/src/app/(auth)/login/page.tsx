"use client";

import { zodResolver } from "@hookform/resolvers/zod";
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

const loginSchema = z.object({
  email: z.string().trim().email("Enter a valid email address."),
  password: z.string().min(1, "Enter your password."),
});
type LoginFormData = z.infer<typeof loginSchema>;

function getAuthErrorMessage(error: string) {
  if (error === "OAuthAccountNotLinked")
    return "This email uses a different sign-in method. Use the method you used to create your account.";
  if (error === "CredentialsSignin")
    return "The email or password is incorrect. Please try again.";
  if (error === "Verification")
    return "This verification link is invalid or has expired. You can still try signing in.";
  if (error === "Configuration")
    return "Sign-in is temporarily unavailable. Please try again later.";
  if (error === "AccessDenied")
    return "Access was not granted. Please try another account.";
  return "We couldn't complete sign-in. Please try again.";
}

function getReturnPath(params: URLSearchParams) {
  const value = params.get("callbackUrl");
  if (!value) return "/dashboard";
  try {
    const target = new URL(value, window.location.origin);
    if (
      target.origin !== window.location.origin ||
      /^\/(?:login|register|forgot-password|reset-password|api\/auth)(?:\/|$)/.test(
        target.pathname,
      )
    )
      return "/dashboard";
    return `${target.pathname}${target.search}${target.hash}`;
  } catch {
    return "/dashboard";
  }
}

export default function LoginPage() {
  const router = useRouter();
  const { status } = useSession();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [googleEnabled, setGoogleEnabled] = useState(false);
  const [returnPath, setReturnPath] = useState("/dashboard");
  const [returnPathReady, setReturnPathReady] = useState(false);
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<LoginFormData>({ resolver: zodResolver(loginSchema) });

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setReturnPath(getReturnPath(params));
    setReturnPathReady(true);
    if (params.get("error"))
      setError(getAuthErrorMessage(params.get("error")!));
    if (params.get("reset") === "1")
      setNotice(
        "Your password has been updated. Sign in with your new password.",
      );
    if (params.get("verified") === "1")
      setNotice("Your email is verified. You're ready to sign in.");
    void getProviders()
      .then((providers) => setGoogleEnabled(Boolean(providers?.google)))
      .catch(() => setGoogleEnabled(false));
  }, []);
  useEffect(() => {
    if (status === "authenticated" && returnPathReady)
      router.replace(returnPath);
  }, [router, status, returnPath, returnPathReady]);

  const onSubmit = async (data: LoginFormData) => {
    setBusy(true);
    setError(null);
    try {
      const result = await signIn("credentials", {
        email: data.email,
        password: data.password,
        redirect: false,
      });
      if (!result?.ok || result.error)
        setError(getAuthErrorMessage(result?.error ?? "CredentialsSignin"));
      else {
        router.replace(returnPath);
        router.refresh();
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
      await signIn("google", { callbackUrl: returnPath });
    } catch {
      setError("Google sign-in couldn't open. Please try again.");
      setGoogleBusy(false);
    }
  };

  return (
    <AuthShell
      title="Welcome back."
      description="Sign in to continue your projects and keep your work moving."
      footer={
        <>
          New to ProvacX?{" "}
          <Link
            href="/register"
            className="font-semibold text-teal-700 hover:underline"
          >
            Create an account
          </Link>
        </>
      }
    >
      <form
        onSubmit={handleSubmit(onSubmit)}
        noValidate
        className="space-y-5"
        aria-label="Sign in"
        aria-busy={busy || googleBusy}
      >
        {notice && <AuthNotice tone="success">{notice}</AuthNotice>}
        {error && <AuthNotice>{error}</AuthNotice>}
        <AuthInput
          {...register("email")}
          id="login-email"
          label="Work email"
          type="email"
          autoComplete="email"
          inputMode="email"
          placeholder="you@company.com"
          error={errors.email?.message}
        />
        <div>
          <PasswordField
            {...register("password")}
            id="login-password"
            label="Password"
            autoComplete="current-password"
            placeholder="Enter your password"
            error={errors.password?.message}
          />
          <div className="mt-3 text-right">
            <Link
              href="/forgot-password"
              className="rounded text-xs font-medium text-teal-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
            >
              Forgot password?
            </Link>
          </div>
        </div>
        <AuthSubmit busy={busy} disabled={googleBusy} busyLabel="Signing in…">
          Sign in
        </AuthSubmit>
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
