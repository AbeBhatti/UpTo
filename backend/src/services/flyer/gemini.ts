import { CAMPUS_TIME_ZONE, campusParts } from "../events/computed.js";
import { CATEGORY_KEYS, type ModelFlyer } from "./draft.js";

/**
 * Reads an event flyer with Google's Gemini API (WO-15): image in, the fields
 * printed on it out. Plain fetch against the REST endpoint, no SDK.
 *
 * GEMINI_API_KEY comes from the environment (aistudio.google.com/apikey).
 * Without it there is no reader and POST /admin/flyer says so. GEMINI_MODEL
 * overrides the model; the default is a Flash model on the free tier. Free
 * tier content may be used by Google to improve its products, which is
 * acceptable for flyers (they are posted publicly) but means nothing private
 * should go through this.
 */

export const DEFAULT_GEMINI_MODEL = "gemini-3.8-flash";
const ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models";

/** The formats Gemini accepts for images. */
export const FLYER_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/heic", "image/heif"] as const;

export type FlyerReader = (image: Buffer, mimeType: string) => Promise<ModelFlyer>;

/** A failure worth telling the admin about: quota, a bad key, the model being down. */
export class FlyerReadError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "FlyerReadError";
  }
}

export function flyerPrompt(now: Date): string {
  const { year, month, day, weekday } = campusParts(now);
  const today = `${weekday} ${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return [
    "This image is a flyer for an event at Santa Clara University. Read it and return one JSON object with these keys:",
    '- "title": the event name, as printed, at most 200 characters.',
    '- "description": one or two plain sentences on what the event is, from the flyer only. Mention food, cost or sign-up if printed. Null if there is nothing beyond the title.',
    `- "startsAtLocal": when it starts, as "YYYY-MM-DDTHH:MM" in local campus time (${CAMPUS_TIME_ZONE}), exactly the clock time printed. Today is ${today}. If the flyer gives no year, use the next date on or after today that matches. If it gives a date but no time, null.`,
    '- "endsAtLocal": the same format for when it ends, or null if not printed.',
    '- "location": the room or place as printed, e.g. "Benson Center 21". Null if not printed.',
    `- "category": the best fit of ${CATEGORY_KEYS.map((key) => `"${key}"`).join(", ")}, or null.`,
    '- "confidence": a number from 0 to 1 for how sure you are that title, start time and location are right.',
    "Do not invent anything not on the flyer. If the image is not an event flyer, return all nulls and confidence 0.",
  ].join("\n");
}

interface GeminiResponse {
  candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
  error?: { code?: number; message?: string; status?: string };
}

export interface GeminiOptions {
  apiKey: string;
  model?: string;
  now?: () => Date;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export function createGeminiFlyerReader(options: GeminiOptions): FlyerReader {
  const model = options.model || DEFAULT_GEMINI_MODEL;
  const doFetch = options.fetch ?? fetch;
  const now = options.now ?? (() => new Date());
  return async (image, mimeType) => {
    let response: Response;
    try {
      response = await doFetch(`${ENDPOINT}/${encodeURIComponent(model)}:generateContent`, {
        method: "POST",
        // The key goes in a header, never the URL, so it cannot end up in a log line.
        headers: { "content-type": "application/json", "x-goog-api-key": options.apiKey },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ inline_data: { mime_type: mimeType, data: image.toString("base64") } }, { text: flyerPrompt(now()) }] }],
          generationConfig: { responseMimeType: "application/json", temperature: 0.1 },
        }),
        signal: AbortSignal.timeout(options.timeoutMs ?? 30_000),
      });
    } catch (error) {
      throw new FlyerReadError(`Couldn't reach Gemini: ${error instanceof Error ? error.message : String(error)}`, 503);
    }

    const body = (await response.json().catch(() => ({}))) as GeminiResponse;
    if (!response.ok) {
      if (response.status === 429) {
        throw new FlyerReadError("Gemini's free quota is used up for now. Try again later, or enter this event by hand.", 503);
      }
      if (response.status === 400 || response.status === 401 || response.status === 403) {
        throw new FlyerReadError(`Gemini refused the request (${body.error?.status ?? response.status}): check GEMINI_API_KEY and GEMINI_MODEL.`, 503);
      }
      throw new FlyerReadError(`Gemini answered ${response.status}. Try again in a moment.`, 503);
    }
    if (body.promptFeedback?.blockReason) {
      throw new FlyerReadError("Gemini wouldn't read that image. Enter this event by hand.", 422);
    }
    const text = body.candidates?.[0]?.content?.parts?.map((part) => part.text ?? "").join("") ?? "";
    try {
      // Some models wrap JSON in a code fence even when asked not to.
      const parsed: unknown = JSON.parse(text.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, ""));
      const object = Array.isArray(parsed) ? parsed[0] : parsed;
      if (object === null || typeof object !== "object") throw new Error("not an object");
      return object as ModelFlyer;
    } catch {
      throw new FlyerReadError("Gemini's answer wasn't readable. Try again, or enter this event by hand.", 502);
    }
  };
}

/** The real reader, or null when GEMINI_API_KEY is not set. */
export function geminiFlyerReaderFromEnv(env: NodeJS.ProcessEnv = process.env): FlyerReader | null {
  const apiKey = env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  return createGeminiFlyerReader({ apiKey, model: env.GEMINI_MODEL?.trim() });
}
