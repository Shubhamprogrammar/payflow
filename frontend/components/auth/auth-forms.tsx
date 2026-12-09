"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Button, ButtonLink } from "@/components/ui/button";
import { TextField } from "@/components/ui/field";
import { ErrorState, Loading } from "@/components/ui/states";
import { useAuth } from "@/hooks/use-auth";
import { errorMessage } from "@/lib/api-client";
import { HOME_FOR_ROLE } from "@/lib/constants";
import { authApi } from "@/services/auth";

// only same-site paths, so a crafted ?next= cannot send people elsewhere
const safeNext = (next: string | undefined) =>
  next && next.startsWith("/") && !next.startsWith("//") ? next : undefined;

function FormTitle({
  kicker,
  title,
  children,
}: {
  kicker: string;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="mb-8">
      <p className="text-rose font-mono text-[11px] font-bold tracking-[0.25em] uppercase">
        {kicker}
      </p>
      <h1 className="font-display mt-2 text-4xl font-black tracking-tight">{title}</h1>
      {children && <p className="text-ink-soft mt-2 text-sm">{children}</p>}
    </div>
  );
}

function FormError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p
      role="alert"
      className="bg-tomato-soft border-tomato rounded-[3px] border-2 px-3 py-2 text-sm font-semibold"
    >
      {message}
    </p>
  );
}

const fields = (event: FormEvent<HTMLFormElement>) => {
  event.preventDefault();
  return Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;
};

// a signed-in visitor skips the sign-in pages and goes on to where they were heading
const useLeaveWhenSignedIn = (next: string | undefined) => {
  const { state } = useAuth();
  const router = useRouter();
  useEffect(() => {
    if (state.status === "signed-in") {
      router.replace(safeNext(next) ?? HOME_FOR_ROLE[state.user.role]);
    }
  }, [state, next, router]);
};

export function LoginForm({ next }: { next?: string }) {
  const { login } = useAuth();
  useLeaveWhenSignedIn(next);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  return (
    <>
      <FormTitle kicker="Welcome back" title="Sign in">
        New here?{" "}
        <Link
          href={`/register${next ? `?next=${encodeURIComponent(next)}` : ""}`}
          className="text-cobalt font-bold underline"
        >
          Get a pass
        </Link>
      </FormTitle>
      <form
        className="space-y-5"
        onSubmit={async (event) => {
          const { email = "", password = "" } = fields(event);
          setBusy(true);
          setError(null);
          try {
            await login(email, password);
          } catch (cause) {
            setError(errorMessage(cause));
          } finally {
            setBusy(false);
          }
        }}
      >
        <TextField label="Email" name="email" type="email" autoComplete="email" required />
        <TextField
          label="Password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
        />
        <FormError message={error} />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button type="submit" tone="ink" size="lg" busy={busy}>
            Sign in →
          </Button>
          <Link
            href="/forgot-password"
            className="text-sm font-semibold underline underline-offset-4"
          >
            Forgot password?
          </Link>
        </div>
      </form>
    </>
  );
}

export function RegisterForm({ next }: { next?: string }) {
  const { register } = useAuth();
  useLeaveWhenSignedIn(next);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  return (
    <>
      <FormTitle kicker="Admit one" title="Get your pass">
        Already have one?{" "}
        <Link href="/login" className="text-cobalt font-bold underline">
          Sign in
        </Link>
      </FormTitle>
      <form
        className="space-y-5"
        onSubmit={async (event) => {
          const { name = "", email = "", password = "" } = fields(event);
          setBusy(true);
          setError(null);
          try {
            await register({ name, email, password });
          } catch (cause) {
            setError(errorMessage(cause));
          } finally {
            setBusy(false);
          }
        }}
      >
        <TextField label="Your name" name="name" autoComplete="name" required maxLength={100} />
        <TextField label="Email" name="email" type="email" autoComplete="email" required />
        <TextField
          label="Password"
          name="password"
          type="password"
          autoComplete="new-password"
          required
          minLength={8}
          maxLength={128}
          hint="At least 8 characters."
        />
        <FormError message={error} />
        <Button type="submit" tone="rose" size="lg" busy={busy}>
          Print my pass →
        </Button>
        <p className="text-ink-faint text-xs">We will email you a link to confirm your address.</p>
      </form>
    </>
  );
}

