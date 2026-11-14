"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { MailCheck } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

import {
  AuthInput,
  AuthNotice,
  AuthShell,
  AuthSubmit,
  BackToSignIn,
} from "@/components/auth/AuthShell";

const schema = z.object({
  email: z.string().trim().email("Enter a valid email address."),
});
type FormData = z.infer<typeof schema>;

export default function ForgotPasswordPage() {
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<FormData>({ resolver: zodResolver(schema) });
  const onSubmit = async (data: FormData) => {
    setBusy(true);
    setError(null);
    try {
      const result = await fetch("/api/auth/request-password-reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: data.email.toLowerCase() }),
      });
      if (!result.ok) {
        setError(
          result.status === 429
            ? "Too many requests. Please try again later."
            : "We couldn't send the request. Please try again.",
        );
        return;
      }
      setSent(true);
    } catch {
      setError("We couldn't connect. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <AuthShell
      title={sent ? "Check your inbox." : "Let's get you back in."}
      description={
        sent
          ? "Your password reset request has been received."
          : "Enter the email associated with your account. We'll help you choose a new password."
      }
      footer={<BackToSignIn />}
    >
      {sent ? (
        <div className="space-y-5">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-teal-50 text-teal-700">
            <MailCheck size={25} aria-hidden="true" />
          </div>
          <AuthNotice tone="success">
            If an account exists for this email, a reset link is on its way.
            Check your spam folder too.
          </AuthNotice>
          <button
            type="button"
            onClick={() => setSent(false)}
            className="rounded text-sm font-medium text-teal-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
          >
            Use a different email
          </button>
        </div>
      ) : (
        <form
          onSubmit={handleSubmit(onSubmit)}
          noValidate
          className="space-y-5"
          aria-label="Request password reset"
          aria-busy={busy}
        >
          {error && <AuthNotice>{error}</AuthNotice>}
          <AuthInput
            {...register("email")}
            id="recovery-email"
            label="Work email"
            type="email"
            autoComplete="email"
            inputMode="email"
            placeholder="you@company.com"
            error={errors.email?.message}
          />
          <AuthSubmit busy={busy} busyLabel="Sending request…">
            Send reset link
          </AuthSubmit>
        </form>
      )}
    </AuthShell>
  );
}
