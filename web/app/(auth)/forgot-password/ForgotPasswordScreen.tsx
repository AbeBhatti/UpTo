"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { Banner, Button, Field, Panel, formStyles as s } from "../../(app)/create/_shared/form";
import { forgotPassword } from "../../(app)/profile/_lib/authApi";

/**
 * Asks for the account's email and sends a reset link. The answer is the same
 * whether or not an account uses that email (POST /auth/forgot).
 */
export function ForgotPasswordScreen() {
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const trimmed = email.trim();
    if (!trimmed) return setError("Enter the email on your account.");
    setError(null);
    setBusy(true);
    const res = await forgotPassword({ email: trimmed });
    setBusy(false);
    if (res.ok) setSentTo(trimmed);
    else setError(res.error.message);
  }

  if (sentTo) {
    return (
      <Panel title="Check your email">
        <Banner tone="success">
          If an account uses {sentTo}, a reset link is on its way. It works once and expires in an hour.
        </Banner>
        <p className={s.footer}>
          <Link className={s.link} href="/sign-in">
            Back to sign in
          </Link>
        </p>
      </Panel>
    );
  }

  return (
    <Panel title="Reset your password" lede="Enter the email on your account, or your scu.edu address, and we'll send a link.">
      <form className={s.form} onSubmit={onSubmit} noValidate>
        <Field label="Email" error={error ?? undefined}>
          {(a) => (
            <input
              {...a}
              className={s.input}
              type="email"
              autoComplete="email"
              autoCapitalize="none"
              spellCheck={false}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          )}
        </Field>
        <Button type="submit" block busy={busy} busyLabel="Sending…">
          Send reset link
        </Button>
      </form>
      <p className={s.footer}>
        <Link className={s.link} href="/sign-in">
          Back to sign in
        </Link>
      </p>
    </Panel>
  );
}