export function ForgotPasswordForm() {
  const [sent, setSent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  return (
    <>
      <FormTitle kicker="Lost your key?" title="Reset password">
        We will send a link that works for 30 minutes.
      </FormTitle>
      {sent ? (
        <p className="bg-mint-soft border-mint rounded-[3px] border-2 px-4 py-3 text-sm font-semibold">
          {sent}
        </p>
      ) : (
        <form
          className="space-y-5"
          onSubmit={async (event) => {
            const { email = "" } = fields(event);
            setBusy(true);
            setError(null);
            try {
              setSent((await authApi.forgotPassword(email)).message);
            } catch (cause) {
              setError(errorMessage(cause));
            } finally {
              setBusy(false);
            }
          }}
        >
          <TextField label="Email" name="email" type="email" autoComplete="email" required />
          <FormError message={error} />
          <Button type="submit" tone="ink" size="lg" busy={busy}>
            Send the link
          </Button>
        </form>
      )}
    </>
  );
}

export function ResetPasswordForm({ token }: { token?: string }) {
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!token) return <ErrorState error={new Error("This link is missing its token.")} />;

  return (
    <>
      <FormTitle kicker="New key" title="Choose a password">
        Resetting signs you out on every device.
      </FormTitle>
      {done ? (
        <div className="space-y-4">
          <p className="bg-mint-soft border-mint rounded-[3px] border-2 px-4 py-3 text-sm font-semibold">
            Password changed. Sign in with the new one.
          </p>
          <ButtonLink href="/login" tone="ink">
            Sign in
          </ButtonLink>
        </div>
      ) : (
        <form
          className="space-y-5"
          onSubmit={async (event) => {
            const { password = "" } = fields(event);
            setBusy(true);
            setError(null);
            try {
              await authApi.resetPassword({ token, password });
              setDone(true);
            } catch (cause) {
              setError(errorMessage(cause));
            } finally {
              setBusy(false);
            }
          }}
        >
          <TextField
            label="New password"
            name="password"
            type="password"
            autoComplete="new-password"
            required
            minLength={8}
            maxLength={128}
          />
          <FormError message={error} />
          <Button type="submit" tone="ink" size="lg" busy={busy}>
            Save password
          </Button>
        </form>
      )}
    </>
  );
}

export function VerifyEmail({ token }: { token?: string }) {
  const { user, reloadUser } = useAuth();
  const [result, setResult] = useState<"pending" | "done" | Error>("pending");
  const started = useRef(false);

  useEffect(() => {
    // each link works once, so never send it twice (strict mode runs effects twice)
    if (!token || started.current) return;
    started.current = true;
    authApi
      .verifyEmail(token)
      .then(() => setResult("done"))
      .catch((error: Error) => setResult(error));
  }, [token]);

  useEffect(() => {
    if (result === "done" && user) void reloadUser();
  }, [result, user, reloadUser]);

  if (!token) return <ErrorState error={new Error("This link is missing its token.")} />;

  return (
    <>
      <FormTitle kicker="Stamp of approval" title="Confirming your email" />
      {result === "pending" ? (
        <Loading label="Checking the link…" />
      ) : result === "done" ? (
        <div className="space-y-4">
          <p className="bg-mint-soft border-mint rounded-[3px] border-2 px-4 py-3 text-sm font-semibold">
            Email confirmed. You can now open a stall, too.
          </p>
          <ButtonLink href={user ? HOME_FOR_ROLE[user.role] : "/login"} tone="ink">
            Continue →
          </ButtonLink>
        </div>
      ) : (
        <ErrorState error={result} />
      )}
    </>
  );
}
