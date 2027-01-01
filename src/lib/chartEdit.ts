// Fix a chart by hand. Every function here takes bars and returns new ones, so
// undo is only a matter of keeping the old list. The rule throughout: a part
// that filled its bar still fills it afterwards. Shortening a note leaves a
// rest, lengthening one takes its time from what follows, and nothing slides
// unless the bar was already too long, or the singer asks for it to.
import type { Chart, ChartBar, ChartNote } from "./musicxml.ts";

/** One note or rest: which bar (counted from 0), which part, and where it starts. */
export type Spot = { bar: number; part: number; at: number };

const LETTERS = "CDEFGAB";
const HALF_STEPS = [0, 2, 4, 5, 7, 9, 11];
const SHARP_ORDER = "FCGDAEB",
  FLAT_ORDER = "BEADGCF";
const LOWEST = 28, // E1
  HIGHEST = 88; // E6
/** Where a part's first note goes when it has no neighbour to copy. */
const MIDDLE: [string, number][] = [
  ["E", 4],
  ["C", 4],
  ["G", 3],
  ["C", 3],
];

const snap = (value: number) => Math.round(value * 96) / 96;
const endOf = (note: ChartNote) => snap(note.at + note.length);
const filled = (part: ChartNote[]) => (part.length ? snap(Math.max(...part.map(endOf))) : 0);
const inOrder = (part: ChartNote[]) => [...part].sort((a, b) => a.at - b.at);

export const midiOf = (step: string, alter: number, octave: number) =>
  (octave + 1) * 12 + HALF_STEPS[LETTERS.indexOf(step)] + alter;

/** The sharp or flat the key signature already gives a letter. */
export const keyAlter = (fifths: number, step: string) =>
  fifths > 0
    ? SHARP_ORDER.slice(0, fifths).includes(step)
      ? 1
      : 0
    : FLAT_ORDER.slice(0, -fifths).includes(step)
      ? -1
      : 0;

const rest = (at: number, length: number): ChartNote => ({
  at: snap(at),
  length: snap(length),
  midi: null,
  step: "",
  alter: 0,
  octave: 0,
  tieStart: false,
  tieStop: false,
});

/** Silence written as the rests a singer expects, shortest first: 2.5 beats is an eighth and a half. */
function rests(from: number, to: number, barLength: number): ChartNote[] {
  const whole = snap(to - from);
  if (whole <= 0) return [];
  if (from === 0 && to === barLength) return [rest(0, whole)];
  const sizes: number[] = [];
  let left = whole;
  for (const size of [4, 2, 1, 0.5, 0.25, 0.125])
    while (left >= size - 1e-6) {
      sizes.unshift(size);
      left = snap(left - size);
    }
  // Triplets and other odd gaps stay one piece.
  if (left > 0) return [rest(from, whole)];
  let at = from;
  return sizes.map((size) => {
    const piece = rest(at, size);
    at = snap(at + size);
    return piece;
  });
}

/** The part with rests written into every gap, so there is always something to select. */
export function withRests(part: ChartNote[], barLength: number): ChartNote[] {
  const out: ChartNote[] = [];
  let at = 0;
  for (const note of inOrder(part)) {
    if (note.at > at) out.push(...rests(at, note.at, barLength));
    out.push(note);
    at = Math.max(at, endOf(note));
  }
  if (at < barLength) out.push(...rests(at, barLength, barLength));
  return out;
}

const addsUp = (parts: ChartNote[][], length: number) =>
  parts.every((part) => part.length > 0 && filled(part) === length);

/** The bars as they look while editing: gaps show as rests, but keep their "?". */
export const showGaps = (bars: ChartBar[]): ChartBar[] =>
  bars.map((bar) => ({
    ...bar,
    parts: bar.parts.map((part) => withRests(part, bar.length)) as ChartBar["parts"],
  }));

/** A chart with its bars swapped for edited ones. */
export function withBars(chart: Chart, bars: ChartBar[]): Chart {
  return {
    ...chart,
    bars,
    repairs: { ...chart.repairs, unevenBars: bars.filter((bar) => bar.uneven).length },
  };
}

export function noteAt(bars: ChartBar[], spot: Spot): ChartNote | undefined {
  const bar = bars[spot.bar];
  return bar && withRests(bar.parts[spot.part], bar.length).find((note) => note.at === spot.at);
}

