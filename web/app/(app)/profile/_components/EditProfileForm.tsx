"use client";

/**
 * WO-21: change your display name and avatar. PATCH /auth/me.
 *
 * The limits match sign-up exactly (backend/src/validators/auth.validator.ts):
 * name trimmed 1 to 80, avatar seed at most 64. The server is the authority;
 * these checks only save a round trip, and any server message is shown as-is.
 * Usernames are deliberately not editable (they are unique and appear in other
 * people's chat history).
 */
import { useState, type FormEvent } from "react";
import type { Me } from "@upto/contracts";
import { Banner, Button, Field, Panel, formStyles as s } from "../../create/_shared/form";
import { updateProfile } from "../_lib/authApi";
import { Avatar, randomSeed } from "./Avatar";
import p from "./profile.module.css";

export const NAME_MAX = 80;
export const AVATAR_SEED_MAX = 64;

type Errors = { name?: string; avatarSeed?: string };

export function localProfileErrors(name: string, seed: string): Errors {
  const errors: Errors = {};
  const trimmed = name.trim();
  if (trimmed.length === 0) errors.name = "Name is required";
  else if (trimmed.length > NAME_MAX) errors.name = `Name must be at most ${NAME_MAX} characters`;
  if (seed.length > AVATAR_SEED_MAX) errors.avatarSeed = `Avatar seed must be at most ${AVATAR_SEED_MAX} characters`;
  return errors;
}

export function EditProfileForm({ user, onSaved }: { user: Me; onSaved: (user: Me) => void }) {
  const [name, setName] = useState(user.name);
  const [seed, setSeed] = useState(user.avatarSeed ?? "");
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  const nextSeed = seed.trim() === "" ? null : seed;
  const changed = name.trim() !== user.name || nextSeed !== user.avatarSeed;

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setFormError(null);
    setSaved(false);
    const local = localProfileErrors(name, seed);
    setErrors(local);
    if (local.name || local.avatarSeed) return;

    const body: { name?: string; avatarSeed?: string | null } = {};
    if (name.trim() !== user.name) body.name = name.trim();
    if (nextSeed !== user.avatarSeed) body.avatarSeed = nextSeed;
    if (Object.keys(body).length === 0) return;

    setBusy(true);
    const res = await updateProfile(body);
    setBusy(false);
    if (res.ok) {
      setName(res.data.user.name);
      setSeed(res.data.user.avatarSeed ?? "");
      setSaved(true);
      onSaved(res.data.user);
      return;
    }
    if (res.error.field === "name" || res.error.field === "avatarSeed") {
      setErrors({ [res.error.field]: res.error.message });
    } else {
      setFormError(res.error.message);
    }
  }

  return (
    <Panel title="Edit profile" lede="This is how other students see you in chat and on Up-Tos.">
      <form className={s.form} onSubmit={onSubmit} noValidate>
        {formError ? <Banner tone="danger">{formError}</Banner> : null}
        {saved && !changed ? <Banner tone="success">Saved.</Banner> : null}

        <div className={p.identity}>
          <Avatar name={name.trim() || user.name} username={user.username} seed={nextSeed} />
          <div className={p.identityText}>
            <span className={p.identityMeta}>Preview</span>
            <span className={p.identityMeta}>@{user.username}</span>
          </div>
        </div>

        <Field
          label="Display name"
          error={errors.name}
          meta={`${name.trim().length}/${NAME_MAX}`}
          metaOver={name.trim().length > NAME_MAX}
        >
          {(a) => (
            <input
              {...a}
              className={s.input}
              autoComplete="name"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setErrors((prev) => ({ ...prev, name: undefined }));
                setSaved(false);
              }}
            />
          )}
        </Field>

        <div className={p.seedRow}>
          <Field
            label="Avatar"
            hint="Any word or phrase picks your colour. Leave blank for the default."
            error={errors.avatarSeed}
            meta={`${seed.length}/${AVATAR_SEED_MAX}`}
            metaOver={seed.length > AVATAR_SEED_MAX}
          >
            {(a) => (
              <input
                {...a}
                className={s.input}
                autoCapitalize="none"
                spellCheck={false}
                value={seed}
                onChange={(e) => {
                  setSeed(e.target.value);
                  setErrors((prev) => ({ ...prev, avatarSeed: undefined }));
                  setSaved(false);
                }}
              />
            )}
          </Field>
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              setSeed(randomSeed());
              setErrors((prev) => ({ ...prev, avatarSeed: undefined }));
              setSaved(false);
            }}
          >
            Shuffle
          </Button>
        </div>

        <div className={s.actions}>
          <Button type="submit" busy={busy} busyLabel="Saving…" disabled={!changed}>
            Save changes
          </Button>
          {changed ? (
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setName(user.name);
                setSeed(user.avatarSeed ?? "");
                setErrors({});
              }}
            >
              Cancel
            </Button>
          ) : null}
        </div>
      </form>
    </Panel>
  );
}
