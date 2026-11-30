import { z } from "zod";

/**
 * Push subscription bodies (WO-14). The browser's PushSubscription.toJSON()
 * also carries `expirationTime`; the web client sends only endpoint and keys,
 * and anything else is a 400 like everywhere else (.strict()).
 */

export const ENDPOINT_MAX = 2048;
export const PUSH_KEY_MAX = 255;

const base64url = /^[A-Za-z0-9_-]+={0,2}$/;

const endpointSchema = z
  .string("Subscription endpoint is required")
  .trim()
  .max(ENDPOINT_MAX, "Subscription endpoint is too long")
  .pipe(z.url("Subscription endpoint must be a URL"))
  .refine((value) => value.startsWith("https://"), "Subscription endpoint must be https");

const keySchema = (name: string) =>
  z
    .string(`${name} is required`)
    .min(1, `${name} is required`)
    .max(PUSH_KEY_MAX, `${name} is too long`)
    .regex(base64url, `${name} must be base64url`);

export const pushSubscribeSchema = z
  .object({
    endpoint: endpointSchema,
    keys: z.object({ p256dh: keySchema("p256dh"), auth: keySchema("auth") }, "keys is required").strict(),
  })
  .strict();

export const pushUnsubscribeSchema = z.object({ endpoint: endpointSchema }).strict();

/** POST /notifications/read takes no body; an empty object is allowed. */
export const markReadSchema = z.object({}).strict();

export type PushSubscribeInput = z.infer<typeof pushSubscribeSchema>;