/** Put a changed part back, recheck the bar, and let go of ties that no longer join two of the same note. */
function replacePart(bars: ChartBar[], bar: number, part: number, notes: ChartNote[]): ChartBar[] {
  const before = new Set(bars.flatMap((each, i) => (Math.abs(i - bar) <= 1 ? each.parts[part] : [])));
  const next = [...bars];
  const swap = (index: number, list: ChartNote[]) => {
    const parts = [...next[index].parts] as ChartBar["parts"];
    parts[part] = list;
    next[index] = { ...next[index], parts, uneven: !addsUp(parts, next[index].length) };
  };
  swap(bar, inOrder(notes));

  const line = [bar - 1, bar, bar + 1]
    .filter((index) => next[index])
    .flatMap((index) => next[index].parts[part].map((_, at) => ({ index, at })));
  const get = ({ index, at }: { index: number; at: number }) => next[index].parts[part][at];
  const set = (place: { index: number; at: number }, change: Partial<ChartNote>) => {
    const list = [...next[place.index].parts[part]];
    list[place.at] = { ...list[place.at], ...change };
    const parts = [...next[place.index].parts] as ChartBar["parts"];
    parts[part] = list;
    next[place.index] = { ...next[place.index], parts };
  };
  for (let i = 0; i + 1 < line.length; i++) {
    const a = get(line[i]),
      b = get(line[i + 1]);
    // Neighbours nobody touched keep whatever marks the scan gave them.
    if (before.has(a) && before.has(b)) continue;
    if (a.midi !== null && a.midi === b.midi && a.tieStart && b.tieStop) continue;
    if (a.tieStart) set(line[i], { tieStart: false });
    if (b.tieStop) set(line[i + 1], { tieStop: false });
  }
  return next;
}

/** Work on one part of one bar, with its gaps already filled and the spot found. */
function change(
  bars: ChartBar[],
  spot: Spot,
  how: (notes: ChartNote[], index: number, barLength: number) => ChartNote[],
): ChartBar[] {
  const bar = bars[spot.bar];
  if (!bar) return bars;
  const notes = withRests(bar.parts[spot.part], bar.length);
  const index = notes.findIndex((note) => note.at === spot.at);
  if (index < 0) return bars;
  const done = how(notes, index, bar.length);
  return done === notes ? bars : replacePart(bars, spot.bar, spot.part, done);
}

const slide = (notes: ChartNote[], by: number) =>
  notes.map((note) => ({ ...note, at: snap(note.at + by) }));

// ---- Length

/** The longest this note could be made without crossing the barline. */
export function roomFor(bars: ChartBar[], spot: Spot) {
  const bar = bars[spot.bar];
  return bar ? Math.max(0, snap(bar.length - spot.at)) : 0;
}

export function setLength(bars: ChartBar[], spot: Spot, length: number): ChartBar[] {
  return change(bars, spot, (notes, index, barLength) => {
    const note = notes[index];
    const wanted = snap(Math.min(length, Math.max(barLength - note.at, 0) || length));
    if (wanted === note.length || wanted <= 0) return notes;
    const changed = { ...note, length: wanted };
    const before = notes.slice(0, index),
      after = notes.slice(index + 1);
    const end = endOf(changed);
    if (wanted < note.length) {
      const freed = snap(note.length - wanted);
      // In a bar that was too long, the time goes to pulling the rest of it back in.
      const pull = Math.min(freed, Math.max(0, snap(filled(notes) - barLength)));
      const gap = snap(freed - pull);
      return [...before, changed, ...rests(end, snap(end + gap), barLength), ...slide(after, -pull)];
    }
    // Longer: take the time from what follows.
    const kept = after
      .filter((later) => endOf(later) > end)
      .map((later) =>
        later.at >= end
          ? later
          : { ...later, at: end, length: snap(endOf(later) - end), tieStop: false },
      );
    return [...before, changed, ...kept];
  });
}

// ---- Pitch

export type Pitch = { step: string; alter: number; octave: number };

export function setPitch(bars: ChartBar[], spot: Spot, pitch: Pitch): ChartBar[] {
  const midi = midiOf(pitch.step, pitch.alter, pitch.octave);
  if (midi < LOWEST || midi > HIGHEST) return bars;
  return change(bars, spot, (notes, index) => {
    const note = notes[index];
    if (note.midi === midi && note.step === pitch.step) return notes;
    return notes.map((each) => (each === note ? { ...each, ...pitch, midi } : each));
  });
}

/** Up or down the scale by letters, taking the key's own sharps and flats. */
export function stepPitch(note: Pitch, by: number, fifths: number): Pitch {
  const place = note.octave * 7 + LETTERS.indexOf(note.step) + by;
  const step = LETTERS[((place % 7) + 7) % 7];
  return { step, alter: keyAlter(fifths, step), octave: Math.floor(place / 7) };
}

