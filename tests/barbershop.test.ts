import { test } from "node:test";
import assert from "node:assert/strict";
import { barbershopView, tierOf } from "../src/lib/barbershop.ts";
import { nameNotes, readHarmony, showChord } from "../src/lib/harmony.ts";
import type { Chart, ChartBar, ChartNote } from "../src/lib/musicxml.ts";

const ROOTS: Record<string, number> = { C: 0, Db: 1, D: 2, Eb: 3, E: 4, F: 5, "F#": 6, Gb: 6, G: 7, Ab: 8, A: 9, Bb: 10, B: 11 };
const SHAPES: Record<string, number[]> = {
  "": [0, 7, 12, 16],
  "7": [0, 7, 10, 16],
  "9": [0, 10, 14, 16],
  m: [0, 7, 12, 15],
  m7: [0, 7, 10, 15],
  dim7: [0, 6, 9, 15],
  add9: [0, 7, 14, 16],
};
/** Bars of four beats from chord names: "Ab:2" lasts two beats, "-" is silence. In A-flat unless told otherwise. */
function chart(chords: string, fifths = -4): Chart {
  const beats = chords.split(" ").flatMap((text) => {
    const [name, length = "1"] = text.split(":");
    return Array.from({ length: Number(length) }, () => name);
  });
  while (beats.length % 4) beats.push("-");
  const bars: ChartBar[] = [];
  for (let first = 0; first < beats.length; first += 4) {
    const parts = [0, 1, 2, 3].map((part) =>
      beats.slice(first, first + 4).map((name, at): ChartNote => {
        const found = /^([A-G][b#]?)(.*)$/.exec(name);
        const midi = found ? 36 + ROOTS[found[1]] + SHAPES[found[2]][3 - part] : null;
        return { at, length: 1, midi, step: "C", alter: 0, octave: 3, tieStart: false, tieStop: false };
      }),
    ) as ChartBar["parts"];
    bars.push({ number: String(first / 4 + 1), parts, length: 4, pickup: false, uneven: false });
  }
  return {
    title: "", composer: "", fifths, beats: 4, beatUnit: 4, bars, octaveTreble: true, loweredTop: false,
    voices: ["Tenor", "Lead", "Bari", "Bass"],
    repairs: { rejoinedBars: 0, movedNotes: 0, lengthenedNotes: 0, filledRests: 0, trimmedNotes: 0, unevenBars: 0 },
  };
}
const across = (chords: string, fifths?: number) =>
  readHarmony(chart(chords, fifths)).brackets.filter((bracket) => bracket.kind === "across");

test("a seventh sliding home stands in for the one across the clock", () => {
  const [move, ...more] = across("Ab:2 Bb7:2 A7:2 Ab:2");
  assert.equal(more.length, 0);
  assert.equal(move.label, "Across the clock: A7 to A♭");
  assert.equal(
    move.story,
    "Across the clock: B♭7 was headed for E♭. A7 comes in from the far side instead, and slides home to A♭. A7 stands in for E♭7, a tritone substitution.",
  );
  assert.deepEqual([move.start, move.end], [4, 8]);
  // Reached from somewhere else, it's the same stand-in told more simply.
  assert.equal(
    across("Ab:2 Bbm7:2 A7:2 Ab:2")[0].story,
    "Across the clock: A7 was headed for D, and lands home on A♭ instead. A7 stands in for E♭7, a tritone substitution.",
  );
});

test("landing across the clock from where it was going lets the circle start over", () => {
  // In C: D7 should fall to G7, slips to Db7, and the circle runs again from there.
  const [move] = across("C:2 D7:2 Db7:2 Gb7:2 C:4", 0);
  assert.equal(
    move.story,
    "Across the clock: D7 was headed for G, and lands on D♭7 instead. D♭7 stands in for G7, a tritone substitution. From there the circle starts over.",
  );
});

test("a run of slides is one move, not several", () => {
  const moves = across("Ab:2 Bb7:2 A7:2 Ab7:2 G7:2 C:2 Ab:4");
  assert.equal(moves.length, 1);
  assert.equal(moves[0].label, "Across the clock: B♭7, A7, A♭7, G7");
  assert.match(moves[0].story!, /^Down by half steps/);
  assert.match(moves[0].story!, /starts over\.$/);
});

test("dipping to a neighbor chord and back is not a move across the clock", () => {
  // Loveland, bars 25 to 26 and 8 to 9.
  assert.equal(across("Ab:2 Bb7:2 A7 Bb7:3 Eb7:4 Ab:4").length, 0);
  assert.equal(across("Ab:2 Eb7 D7 Eb7:2 Ab:2").length, 0);
  // Sliding up isn't one either, nor is the ordinary walk around the circle.
  assert.equal(across("Ab:2 G7:2 Ab:4").length, 0);
  assert.equal(across("Ab:2 F7:2 Bb7:2 Eb7:2 Ab:4").length, 0);
  // But a one-beat slide from outside, home and home again, still counts.
  assert.equal(across("Ab:3 A7 Ab:4").length, 1);
});

test("chords are placed by how at home they are", () => {
  const tier = (name: string, kind: string, heard?: string) => tierOf({ name, kind: kind as never, heard });
  assert.deepEqual(
    [["Ab", ""], ["Eb7", "7"], ["Bb9", "9"], ["Fm6", "m6"], ["Bbm7b5", "m7b5"], ["Cm", "m"], ["Abadd9", "add9"], ["Bbm7", "m7"], ["Db6", "6"], ["Dbmaj7", "maj7"], ["Adim7", "dim7"], ["Faug", "aug"]].map(
      ([name, kind]) => tier(name, kind),
    ),
    [1, 1, 2, 2, 2, 3, 3, 4, 4, 5, 5, 5],
  );
  assert.equal(tier("", ""), null);
  // Typed names go by exactly what was typed.
  assert.equal(tier("Eb7b9", "7", "A7"), 6);
  assert.equal(tier("Ebsus4", "", "Eb"), 6);
  assert.equal(tier("Eb7/G", "7", ""), 1);
  assert.equal(tier("Bridge", "", "Eb"), null);
});

test("the rest of the vocabulary has names now", () => {
  assert.deepEqual(nameNotes([48, 55, 62, 64]), { root: 0, kind: "add9" });
  assert.deepEqual(nameNotes([48, 56, 58, 64]), { root: 0, kind: "aug7" });
  assert.deepEqual(nameNotes([48, 54, 58, 64]), { root: 0, kind: "7b5" });
  // The same four notes with the other tritone note in the bass belong to that root.
  assert.deepEqual(nameNotes([42, 48, 58, 64]), { root: 6, kind: "7b5" });
  assert.equal(tierOf({ name: "Eb7#5", kind: "aug7", heard: "" }), 5);
  assert.equal(tierOf({ name: "Eb7b5", kind: "7b5" }), 5);
  const [first] = readHarmony(chart("Abadd9:4 Ab:4")).harmonies;
  assert.deepEqual([showChord(first.name), first.numeral], ["A♭add9", "Iadd9"]);
});

test("shares go by length, and ninths don't count as sevenths", () => {
  const view = barbershopView(readHarmony(chart("Ab:4 Eb7:4 Eb9:2 Adim7:2 -:4")));
  assert.deepEqual(view.tiers, [
    { tier: 1, share: 0.5 },
    { tier: 2, share: 0.125 },
    { tier: 5, share: 0.125 },
  ]);
  assert.equal(view.sevenths, 0.25);
  assert.equal(view.unnamed, 0.25);
  assert.deepEqual(view.colors, [{ start: 10, name: "Adim7" }]);
  // A typed 7b9 pulls like a seventh, but it isn't a barbershop seventh.
  const typed = chart("Ab:4 Eb7:4");
  typed.bars[1].chords = [{ at: 0, name: "Eb7b9" }];
  assert.equal(barbershopView(readHarmony(typed)).sevenths, 0);
});
