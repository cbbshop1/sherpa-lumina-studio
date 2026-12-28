// The barbershop view of a chart: how at home its chords are in the style, and
// how much of it rings on barbershop sevenths. It describes and never grades.
// The agreed rules are written out in docs/barbershop-rules.md.
import { parseChord, tidyKind, type Harmony, type Kind, type Reading } from "./harmony.ts";

export type Tier = 1 | 2 | 3 | 4 | 5 | 6;

export const TIERS: Record<Tier, { name: string; chords: string }> = {
  1: { name: "The heart of it", chords: "Major chords and barbershop sevenths" },
  2: { name: "Close to home", chords: "Ninths, minor sixths and half-diminished sevenths" },
  3: { name: "Familiar", chords: "Minor chords, and major chords with an added ninth" },
  4: { name: "Now and then", chords: "Minor sevenths and major sixths" },
  5: { name: "For color", chords: "Major sevenths, diminished and augmented chords, sevenths with a flatted fifth" },
  6: { name: "From outside the style", chords: "Anything else, like a sus4 or a 7♭9" },
};

const TIER_OF: Record<Kind, Tier> = {
  "": 1,
  "7": 1,
  "9": 2,
  m6: 2,
  m7b5: 2,
  m: 3,
  add9: 3,
  m7: 4,
  "6": 4,
  maj7: 5,
  dim: 5,
  dim7: 5,
  aug: 5,
  aug7: 5,
  "7b5": 5,
};

/** Where a chord sits, 1 being most at home. Null when there's no chord to place. */
export function tierOf(harmony: Pick<Harmony, "name" | "kind" | "heard">): Tier | null {
  if (!harmony.name) return null;
  if (harmony.heard === undefined) return TIER_OF[harmony.kind as Kind];
  // A typed name may be something Lumina only half knows, like a 7b9.
  const chord = parseChord(harmony.name);
  if (!chord) return null;
  const exact = tidyKind(chord.suffix);
  return exact === null ? 6 : TIER_OF[exact];
}

export type BarbershopView = {
  /** Share of the song's length, 0 to 1, spent on each tier that appears, most at home first. */
  tiers: { tier: Tier; share: number }[];
  /** Share Lumina couldn't put a name to, rests included. */
  unnamed: number;
  /** Share of the song's length on barbershop sevenths. Ninths don't count. */
  sevenths: number;
  /** Tier 5 and 6 chords, in order: worth noticing, not mistakes. */
  colors: { start: number; name: string }[];
};

export function barbershopView(reading: Reading): BarbershopView {
  const total = reading.barStarts[reading.barStarts.length - 1] || 1;
  const spent = new Map<Tier, number>();
  let sevenths = 0,
    named = 0;
  const colors: BarbershopView["colors"] = [];
  for (const harmony of reading.harmonies) {
    const tier = tierOf(harmony);
    if (!tier) continue;
    named += harmony.length;
    spent.set(tier, (spent.get(tier) ?? 0) + harmony.length);
    if (tier === 1 && harmony.kind === "7") sevenths += harmony.length;
    if (tier >= 5) colors.push({ start: harmony.start, name: harmony.name });
  }
  return {
    tiers: [...spent]
      .sort((a, b) => a[0] - b[0])
      .map(([tier, length]) => ({ tier, share: length / total })),
    unnamed: Math.max(0, 1 - named / total),
    sevenths: sevenths / total,
    colors,
  };
}
