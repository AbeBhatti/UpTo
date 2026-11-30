"use client";

/**
 * WO-16: delete your account. POST /auth/delete.
 *
 * Two deliberate steps, plus the password, because this cannot be undone: the
 * server deletes the user row and every table that hangs off it cascades.
 */
import { useState, type FormEvent } from "react";
import Link from "next/link";
import { Banner, Button, Field, Panel, formStyles as s } from "../../create/_shared/form";
import { deleteAccount } from "../_lib/authApi";
import { turnOffPushInThisBrowser } from "../../notifications/_lib/push";
import p from "./profile.module.css";

export function DeleteAccount({ onDeleted }: { onDeleted: () => void }) {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (!password) return setError("Enter your password to confirm");
    setBusy(true);
    const res = await deleteAccount({ password });
    if (res.ok) {
      // The server already deleted the subscription with the account; this
      // only tidies up the browser's side so it stops asking a dead endpoint.
      await turnOffPushInThisBrowser({ tellServer: false });
      setBusy(false);
      onDeleted();
      return;
    }
    setBusy(false);
    setError(res.error.message);
  }

  return (
    <Panel title="Delete account">
      {!open ? (
        <>
          <p className={s.lede}>
            Permanently removes your account and everything attached to it. See the{" "}
            <Link href="/privacy#deleting">privacy policy</Link> for exactly what that covers.
          </p>
          <div className={s.actions}>
            <Button variant="secondary" className={p.danger} onClick={() => setOpen(true)}>
              Delete my account…
            </Button>
          </div>
        </>
      ) : (
        <form className={s.form} onSubmit={onSubmit} noValidate>
          <Banner tone="danger" title="This can't be undone">
            Deleting removes, immediately and for good:
          </Banner>
          <ul className={p.list}>
            <li>your profile, sign-in details and SCU verification</li>
            <li>your RSVPs, Up-Tos, polls and poll answers</li>
            <li>your drops and drop votes</li>
            <li>your chat messages and memberships</li>
            <li>reports you filed, notifications, and notification settings</li>
          </ul>
          <Field label="Password" error={error}>
            {(a) => (
              <input
                {...a}
                className={s.input}
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  setError(null);
                }}
              />
            )}
          </Field>
          <div className={s.actions}>
            <Button type="submit" variant="secondary" className={p.danger} busy={busy} busyLabel="Deleting…">
              Permanently delete my account
            </Button>
            <Button
              type="button"
              variant="ghost"
              disabled={busy}
              onClick={() => {
                setOpen(false);
                setPassword("");
                setError(null);
              }}
            >
              Keep my account
            </Button>
          </div>
        </form>
      )}
    </Panel>
  );
}
