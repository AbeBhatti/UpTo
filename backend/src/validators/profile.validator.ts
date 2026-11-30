import { z } from "zod";
import { AVATAR_SEED_MAX, NAME_MAX, PASSWORD_MAX, avatarSeedSchema } from "./auth.validator.js";

/**
 * Profile editing (PATCH /auth/me) and account deletion (POST /auth/delete).
 *
 * A sibling of auth.validator.ts, not an edit to it: that file is one of the
 * six Lab 5 validators and User.test.ts pins its messages. The limits and the
 * wording here are taken from it so the edit form rejects exactly what the
 * sign-up form rejects.
 *
 * Every object schema is .strict(): an unexpected key (username, email,
 * isAdmin...) is a 400, not silently ignored.
 */

export { AVATAR_SEED_MAX, NAME_MAX };

/** Same rule and same messages as signUpSchema.name. */
export const profileNameSchema = z
  .string("Name is required")
  .trim()
  .min(1, "Name is required")
  .max(NAME_MAX, `Name must be at most ${NAME_MAX} characters`);

export const updateProfileSchema = z
  .object({
    name: profileNameSchema.optional(),
    /** null clears the seed; a blank string is treated the same way. */
    avatarSeed: z
      .preprocess((value) => (typeof value === "string" && value.trim() === "" ? null : value), avatarSeedSchema.nullable())
      .optional(),
  })
  .strict()
  .refine((body) => body.name !== undefined || body.avatarSeed !== undefined, {
    message: "Nothing to update",
  });

export const deleteAccountSchema = z
  .object({
    password: z.string("Enter your password to confirm").min(1, "Enter your password to confirm").max(PASSWORD_MAX),
  })
  .strict();

export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
export type DeleteAccountInput = z.infer<typeof deleteAccountSchema>;
