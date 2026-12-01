"use client";

import { useMemo, useState, type FormEvent } from "react";
import {
  CAMPUS_PLACES,
  OTHER_PLACE_ID,
  campusPlace,
  placeLabel,
  type CampusPlaceGroup,
  type CreateUpToRequest,
  type UpTo,
} from "@upto/contracts";
import { Banner, Button, Field, Panel, formStyles as s, type FieldErrors } from "../_shared/form";
import { UPTO_DESCRIPTION_MAX, descriptionLength, toDescriptionField } from "../_shared/description";
import { createUpTo } from "../_lib/upToApi";
import { SharePanel } from "./SharePanel";

type FieldName = "title" | "description" | "scheduledAt" | "location" | "room";

export interface CreateUpToValues {
  title: string;
  description: string;
  /** `<input type="datetime-local">` value, in the viewer's local time. */
  when: string;
  /** A CAMPUS_PLACES id, OTHER_PLACE_ID, or "" before one is picked. */
  placeId: string;
  /** Room or spot inside the place; for "Somewhere else", the whole place. */
  room: string;
}

/** The dropdown's sections, in this order, each sorted by name. */
const GROUPS: CampusPlaceGroup[] = ["Academic", "Student life", "Residence halls", "Athletics", "Arts", "Outdoors"];
const PLACES_BY_GROUP = GROUPS.map((group) => ({
  group,
  places: CAMPUS_PLACES.filter((place) => place.group === group).sort((a, b) => a.name.localeCompare(b.name)),
}));
const ROOM_MAX = 40;

