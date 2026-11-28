/**
 * Profile pictures.
 *
 * A user's `avatar` column holds either an uploaded photo (a small data URL,
 * resized in the browser) or `style:<style>:<seed>`, a generated illustrated
 * avatar rendered server-side to SVG (no external requests).
 *
 * The generated styles are restricted to a formal, respectful look: business
 * attire (blazers, collared shirts), neat hair, calm friendly expressions and
 * soft professional backdrops. Playful-but-unprofessional parts (tongues,
 * eye-rolls, graphic tees, sunglasses, hoodies, party hats) are excluded.
 *   - "professional": DiceBear "Avataaars" by Pablo Stanley (free for personal
 *     and commercial use).
 *   - "portrait": DiceBear "Personas" by Draftbit (CC BY 4.0, attributed in the
 *     picker).
 */
import { createAvatar } from "@dicebear/core";
import * as avataaars from "@dicebear/avataaars";
import * as personas from "@dicebear/personas";

/** Soft, corporate backdrops (slate, sky, sage, sand, lavender, mist). */
const BACKDROPS = ["dbe4ee", "d6e6f5", "dce9e1", "efe6d8", "e3def0", "e2e8ec"];

/** Allowed parts for the professional style (exported for tests). */
export const PROFESSIONAL_PARTS = {
  clothing: ["blazerAndShirt", "blazerAndSweater", "collarAndSweater"],
  clothesColor: [
    "262e33",
    "3c4f5c",
    "25557c",
    "5199e4",
    "929598",
    "e6e6e6",
    "65c9ff",
  ],
  top: [
    "bob",
    "bun",
    "curly",
    "curvy",
    "straight01",
    "straight02",
    "straightAndStrand",
    "longButNotTooLong",
    "shortCurly",
    "shortFlat",
    "shortRound",
    "shortWaved",
    "sides",
    "theCaesar",
    "theCaesarAndSidePart",
    "dreads01",
    "hijab",
    "turban",
  ],
  hairColor: [
    "2c1b18",
    "4a312c",
    "724133",
    "a55728",
    "b58143",
    "d6b370",
    "e8e1e1",
  ],
  facialHairColor: ["2c1b18", "4a312c", "724133", "a55728", "b58143", "e8e1e1"],
  hatColor: ["262e33", "3c4f5c", "25557c", "929598", "e6e6e6"],
  eyes: ["default", "happy"],
  eyebrows: ["default", "defaultNatural", "flatNatural"],
  mouth: ["smile", "default"],
  facialHair: ["beardLight", "beardMedium"],
  facialHairProbability: 18,
  // Clear prescription frames only (the other options render as tinted / sunglasses).
  accessories: ["prescription01", "prescription02", "round"],
  accessoriesColor: ["262e33", "3c4f5c", "929598"],
  accessoriesProbability: 28,
  // Natural skin tones only (the yellow / orange cartoon tones are excluded).
  skinColor: ["614335", "ae5d29", "d08b5b", "edb98a", "ffdbb4"],
  style: ["default"],
} as const;

const professional = (seed: string, bg: string) =>
  createAvatar(avataaars, {
    seed,
    size: 128,
    radius: 0,
    backgroundColor: [bg],
    backgroundType: ["solid"],
    ...(structuredClone(PROFESSIONAL_PARTS) as Record<string, unknown>),
  });

/** Allowed parts for the portrait style (exported for tests). */
export const PORTRAIT_PARTS = {
  body: ["squared", "rounded"],
  clothingColor: ["2b3a4a", "3b5bdb", "456dff", "54708a", "6c7a89", "7555ca"],
  // Natural hair colours (no pink / coral) and natural skin tones.
  hairColor: ["362c47", "6c4545", "2c1b18", "724133", "b58143", "dee1f5"],
  skinColor: [
    "eeb4a4",
    "e7a391",
    "e5a07e",
    "d78774",
    "b16a5b",
    "92594b",
    "623d36",
  ],
  hair: [
    "long",
    "shortCombover",
    "curlyHighTop",
    "bobCut",
    "curly",
    "curlyBun",
    "buzzcut",
    "bobBangs",
    "bald",
    "balding",
    "fade",
    "straightBun",
    "shortComboverChops",
    "extraLong",
  ],
  eyes: ["open", "glasses", "happy"],
  mouth: ["smile", "lips"],
  nose: ["mediumRound", "smallRound"],
  facialHair: ["beardMustache", "shadow"],
  facialHairProbability: 15,
} as const;

const portrait = (seed: string, bg: string) =>
  createAvatar(personas, {
    seed,
    size: 128,
    backgroundColor: [bg],
    backgroundType: ["solid"],
    ...(structuredClone(PORTRAIT_PARTS) as Record<string, unknown>),
  });

export const AVATAR_STYLES = {
  professional: { label: "Professional", render: professional },
  portrait: { label: "Portrait", render: portrait },
} as const;
export type AvatarStyle = keyof typeof AVATAR_STYLES;

export const AVATAR_CREDITS =
  "“Avataaars” by Pablo Stanley (free for commercial use) and “Personas” by Draftbit (CC BY 4.0), via DiceBear.";

export const STYLE_RE =
  /^style:(professional|portrait):([A-Za-z0-9 ._-]{1,64})$/;
export const PHOTO_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
export const MAX_PHOTO_CHARS = 280_000;

export function isValidAvatar(v: string): boolean {
  return STYLE_RE.test(v) || (PHOTO_RE.test(v) && v.length <= MAX_PHOTO_CHARS);
}

/** Render a generated avatar to an SVG string. */
export function renderAvatarSvg(style: AvatarStyle, seed: string): string {
  let h = 0;
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATAR_STYLES[style]
    .render(seed, BACKDROPS[h % BACKDROPS.length]!)
    .toString();
}

/** URL the browser loads; `v` busts caches when the avatar changes. */
export function avatarUrl(
  userId: string,
  version: string | null | undefined,
): string | null {
  return version
    ? `/api/avatar/${userId}?v=${encodeURIComponent(String(Date.parse(version) || version))}`
    : null;
}
