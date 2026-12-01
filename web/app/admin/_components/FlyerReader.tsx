"use client";

/**
 * Read a flyer (WO-15): the admin picks a photo of a flyer, Gemini reads it
 * on the server, and the draft comes back here as editable fields. Nothing
 * is published from the model's reading; the admin checks every field.
 *
 * Saving the edited draft into the review queue needs a create route the
 * contract does not have yet (see the WO-15 notes), so for now the panel
 * stops at the reviewed draft.
 */
import { useState, type ChangeEvent } from "react";
import type { ApiResponse, CategoryKey, FlyerUploadResponse } from "@upto/contracts";
import { Banner, Field, cx, formStyles as f } from "../../(app)/create/_shared/form";
import { uploadFlyer } from "../_lib/adminApi";
import { shrinkImage } from "../_lib/shrinkImage";
import s from "../admin.module.css";

type ApiError = Extract<ApiResponse<never>, { ok: false }>["error"];
type Draft = FlyerUploadResponse["draft"];

const TIME_ZONE = "America/Los_Angeles";
const CATEGORIES: CategoryKey[] = [
  "food", "clubs", "trips", "tabling", "career", "study", "reslife", "sports", "volunteer", "speakers", "invite",
];

/** An ISO instant as the value a datetime-local input shows, in campus time. */
function toCampusInput(iso: string | null): string {
  if (!iso) return "";
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: TIME_ZONE,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(new Date(iso))
      .map(({ type, value }) => [type, value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

type State =
  | { kind: "idle" }
  | { kind: "reading"; name: string }
  | { kind: "error"; error: ApiError }
  | { kind: "draft"; draft: Draft; confidence: number; starts: string; ends: string };

export function FlyerReader() {
  const [state, setState] = useState<State>({ kind: "idle" });

  async function onFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setState({ kind: "reading", name: file.name });
    const res = await uploadFlyer(await shrinkImage(file));
    if (!res.ok) return setState({ kind: "error", error: res.error });
    const { draft, confidence } = res.data;
    setState({ kind: "draft", draft, confidence, starts: toCampusInput(draft.startsAt), ends: toCampusInput(draft.endsAt) });
  }

  const edit = (patch: Partial<Extract<State, { kind: "draft" }>>) =>
    setState((current) => (current.kind === "draft" ? { ...current, ...patch } : current));
  const editDraft = (patch: Partial<Draft>) =>
    setState((current) => (current.kind === "draft" ? { ...current, draft: { ...current.draft, ...patch } } : current));

  return (
    <section className={s.section} aria-label="Read a flyer">
      <div className={s.sectionHead}>
        <h2 className={s.sectionTitle}>Read a flyer</h2>
        {state.kind === "draft" ? <span className={s.count}>{Math.round(state.confidence * 100)}% sure</span> : null}
      </div>

      <div className={s.flyerPanel}>
        <label className={s.flyerPick}>
          <span>{state.kind === "reading" ? `Reading ${state.name}…` : "Choose a flyer photo"}</span>
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp,image/heic,image/heif"
            className={s.flyerInput}
            disabled={state.kind === "reading"}
            onChange={(event) => void onFile(event)}
          />
        </label>

        {state.kind === "error" ? <Banner tone="danger">{state.error.message}</Banner> : null}

        {state.kind === "draft" ? (
          <div className={f.form}>
            <Banner title="Draft only">
              Read by Gemini. Check every field against the flyer; nothing has been published.
            </Banner>
            <Field label="Title">
              {(control) => (
                <input {...control} className={f.input} value={state.draft.title} maxLength={200} onChange={(e) => editDraft({ title: e.target.value })} />
              )}
            </Field>
            <div className={f.row}>
              <Field label="Starts (campus time)">
                {(control) => (
                  <input {...control} type="datetime-local" className={f.input} value={state.starts} onChange={(e) => edit({ starts: e.target.value })} />
                )}
              </Field>
              <Field label="Ends (campus time)" hint="Leave empty if the flyer gives no end time.">
                {(control) => (
                  <input {...control} type="datetime-local" className={f.input} value={state.ends} onChange={(e) => edit({ ends: e.target.value })} />
                )}
              </Field>
            </div>
            <div className={f.row}>
              <Field label="Location" error={state.draft.location ? null : "Not on the flyer. Fill this in."}>
                {(control) => (
                  <input {...control} className={f.input} value={state.draft.location} maxLength={200} onChange={(e) => editDraft({ location: e.target.value })} />
                )}
              </Field>
              <Field label="Category">
                {(control) => (
                  <select
                    {...control}
                    className={f.select}
                    value={state.draft.category ?? ""}
                    onChange={(e) => editDraft({ category: (e.target.value || null) as CategoryKey | null })}
                  >
                    <option value="">None</option>
                    {CATEGORIES.map((key) => (
                      <option key={key} value={key}>
                        {key}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            </div>
            <Field label="Description">
              {(control) => (
                <textarea
                  {...control}
                  className={cx(f.input, f.textarea)}
                  value={state.draft.description ?? ""}
                  maxLength={2000}
                  onChange={(e) => editDraft({ description: e.target.value || null })}
                />
              )}
            </Field>
          </div>
        ) : null}
      </div>
    </section>
  );
}