/** datetime-local wants "YYYY-MM-DDTHH:mm" in local time. */
export function toLocalInputValue(d: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function nextHour(now = new Date()) {
  const d = new Date(now);
  d.setMinutes(0, 0, 0);
  d.setHours(d.getHours() + 1);
  return d;
}

const EMPTY: CreateUpToValues = { title: "", description: "", when: "", placeId: "", room: "" };

export function CreateUpToForm({
  initialValues,
  onPublished,
}: {
  initialValues?: Partial<CreateUpToValues>;
  onPublished?: (upTo: UpTo) => void;
}) {
  const [values, setValues] = useState<CreateUpToValues>(() => ({
    ...EMPTY,
    when: toLocalInputValue(nextHour()),
    ...initialValues,
  }));
  const [errors, setErrors] = useState<FieldErrors<FieldName>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [published, setPublished] = useState<UpTo | null>(null);

  const descLen = useMemo(() => descriptionLength(values.description), [values.description]);
  const over = descLen > UPTO_DESCRIPTION_MAX;

  const set = (k: keyof CreateUpToValues) => (e: { target: { value: string } }) => {
    setValues((p) => ({ ...p, [k]: e.target.value }));
    const map: Record<keyof CreateUpToValues, FieldName> = {
      title: "title",
      description: "description",
      when: "scheduledAt",
      placeId: "location",
      room: "room",
    };
    setErrors((p) => ({ ...p, [map[k]]: undefined }));
  };

  async function onSubmit(ev: FormEvent) {
    ev.preventDefault();
    setFormError(null);

    const local: FieldErrors<FieldName> = {};
    if (!values.title.trim()) local.title = "Give it a title.";
    const other = values.placeId === OTHER_PLACE_ID;
    const place = other ? undefined : campusPlace(values.placeId);
    const room = values.room.trim();
    if (!other && !place) local.location = "Pick a place.";
    if (other && !room) local.room = "Say where it is.";
    if (room.length > ROOM_MAX) local.room = `Keep it to ${ROOM_MAX} characters.`;
    const when = values.when ? new Date(values.when) : null;
    if (!when || Number.isNaN(when.getTime())) local.scheduledAt = "Pick a date and time.";
    else if (when.getTime() < Date.now()) local.scheduledAt = "Pick a time that hasn't passed.";
    if (over) local.description = `Keep it to ${UPTO_DESCRIPTION_MAX.toLocaleString()} characters.`;
    setErrors(local);
    if (Object.keys(local).length || !when) return;

    const body: CreateUpToRequest = {
      title: values.title.trim(),
      description: toDescriptionField(values.description),
      scheduledAt: when.toISOString(),
      // The server rebuilds location (and the map pin) from placeId + room; this is the same label.
      location: place ? placeLabel(place, room) : room,
      placeId: other ? OTHER_PLACE_ID : values.placeId,
      ...(place && room ? { room } : {}),
      publish: true,
    };

    setBusy(true);
    const res = await createUpTo(body);
    setBusy(false);
    if (res.ok) {
      setPublished(res.data);
      onPublished?.(res.data);
      return;
    }
    const raw = res.error.field;
    const field: FieldName | undefined = raw === "placeId" ? "location" : (raw as FieldName | undefined);
    if (field && ["title", "description", "scheduledAt", "location", "room"].includes(field)) setErrors({ [field]: res.error.message });
    else setFormError(res.error.message);
  }

  if (published) {
    return (
      <SharePanel
        upTo={published}
        onCreateAnother={() => {
          setPublished(null);
          setValues({ ...EMPTY, when: toLocalInputValue(nextHour()) });
        }}
      />
    );
  }

  return (
    <Panel title="Post an Up-To" lede="A plan of your own. Anyone with the link can see it.">
      <form className={s.form} onSubmit={onSubmit} noValidate>
        {formError ? <Banner tone="danger">{formError}</Banner> : null}

        <Field label="What's the plan?" error={errors.title}>
          {(a) => (
            <input {...a} className={s.input} placeholder="CSEN 174 study session" value={values.title} onChange={set("title")} />
          )}
        </Field>

        <div className={s.row}>
          <Field label="When" error={errors.scheduledAt}>
            {(a) => (
              <input
                {...a}
                className={s.input}
                type="datetime-local"
                min={toLocalInputValue(new Date())}
                value={values.when}
                onChange={set("when")}
              />
            )}
          </Field>
        </div>

        <div className={s.row}>
          <Field label="Where" error={errors.location}>
            {(a) => (
              <select {...a} className={s.select} value={values.placeId} onChange={set("placeId")}>
                <option value="" disabled>
                  Choose a place on campus
                </option>
                {PLACES_BY_GROUP.map(({ group, places }) => (
                  <optgroup key={group} label={group}>
                    {places.map((place) => (
                      <option key={place.id} value={place.id}>
                        {place.name}
                      </option>
                    ))}
                  </optgroup>
                ))}
                <optgroup label="Not listed">
                  <option value={OTHER_PLACE_ID}>Somewhere else…</option>
                </optgroup>
              </select>
            )}
          </Field>
          {values.placeId === OTHER_PLACE_ID ? (
            <Field label="Where exactly?" hint="It won't get a map pin, but it shows on Discover." error={errors.room}>
              {(a) => (
                <input {...a} className={s.input} placeholder="Off campus: Pizza My Heart" maxLength={ROOM_MAX} value={values.room} onChange={set("room")} />
              )}
            </Field>
          ) : (
            <Field label="Room or spot" hint="Optional." error={errors.room}>
              {(a) => (
                <input {...a} className={s.input} placeholder="Room 204, 3rd floor, front lawn…" maxLength={ROOM_MAX} value={values.room} onChange={set("room")} />
              )}
            </Field>
          )}
        </div>

        <Field
          label="Details"
          hint="Optional. Extra blank lines and hidden characters are tidied up when you post."
          error={errors.description}
          meta={`${descLen.toLocaleString()} / ${UPTO_DESCRIPTION_MAX.toLocaleString()}`}
          metaOver={over}
        >
          {(a) => (
            <textarea
              {...a}
              aria-invalid={a["aria-invalid"] || over}
              className={s.textarea}
              placeholder="What to bring, who it's for, how to find you…"
              value={values.description}
              onChange={set("description")}
            />
          )}
        </Field>

        <Button type="submit" block busy={busy} busyLabel="Publishing…" disabled={over}>
          Publish
        </Button>
      </form>
    </Panel>
  );
}
