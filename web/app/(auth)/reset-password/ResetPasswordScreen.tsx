"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Banner, Button, Field, Panel, formStyles as s } from "../../(app)/create/_shared/form";
import { resetPassword } from "../../(app)/profile/_lib/authApi";

/** Same limits as sign-up (backend/src/validators/auth.validator.ts). */
const PASSWORD_MIN = 6;
const PASSWORD_MAX = 128;

/**
 * Opened from the emailed link (/reset-password?token=…). Sets the new
 * password, which signs this device in and every other one out.
 */
export function ResetPasswordScreen() {
  const router = useRouter();
  const token = useSearchParams().get("token") ?? "";
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [errors, setErrors] = useState<{ password?: string; confirm?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [deadLink, setDeadLink] = useState(!token);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setFormError(null);
    const local: typeof errors = {};
    if (password.length < PASSWORD_MIN) local.password = `Password must be at least ${PASSWORD_MIN} characters`;
    else if (password.length > PASSWORD_MAX) local.password = `Password must be at most ${PASSWORD_MAX} characters`;
    if (confirm !== password) local.confirm = "Passwords don't match.";
    setErrors(local);
    if (Object.keys(local).length) return;

    setBusy(true);
    const res = await resetPassword({ token, password });
    setBusy(false);
    if (res.ok) {
      router.replace("/home");
      router.refresh();
      return;
    }
    if (res.error.code === "expired") setDeadLink(true);
    else if (res.error.field === "password") setErrors({ password: res.error.message });
    else setFormError(res.error.message);
  }

  if (deadLink) {
    return (
      <Panel title="This link doesn't work">
        <Banner tone="danger">Reset links work once and expire after an hour. Ask for a new one.</Banner>
        <p className={s.footer}>
          <Link className={s.link} href="/forgot-password">
            Send a new link
          </Link>
        </p>
      </Panel>
    );
  }

  return (
    <Panel title="Choose a new password" lede="You'll be signed out everywhere else.">
      <form className={s.form} onSubmit={onSubmit} noValidate>
        {formError ? <Banner tone="danger">{formError}</Banner> : null}
        <Field label="New password" error={errors.password}>
          {(a) => (
            <input
              {...a}
              className={s.input}
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          )}
        </Field>
        <Field label="Confirm new password" error={errors.confirm}>
          {(a) => (
            <input
              {...a}
              className={s.input}
              type="password"
              autoComplete="new-password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
            />
          )}
        </Field>
        <Button type="submit" block busy={busy} busyLabel="Saving…">
          Set password
        </Button>
      </form>
    </Panel>
  );
}
