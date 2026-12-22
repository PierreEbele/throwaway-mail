import type { InputHTMLAttributes, ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { ErrorText } from "../../components/ui";

export const PASSWORD_MIN = 10;

/** Centered card shared by the login, setup and invite pages. */
export function AuthCard({ subtitle, error, children }: { subtitle: string; error?: unknown; children: ReactNode }) {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-zinc-50 bg-[radial-gradient(ellipse_at_top,rgb(184_70_31/0.08),transparent_60%)] p-4 dark:bg-zinc-950 dark:bg-[radial-gradient(ellipse_at_top,rgb(184_70_31/0.15),transparent_60%)]">
      <div className="card w-full max-w-sm p-8 shadow-xl shadow-zinc-900/5">
        <div className="mb-8 text-center">
          <img src="/favicon.svg" alt="" className="mx-auto size-12" />
          <h1 className="mt-4 text-2xl font-semibold tracking-tight">Throwaway Mail</h1>
          <p className="mt-1 text-sm text-zinc-500">{subtitle}</p>
        </div>
        {!!error && (
          <div className="mb-4">
            <ErrorText error={error} />
          </div>
        )}
        {children}
      </div>
    </main>
  );
}

export { useT } from "../../i18n";

export function Field({ id, label, hint, ...input }: { id: string; label: string; hint?: string } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div>
      <label htmlFor={id} className="label">
        {label}
      </label>
      <input id={id} className="input" {...input} />
      {hint && <p className="mt-1 text-xs text-zinc-500">{hint}</p>}
    </div>
  );
}

/** After a password sign-in the session cookie is set: reload the user, then go into the app. */
export function useAfterSignIn() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  return async (to = "/") => {
    await Promise.all([qc.refetchQueries({ queryKey: ["me"] }), qc.refetchQueries({ queryKey: ["status"] })]);
    navigate(to, { replace: true });
  };
}