/** The named letter, in whichever octave sits closest to `near`. */
export function nearestPitch(step: string, near: Pitch, fifths: number): Pitch {
  const from = near.octave * 7 + LETTERS.indexOf(near.step);
  const octave = [near.octave - 1, near.octave, near.octave + 1].sort(
    (a, b) =>
      Math.abs(a * 7 + LETTERS.indexOf(step) - from) - Math.abs(b * 7 + LETTERS.indexOf(step) - from),
  )[0];
  return { step, alter: keyAlter(fifths, step), octave };
}

/** What a rest becomes when it turns into a note: the part's last sung pitch before it, or the next one after. */
export function pitchFor(bars: ChartBar[], spot: Spot, fifths: number): Pitch {
  const sung = (note: ChartNote) => note.midi !== null;
  for (let bar = spot.bar; bar >= 0; bar--) {
    const found = inOrder(bars[bar].parts[spot.part])
      .filter((note) => sung(note) && (bar < spot.bar || note.at < spot.at))
      .pop();
    if (found) return { step: found.step, alter: found.alter, octave: found.octave };
  }
  for (let bar = spot.bar; bar < bars.length; bar++) {
    const found = inOrder(bars[bar].parts[spot.part]).find(
      (note) => sung(note) && (bar > spot.bar || note.at > spot.at),
    );
    if (found) return { step: found.step, alter: found.alter, octave: found.octave };
  }
  const [step, octave] = MIDDLE[spot.part];
  return { step, alter: keyAlter(fifths, step), octave };
}

// ---- Rests, removing, adding

export const makeRest = (bars: ChartBar[], spot: Spot): ChartBar[] =>
  change(bars, spot, (notes, index) =>
    notes[index].midi === null
      ? notes
      : notes.map((note, at) => (at === index ? rest(note.at, note.length) : note)),
  );

/** Take a note or rest out and close the gap: what follows in the bar moves up. */
export const takeOut = (bars: ChartBar[], spot: Spot): ChartBar[] =>
  change(bars, spot, (notes, index, barLength) => {
    // Alone in its bar, there is nothing to move up: it just falls silent.
    if (notes.length === 1)
      return notes[0].midi === null ? notes : withRests([], barLength);
    return withRests(
      [...notes.slice(0, index), ...slide(notes.slice(index + 1), -notes[index].length)],
      barLength,
    );
  });

/**
 * Add a copy of the selected note or rest beside it. Later notes move along,
 * using up any rests at the end of the bar. A bar with no room to spare is left
 * too long and flagged: better than losing a note without saying so.
 */
export function addBeside(bars: ChartBar[], spot: Spot, side: "before" | "after"): ChartBar[] {
  return change(bars, spot, (notes, index, barLength) => {
    const note = notes[index];
    const place = side === "before" ? index : index + 1;
    const added: ChartNote = {
      ...note,
      at: side === "before" ? note.at : endOf(note),
      lyric: undefined,
      verses: undefined,
      tieStart: false,
      tieStop: false,
    };
    const out = [...notes.slice(0, place), added, ...slide(notes.slice(place), note.length)];
    for (let over = snap(filled(out) - barLength); over > 0; over = snap(filled(out) - barLength)) {
      const last = out[out.length - 1];
      if (last.midi !== null || last === added) break;
      out.pop();
      if (last.length > over) out.push(...rests(last.at, snap(last.at + last.length - over), barLength));
    }
    return out;
  });
}

/** A bar with notes past the barline can't simply be accepted; something in it has to give. */
export const tooLong = (bar: ChartBar) => bar.parts.some((part) => filled(part) > bar.length);

/** "This bar is right": write the missing rests in and stop flagging it. */
export function acceptBar(bars: ChartBar[], bar: number): ChartBar[] {
  const here = bars[bar];
  if (!here || tooLong(here)) return bars;
  const next = [...bars];
  next[bar] = {
    ...here,
    parts: here.parts.map((part) => withRests(part, here.length)) as ChartBar["parts"],
    uneven: false,
  };
  return next;
}

// ---- Between the parts

/**
 * Trade what two parts are doing at a spot. When their rhythms don't line up,
 * the trade widens until both parts can change over cleanly, so no note is ever
 * cut in half. Trading with a rest simply hands the note across. Words stay
 * with the part that sings them wherever both parts have a note at that moment.
 */
