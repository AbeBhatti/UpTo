import p from "./profile.module.css";

/**
 * The user's avatar: their initials on a colour chosen by their avatar seed.
 *
 * The seed is just a string (sign-up and PATCH /auth/me cap it at 64). The same
 * seed always gives the same colour, on any screen, and changing the seed is
 * how a user changes their avatar. The colours are the category accents from
 * tokens.css, so nothing here invents a value. No seed falls back to a hash of
 * the username so every account still gets a stable colour.
 */

const TONES = ["food", "clubs", "trips", "tabling", "career", "study"] as const;

function hash(text: string): number {
  let h = 0;
  for (const ch of text) h = (h * 31 + ch.codePointAt(0)!) >>> 0;
  return h;
}

export function initials(name: string) {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((word) => [...word][0]!.toUpperCase())
      .join("") || "?"
  );
}

export function toneFor(seed: string | null, username: string) {
  return TONES[hash(seed && seed.length > 0 ? seed : username) % TONES.length]!;
}

export function Avatar({
  name,
  username,
  seed,
  size = "large",
}: {
  name: string;
  username: string;
  seed: string | null;
  size?: "large" | "small";
}) {
  const tone = toneFor(seed, username);
  return (
    <span className={`${p.avatar} ${size === "small" ? p.avatarSmall : ""} ${p[`tone_${tone}`]}`} aria-hidden>
      {initials(name)}
    </span>
  );
}

/** A fresh random seed for the "Shuffle" button. */
export function randomSeed() {
  const words = ["sunrise", "redwood", "mission", "bronco", "orchard", "harbor", "meadow", "canyon", "lantern", "comet"];
  const word = words[Math.floor(Math.random() * words.length)]!;
  return `${word}-${Math.random().toString(36).slice(2, 7)}`;
}
