"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

import {
  AuthNotice,
  AuthShell,
  AuthSubmit,
  BackToSignIn,
  PasswordField,
} from "@/components/auth/AuthShell";

const schema = z
  .object({
    password: z.string().min(12, "Use at least 12 characters."),
    confirmPassword: z.string(),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "The passwords don't match.",
    path: ["confirmPassword"],
  });
type FormData = z.infer<typeof schema>;

export default function ResetPasswordPage() {
  const router = useRouter();
  const [link, setLink] = useState<{ email: string; token: string } | null>(
    null,
  );
  const [linkReady, setLinkReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<FormData>({ resolver: zodResolver(schema) });
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const email = params.get("email");
    const token = params.get("token");
    if (email && token) setLink({ email, token });
    setLinkReady(true);
  }, []);
  const onSubmit = async (data: FormData) => {
    if (!link) return;
    setBusy(true);
    setError(null);
    try {
      const result = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: link.email.toLowerCase(),
          token: link.token,
          password: data.password,
        }),
      });
      if (!result.ok) {
        setError(
          result.status === 429
            ? "Too many requests. Please try again later."
            : result.status >= 500
              ? "We couldn't update your password. Please try again."
              : "This reset link is invalid or has expired. Request a new link.",
        );
        return;
      }
      router.replace("/login?reset=1");
    } catch {
      setError("We couldn't connect. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <AuthShell
      title="A fresh start."
      description="Choose a new password for your ProvacX account."
      footer={<BackToSignIn />}
    >
      {!linkReady ? (
        <p role="status" className="text-sm text-slate-500">
          Checking your reset link…
        </p>
      ) : !link ? (
        <div className="space-y-5">
          <AuthNotice>
            This reset link is incomplete. Request a new link to continue.
          </AuthNotice>
          <Link
            href="/forgot-password"
            className="inline-flex min-h-11 items-center rounded-xl bg-teal-700 px-5 text-sm font-semibold text-white hover:bg-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 focus-visible:ring-offset-2"
          >
            Request a new reset link
          </Link>
        </div>
      ) : (
        <form
          onSubmit={handleSubmit(onSubmit)}
          noValidate
          className="space-y-5"
          aria-label="Choose a new password"
          aria-busy={busy}
        >
          {error && (
            <AuthNotice>
              {error}{" "}
              <Link href="/forgot-password" className="font-semibold underline">
                Get a reset link
              </Link>
            </AuthNotice>
          )}
          <PasswordField
            {...register("password")}
            id="reset-password"
            label="New password"
            autoComplete="new-password"
            placeholder="Create a new password"
            hint="Use at least 12 characters. A memorable passphrase works well."
            error={errors.password?.message}
          />
          <PasswordField
            {...register("confirmPassword")}
            id="reset-confirm-password"
            label="Confirm new password"
            autoComplete="new-password"
            placeholder="Enter your new password again"
            error={errors.confirmPassword?.message}
          />
          <AuthSubmit busy={busy} busyLabel="Updating password…">
            Update password
          </AuthSubmit>
        </form>
      )}
    </AuthShell>
  );
}