export function swapParts(bars: ChartBar[], spot: Spot, other: number): ChartBar[] {
  const bar = bars[spot.bar];
  if (!bar || other === spot.part) return bars;
  const mine = withRests(bar.parts[spot.part], bar.length),
    theirs = withRests(bar.parts[other], bar.length);
  const picked = mine.find((note) => note.at === spot.at);
  if (!picked) return bars;
  let from = picked.at,
    to = endOf(picked);
  for (let steady = false; !steady; ) {
    steady = true;
    for (const note of [...mine, ...theirs])
      if (note.at < to && endOf(note) > from && (note.at < from || endOf(note) > to)) {
        from = Math.min(from, note.at);
        to = Math.max(to, endOf(note));
        steady = false;
      }
  }
  const inside = (note: ChartNote) => note.at >= from && note.at < to;
  // One part's old notes, wearing the words the other part was singing at the same moments.
  const handed = (coming: ChartNote[], leaving: ChartNote[]) =>
    coming.filter(inside).map((note) => {
      const before = leaving.find((each) => each.at === note.at);
      return note.midi !== null && before && before.midi !== null
        ? { ...note, lyric: before.lyric, verses: before.verses }
        : note;
    });
  const next = replacePart(bars, spot.bar, spot.part, [
    ...mine.filter((note) => !inside(note)),
    ...handed(theirs, mine),
  ]);
  return replacePart(next, spot.bar, other, [
    ...theirs.filter((note) => !inside(note)),
    ...handed(mine, theirs),
  ]);
}

// ---- Chord names

/** Type a chord name over Lumina's, or pass "" to let Lumina name it again. */
export function setChord(bars: ChartBar[], bar: number, at: number, name: string): ChartBar[] {
  const chords = bars[bar]?.chords ?? [];
  if ((chords.find((chord) => chord.at === at)?.name ?? "") === name) return bars;
  const rest = chords.filter((chord) => chord.at !== at);
  const list = name ? [...rest, { at, name }].sort((a, b) => a.at - b.at) : rest;
  return bars.map((each, index) =>
    index === bar ? { ...each, chords: list.length ? list : undefined } : each,
  );
}

// ---- Ties

/** The next note in the same part, across the barline if need be. */
function following(bars: ChartBar[], spot: Spot): { note: ChartNote; spot: Spot } | null {
  const later = inOrder(bars[spot.bar].parts[spot.part]).find((note) => note.at > spot.at);
  if (later) return { note: later, spot: { ...spot, at: later.at } };
  const first = bars[spot.bar + 1] && inOrder(bars[spot.bar + 1].parts[spot.part])[0];
  return first ? { note: first, spot: { bar: spot.bar + 1, part: spot.part, at: first.at } } : null;
}

export function canTie(bars: ChartBar[], spot: Spot) {
  const note = noteAt(bars, spot);
  const next = note && note.midi !== null ? following(bars, spot) : null;
  return !!next && next.note.midi === note!.midi;
}

export function setTie(bars: ChartBar[], spot: Spot, on: boolean): ChartBar[] {
  const next = following(bars, spot);
  if (!next || (on && !canTie(bars, spot))) return bars;
  const mark = (list: ChartBar[], at: Spot, how: Partial<ChartNote>) =>
    list.map((bar, index) =>
      index !== at.bar
        ? bar
        : {
            ...bar,
            parts: bar.parts.map((part, which) =>
              which !== at.part ? part : part.map((note) => (note.at === at.at ? { ...note, ...how } : note)),
            ) as ChartBar["parts"],
          },
    );
  return mark(mark(bars, spot, { tieStart: on }), next.spot, { tieStop: on });
}

// ---- Words

/** Set one verse's syllable. End it with a hyphen when the word carries on: "won-" "der". */
export function setWord(bars: ChartBar[], spot: Spot, verse: number, text: string): ChartBar[] {
  const words = text.replace(/\s+/g, " ").trim();
  const now = noteAt(bars, spot);
  if (!now || now.midi === null) return bars;
  if (((now.verses ?? (now.lyric ? [now.lyric] : []))[verse] ?? "") === words) return bars;
  return bars.map((bar, index) => {
    if (index !== spot.bar) return bar;
    const parts = bar.parts.map((part, which) =>
      which !== spot.part
        ? part
        : part.map((note) => {
            if (note.at !== spot.at || note.midi === null) return note;
            const verses = [...(note.verses ?? (note.lyric ? [note.lyric] : []))];
            while (verses.length <= verse) verses.push("");
            verses[verse] = words;
            while (verses.length && !verses[verses.length - 1]) verses.pop();
            return {
              ...note,
              verses: verses.length ? verses : undefined,
              lyric: verses.find(Boolean),
            };
          }),
    ) as ChartBar["parts"];
    return { ...bar, parts };
  });
}

/** The verse lines a bar uses, counted from 0; a bar with no words offers the first. */
export function verseLines(bar: ChartBar): number[] {
  const used = new Set<number>();
  for (const part of bar.parts)
    for (const note of part)
      (note.verses ?? (note.lyric ? [note.lyric] : [])).forEach((word, line) => word && used.add(line));
  return used.size ? [...used].sort((a, b) => a - b) : [0];
}

// ---- Getting around

/** The next or previous note or rest in the same part. */
export function neighbour(bars: ChartBar[], spot: Spot, by: 1 | -1, sungOnly = false): Spot | null {
  for (let bar = spot.bar; bar >= 0 && bar < bars.length; bar += by) {
    const notes = withRests(bars[bar].parts[spot.part], bars[bar].length).filter(
      (note) =>
        (!sungOnly || note.midi !== null) &&
        (bar !== spot.bar || (by > 0 ? note.at > spot.at : note.at < spot.at)),
    );
    const found = by > 0 ? notes[0] : notes[notes.length - 1];
    if (found) return { bar, part: spot.part, at: found.at };
  }
  return null;
}

/** Whatever another part is doing at this moment. */
export function acrossTo(bars: ChartBar[], spot: Spot, part: number): Spot {
  const bar = bars[spot.bar];
  const notes = withRests(bar.parts[part], bar.length);
  const here = notes.filter((note) => note.at <= spot.at).pop() ?? notes[0];
  return { bar: spot.bar, part, at: here?.at ?? 0 };
}

/** Everything sounding at a spot, low to high, so a change can be heard in its chord. */
export function chordAt(bars: ChartBar[], spot: Spot): { midi: number; part: number }[] {
  return bars[spot.bar].parts.flatMap((part, which) => {
    const note = part.find((each) => each.midi !== null && each.at <= spot.at && spot.at < endOf(each));
    return note ? [{ midi: note.midi!, part: which }] : [];
  });
}

/** Move the top two parts by an octave, for when the "sounds an octave lower" box changes. */
export const shiftTop = (bars: ChartBar[], octaves: number): ChartBar[] =>
  bars.map((bar) => ({
    ...bar,
    parts: bar.parts.map((part, which) =>
      which > 1
        ? part
        : part.map((note) =>
            note.midi === null
              ? note
              : { ...note, midi: note.midi + 12 * octaves, octave: note.octave + octaves },
          ),
    ) as ChartBar["parts"],
  }));

/** Mirror ChartStaff's written line positions, including the octave treble clef. */
export function staffPitch(place: number, part: number, chart: Chart): Pitch {
  const bottom = part < 2 ? 30 - (chart.octaveTreble ? 7 : 0) : 18;
  const index = bottom + place;
  const step = LETTERS[((index % 7) + 7) % 7];
  return { step, octave: Math.floor(index / 7), alter: keyAlter(chart.fifths, step) };
}

/** Only fill silence. Keep existing syllables and sounding notes in their original places. */
export function placeNote(bars: ChartBar[], spot: Spot, pitch: Pitch, length: number): ChartBar[] {
  const bar = bars[spot.bar];
  const part = bar?.parts[spot.part];
  const start = snap(spot.at);
  const end = snap(start + length);
  if (!part || !Number.isFinite(start + end) || start < 0 || end <= start || end > bar.length)
    throw new RangeError("That note crosses the barline. Try a shorter note or an earlier beat.");
  const midi = midiOf(pitch.step, pitch.alter, pitch.octave);
  if (!Number.isInteger(midi) || midi < LOWEST || midi > HIGHEST)
    throw new RangeError("Choose a pitch within the singing range.");
  const notes = withRests(part, bar.length);
  const kept: ChartNote[] = [];
  for (const note of notes) {
    const finish = endOf(note);
    if (finish <= start || note.at >= end) kept.push(note);
    else {
      if (note.midi !== null || note.lyric || note.verses?.some(Boolean))
        throw new RangeError("Music is already there. Choose an open beat or edit the existing note.");
      if (note.at < start) kept.push(...rests(note.at, start, bar.length));
      if (finish > end) kept.push(...rests(end, finish, bar.length));
    }
  }
  kept.push({ ...rest(start, end - start), ...pitch, midi });
  return replacePart(bars, spot.bar, spot.part, kept);
}
