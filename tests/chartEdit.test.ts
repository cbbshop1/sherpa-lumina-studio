import { test } from "node:test";
import assert from "node:assert/strict";
import { readChart, type Chart, type ChartBar, type ChartNote } from "../src/lib/musicxml.ts";
import { fileNameFor, writeChart, writtenAs } from "../src/lib/chartExport.ts";
import { chartNotes } from "../src/lib/chartPlayer.ts";
import { parseChord, readHarmony, showChord, tidyChord } from "../src/lib/harmony.ts";
import {
  acceptBar,
  acrossTo,
  addBeside,
  canTie,
  chordAt,
  makeRest,
  midiOf,
  nearestPitch,
  neighbour,
  noteAt,
  pitchFor,
  setChord,
  setLength,
  setPitch,
  setTie,
  setWord,
  shiftTop,
  showGaps,
  stepPitch,
  swapParts,
  takeOut,
  tooLong,
  verseLines,
  withBars,
  withRests,
} from "../src/lib/chartEdit.ts";

// "C4 1" is a quarter-note C; "- 2" is a half rest; "Bb3 1.5 won-" carries a word.
function line(...notes: string[]): ChartNote[] {
  let at = 0;
  return notes.map((text) => {
    const [pitch, beats, word] = text.split(" ");
    const [, step, sign, octave] = /^([A-G]?)([b#]?)(\d?)/.exec(pitch)!;
    const alter = sign === "b" ? -1 : sign === "#" ? 1 : 0;
    const note: ChartNote = {
      at,
      length: Number(beats),
      midi: step ? midiOf(step, alter, Number(octave)) : null,
      step,
      alter,
      octave: Number(octave) || 0,
      tieStart: false,
      tieStop: false,
      lyric: word,
      verses: word ? [word] : undefined,
    };
    at += Number(beats);
    return note;
  });
}
const bar = (number: string, length: number, ...parts: ChartNote[][]): ChartBar => ({
  number,
  length,
  parts: [0, 1, 2, 3].map((part) => parts[part] ?? line(`C3 ${length}`)) as ChartBar["parts"],
  pickup: false,
  uneven: false,
});
const say = (part: ChartNote[]) =>
  part
    .map(
      (n) =>
        `${n.midi === null ? "-" : n.step + (n.alter < 0 ? "b" : n.alter > 0 ? "#" : "") + n.octave}@${n.at}/${n.length}${n.lyric ? ` ${n.lyric}` : ""}`,
    )
    .join(", ");
const chartOf = (bars: ChartBar[], more: Partial<Chart> = {}): Chart => ({
  title: "Test",
  composer: "",
  fifths: 0,
  beats: 3,
  beatUnit: 4,
  bars,
  octaveTreble: true,
  loweredTop: false,
  voices: ["Tenor", "Lead", "Bari", "Bass"],
  repairs: { rejoinedBars: 0, movedNotes: 0, lengthenedNotes: 0, filledRests: 0, trimmedNotes: 0, unevenBars: 0 },
  ...more,
});
const top = (at: number, inBar = 0) => ({ bar: inBar, part: 0, at });

test("a shorter note leaves a rest, a longer one takes time from what follows", () => {
  const bars = [bar("1", 3, line("E4 1 one", "F4 1 two", "G4 1 three"))];
  const short = setLength(bars, top(0), 0.5);
  assert.equal(say(short[0].parts[0]), "E4@0/0.5 one, -@0.5/0.5, F4@1/1 two, G4@2/1 three");
  const long = setLength(bars, top(0), 1.5);
  assert.equal(say(long[0].parts[0]), "E4@0/1.5 one, F4@1.5/0.5 two, G4@2/1 three");
  assert.equal(say(setLength(bars, top(0), 2)[0].parts[0]), "E4@0/2 one, G4@2/1 three");
  assert.equal(say(setLength(bars, top(1), 4)[0].parts[0]), "E4@0/1 one, F4@1/2 two", "stops at the barline");
  assert.equal(say(bars[0].parts[0]), "E4@0/1 one, F4@1/1 two, G4@2/1 three", "the old bars are untouched");
  for (const each of [short, long]) assert.equal(each[0].uneven, false);
});

test("in a bar that runs too long, shortening a note pulls the rest back in", () => {
  const bars = [{ ...bar("52", 3, line("D4 2", "E4 1", "D4 1")), uneven: true }];
  assert.equal(tooLong(bars[0]), true);
  const mended = setLength(bars, top(0), 1);
  assert.equal(say(mended[0].parts[0]), "D4@0/1, E4@1/1, D4@2/1");
  assert.equal(mended[0].uneven, false);
  assert.equal(acceptBar(bars, 0), bars, "a bar that overflows can't just be accepted");
  // Only as much as was over is pulled in; the rest of the time stays as a rest.
  assert.equal(say(setLength(bars, top(0), 0.5)[0].parts[0]), "D4@0/0.5, -@0.5/0.5, E4@1/1, D4@2/1");
});

test("a part the scan lost shows as a rest, and can be sung again", () => {
  const bars = [
    bar("65", 3, line("Ab4 3")),
    { ...bar("66", 3), parts: [[], line("B3 3"), line("D4 3"), line("F3 3")] as ChartBar["parts"], uneven: true },
  ];
  assert.equal(say(showGaps(bars)[1].parts[0]), "-@0/3");
  assert.equal(showGaps(bars)[1].uneven, true, "seeing the gap doesn't clear the ?");
  const pitch = pitchFor(bars, top(0, 1), -4);
  assert.deepEqual(pitch, { step: "A", alter: -1, octave: 4 });
  const sung = setPitch(bars, top(0, 1), pitch);
  assert.equal(say(sung[1].parts[0]), "Ab4@0/3");
  assert.equal(sung[1].uneven, false);
  assert.equal(bars[1].parts[0].length, 0);
});

test("the ? goes away only when all four parts add up, or the singer says the bar is right", () => {
  const short = { ...bar("37", 3, line("D4 1", "D4 1"), line("B3 1", "A3 1")), uneven: true };
  const one = setLength([short], top(1), 2);
  assert.equal(say(one[0].parts[0]), "D4@0/1, D4@1/2");
  assert.equal(one[0].uneven, true, "the lead is still short");
  const accepted = acceptBar([short], 0);
  assert.equal(accepted[0].uneven, false);
  assert.equal(say(accepted[0].parts[1]), "B3@0/1, A3@1/1, -@2/1");
});

test("steps follow the key, letters land nearby, and pitch stays in range", () => {
  const start = { step: "G", alter: 0, octave: 4 };
  assert.deepEqual(stepPitch(start, 1, -4), { step: "A", alter: -1, octave: 4 });
  assert.deepEqual(stepPitch({ step: "B", alter: 0, octave: 3 }, 1, 0), { step: "C", alter: 0, octave: 4 });
  assert.deepEqual(stepPitch({ step: "C", alter: 0, octave: 4 }, -1, 2), { step: "B", alter: 0, octave: 3 });
  assert.deepEqual(stepPitch(start, 7, 0), { step: "G", alter: 0, octave: 5 });
  assert.deepEqual(nearestPitch("A", start, 0), { step: "A", alter: 0, octave: 4 });
  assert.deepEqual(nearestPitch("B", { step: "C", alter: 0, octave: 4 }, 0), { step: "B", alter: 0, octave: 3 });
  const bars = [bar("1", 3, line("E4 3"))];
  assert.equal(setPitch(bars, top(0), { step: "C", alter: 0, octave: 9 }), bars);
  assert.equal(setPitch(bars, top(0), { step: "F", alter: 1, octave: 4 })[0].parts[0][0].midi, 66);
});

test("a rest keeps its place, taking a note out moves the bar up", () => {
  const bars = [bar("1", 3, line("E4 1 one", "F4 1 two", "G4 1 three"))];
  assert.equal(say(makeRest(bars, top(1))[0].parts[0]), "E4@0/1 one, -@1/1, G4@2/1 three");
  assert.equal(say(takeOut(bars, top(1))[0].parts[0]), "E4@0/1 one, G4@1/1 three, -@2/1");
  assert.equal(say(takeOut([bar("1", 3, line("E4 3"))], top(0))[0].parts[0]), "-@0/3");
});

test("adding a note uses up rests at the end, and never drops a note to make room", () => {
  const roomy = [bar("1", 3, line("E4 1 one", "F4 1 two", "- 1"))];
  assert.equal(say(addBeside(roomy, top(1), "before")[0].parts[0]), "E4@0/1 one, F4@1/1, F4@2/1 two");
  assert.equal(say(addBeside(roomy, top(0), "after")[0].parts[0]), "E4@0/1 one, E4@1/1, F4@2/1 two");
  const full = [bar("1", 3, line("E4 1", "F4 1", "G4 1"))];
  const over = addBeside(full, top(0), "after");
  assert.equal(over[0].parts[0].length, 4);
  assert.equal(over[0].uneven, true);
});

test("ties let go when the notes stop matching, and leave other marks alone", () => {
  let bars = [bar("1", 3, line("E4 2", "F4 1")), bar("2", 3, line("F4 3"))];
  assert.equal(canTie(bars, top(0)), false);
  assert.equal(canTie(bars, top(2)), true);
  bars = setTie(bars, top(2), true);
  assert.equal(bars[0].parts[0][1].tieStart && bars[1].parts[0][0].tieStop, true);
  assert.equal(chartNotes(chartOf(bars)).filter((note) => note.part === 0).length, 2);
  // Respelling the far side lets go of both ends.
  const moved = setPitch(bars, top(0, 1), { step: "G", alter: 0, octave: 4 });
  assert.equal(moved[0].parts[0][1].tieStart, false);
  assert.equal(moved[1].parts[0][0].tieStop, false);
  // A word change is not a reason to touch ties, nor is a change to an unrelated note.
  assert.equal(setWord(bars, top(2), 0, "love")[0].parts[0][1].tieStart, true);
  assert.equal(setPitch(bars, top(0), { step: "D", alter: 0, octave: 4 })[0].parts[0][1].tieStart, true);
});

test("words are retyped by verse, and an unchanged word is no change at all", () => {
  const bars = [bar("33", 3, line("D4 2 l", "C4 1 a"))];
  bars[0].parts[0][0] = { ...bars[0].parts[0][0], verses: ["l", "Wlth"] };
  assert.deepEqual(verseLines(bars[0]), [0, 1]);
  const typed = setWord(bars, top(0), 1, "  With ");
  assert.deepEqual(typed[0].parts[0][0].verses, ["l", "With"]);
  const cleared = setWord(typed, top(0), 0, "");
  assert.deepEqual(cleared[0].parts[0][0].verses, ["", "With"]);
  assert.equal(cleared[0].parts[0][0].lyric, "With");
  assert.equal(setWord(cleared, top(0), 1, "").at(0)!.parts[0][0].verses, undefined);
  assert.equal(setWord(bars, top(2), 0, "a"), bars);
  assert.equal(setWord([bar("1", 3, line("- 3"))], top(0), 0, "no")[0].parts[0][0].lyric, undefined);
});

test("moving around crosses barlines and parts", () => {
  const bars = [bar("1", 3, line("E4 2", "- 1"), line("C4 1", "D4 1", "E4 1")), bar("2", 3, line("F4 3"))];
  assert.deepEqual(neighbour(bars, top(0), 1), top(2));
  assert.deepEqual(neighbour(bars, top(0), 1, true), top(0, 1));
  assert.deepEqual(neighbour(bars, top(0, 1), -1), top(2));
  assert.equal(neighbour(bars, top(0), -1), null);
  assert.deepEqual(acrossTo(bars, { bar: 0, part: 1, at: 1 }, 0), top(0));
  assert.deepEqual(chordAt(bars, top(2)).map((note) => note.midi), [64, 48, 48]);
  assert.equal(noteAt(bars, top(1.5)), undefined);
});

test("rests are written in ordinary sizes", () => {
  assert.equal(say(withRests(line("E4 0.5"), 3)), "E4@0/0.5, -@0.5/0.5, -@1/2");
  assert.equal(say(withRests([], 4)), "-@0/4");
  assert.deepEqual(writtenAs(2.5).map((piece) => piece.length), [2, 0.5]);
  assert.deepEqual(writtenAs(1 / 3)[0], { length: 1 / 3, type: "eighth", dots: 0, triplet: true });
  assert.deepEqual(writtenAs(3)[0], { length: 3, type: "half", dots: 1, triplet: false });
});

test("a downloaded chart reads back the same", () => {
  const upper = () => line("Ab4 1.5 won-", "Bb4 0.5 der", "G4 1 <&>");
  const lead = () => line("C4 1", "- 1", "Eb4 1");
  const bars = [
    bar("1", 3, upper(), lead(), line("Ab3 3"), line("Ab2 2", "Eb2 1")),
    { ...bar("2", 2, line("G4 2"), line("Eb4 2"), line("Bb3 2"), line("Eb3 2")), partial: true, edge: true },
    { ...bar("3", 1, line("G4 1"), line("Eb4 1"), line("Bb3 1"), line("Eb3 1")), partial: true },
    bar("4", 3, line("Ab4 3"), line("Eb4 2.5", "C4 0.5"), line("C4 3"), []),
  ];
  bars[0].parts[0][0].verses = ["won-", "sec-"];
  bars[0].parts[0][1].verses = ["der", "ond"];
  bars[3] = { ...bars[3], uneven: true };
  const tied = setTie(bars, top(0, 1), true);
  const xml = writeChart(chartOf(tied, { fifths: -4 }), 'Tag & "Coda" <1>');
  const back = readChart(xml);
  assert.equal(back.title, 'Tag & "Coda" <1>');
  assert.deepEqual([back.fifths, back.beats, back.beatUnit, back.octaveTreble], [-4, 3, 4, true]);
  assert.deepEqual(back.bars.map((each) => [each.number, each.length, !!each.edge, each.uneven]), [
    ["1", 3, false, false],
    ["2", 2, true, false],
    ["3", 1, false, false],
    ["4", 3, true, true],
  ]);
  assert.deepEqual(back.bars[0].parts.map(say), tied[0].parts.map(say));
  assert.deepEqual(back.bars[0].parts[0][1].verses, ["der", "ond"]);
  assert.equal(back.bars[1].parts[0][0].tieStart && back.bars[2].parts[0][0].tieStop, true);
  // 2.5 beats has no single note value, so it goes out as two tied notes that sound as one.
  const sounded = (chart: Chart) => chartNotes(chart).map((note) => [note.part, note.midi, note.start, note.length]);
  assert.deepEqual(sounded(back), sounded(chartOf(tied)));
  assert.match(xml, /<syllabic>begin<\/syllabic><text>won<\/text>/);
  assert.match(xml, /<syllabic>end<\/syllabic><text>der<\/text>/);
});

test("the octave box moves corrected notes too, and titles make safe file names", () => {
  const bars = [bar("1", 3, line("E5 3"), line("C5 2", "- 1"))];
  const lower = shiftTop(bars, -1);
  assert.equal(say(lower[0].parts[0]) + " " + say(lower[0].parts[1]), "E4@0/3 C4@0/2, -@2/1");
  assert.equal(lower[0].parts[0][0].midi, 64);
  assert.equal(lower[0].parts[3][0].midi, bars[0].parts[3][0].midi);
  assert.equal(withBars(chartOf([]), [{ ...bars[0], uneven: true }]).repairs.unevenBars, 1);
  assert.equal(fileNameFor('Who/What: "Me"?'), "WhoWhat Me.musicxml");
  assert.equal(fileNameFor(" ?? "), "Untitled chart.musicxml");
});

// ---- Rearranging and chord names

test("two parts trade notes, and the words stay with the singers", () => {
  const bars = [bar("1", 3, line("E4 1 won-", "F4 1 der", "G4 1"), line("C4 1 won-", "D4 1 der"), line("G3 3"))];
  bars[0].parts[1].push(...line("- 1").map((note) => ({ ...note, at: 2 })));
  const one = swapParts(bars, top(1), 1);
  assert.equal(say(one[0].parts[0]), "E4@0/1 won-, D4@1/1 der, G4@2/1");
  assert.equal(say(one[0].parts[1]), "C4@0/1 won-, F4@1/1 der, -@2/1");
  // Trading with a rest hands the note across.
  const given = swapParts(bars, top(2), 1);
  assert.equal(say(given[0].parts[0]), "E4@0/1 won-, F4@1/1 der, -@2/1");
  assert.equal(say(given[0].parts[1]), "C4@0/1 won-, D4@1/1 der, G4@2/1");
  // Trading back undoes it.
  assert.deepEqual(swapParts(one, top(1), 1)[0].parts.map(say), bars[0].parts.map(say));
  assert.equal(swapParts(bars, top(0), 0), bars);
});

test("a trade widens rather than cutting a held note in half", () => {
  const bars = [bar("1", 3, line("E4 1 one", "F4 1 two", "G4 1 three"), line("C4 3 one"))];
  const next = swapParts(bars, top(1), 1);
  assert.equal(say(next[0].parts[0]), "C4@0/3 one");
  assert.equal(say(next[0].parts[1]), "E4@0/1 one, F4@1/1 two, G4@2/1 three");
  assert.equal(next[0].uneven, false);
  const offset = [bar("1", 3, line("E4 1", "F4 2"), line("C4 2", "D4 1"))];
  assert.equal(say(swapParts(offset, top(0), 1)[0].parts[0]), "C4@0/2, D4@2/1");
});

test("trading a tied note lets the tie go", () => {
  let bars = [bar("1", 3, line("E4 3"), line("C4 3")), bar("2", 3, line("E4 3"), line("C4 3"))];
  bars = setTie(bars, top(0), true);
  const next = swapParts(bars, top(0), 1);
  assert.equal(next[0].parts.flat().some((note) => note.tieStart), false);
  assert.equal(next[1].parts.flat().some((note) => note.tieStop), false);
});

test("chord names are tidied, understood, and shown with real signs", () => {
  assert.equal(tidyChord(" bb7 "), "Bb7");
  assert.equal(tidyChord("e♭m7♭5"), "Ebm7b5");
  assert.equal(tidyChord("am7/g"), "Am7/G");
  assert.equal(tidyChord("bbm7"), "Bbm7");
  assert.equal(tidyChord("echo"), "echo");
  assert.deepEqual(parseChord("Ab7b9"), { root: "Ab", kind: "7", suffix: "7b9", bass: undefined });
  assert.deepEqual(parseChord("F#m7b5/E"), { root: "F#", kind: "m7b5", suffix: "m7b5", bass: "E" });
  assert.equal(parseChord("C-7")!.kind, "m7");
  assert.equal(parseChord("Gsus4")!.kind, "");
  for (const text of ["Bridge", "N.C.", "echo", "Add"]) assert.equal(parseChord(text), null, text);
  assert.equal(showChord("Bb7/Ab"), "B♭7/A♭");
  assert.equal(showChord("Eb7b9"), "E♭7♭9");
  assert.equal(tidyChord(showChord("Eb7b9/Bb")), "Eb7b9/Bb");
  assert.equal(showChord("Bridge"), "Bridge");
});

test("a typed name takes over from its moment, and Lumina's own comes back when it's cleared", () => {
  const parts = () => [line("G4 3"), line("E4 3"), line("C4 3"), line("C3 3")];
  const bars = [bar("1", 3, ...parts()), bar("2", 3, ...parts())];
  const read = (list: ChartBar[]) => readHarmony(chartOf(list)).harmonies;
  assert.equal(read(bars).length, 1);
  const typed = setChord(bars, 0, 1, "D7");
  const [first, second] = read(typed);
  assert.deepEqual([first.name, first.start, first.length, first.heard], ["C", 0, 1, undefined]);
  assert.deepEqual([second.name, second.start, second.length, second.heard], ["D7", 1, 5, "C"]);
  assert.deepEqual([second.numeral, second.clock], ["V7/V", 2]);
  const both = read(setChord(typed, 1, 0, "Bridge"));
  assert.deepEqual(both.map((each) => [each.name, each.length, each.heard]), [
    ["C", 1, undefined],
    ["D7", 2, "C"],
    ["Bridge", 3, "C"],
  ]);
  assert.equal(setChord(typed, 0, 1, "D7"), typed);
  assert.deepEqual(read(setChord(typed, 0, 1, "")).map((each) => each.name), ["C"]);
});

test("typed names and the credit line survive a download, and only typed ones come back", () => {
  let bars = [
    bar("1", 3, line("G4 3"), line("E4 3"), line("C4 3"), line("C3 3")),
    bar("2", 3, line("G4 3"), line("F4 3"), line("B3 3"), line("G3 3")),
  ];
  for (const [at, name] of [[0, "C6"], [1, "F#m7b5/E"], [2, "N.C."]] as const) bars = setChord(bars, 0, at, name);
  const chart = chartOf(bars);
  const reading = readHarmony(chart);
  const xml = writeChart(chart, "Tag", reading.harmonies, "Arr. Somebody & Co.");
  assert.match(xml, /<kind>dominant<\/kind>/);
  const back = readChart(xml);
  assert.equal(back.composer, "Arr. Somebody & Co.");
  assert.deepEqual(back.bars[0].chords, bars[0].chords);
  assert.equal(back.bars[1].chords, undefined);
  assert.deepEqual(readHarmony(back).harmonies.map((each) => each.name), reading.harmonies.map((each) => each.name));
  // Somebody else's chord symbols are not taken for typed ones.
  assert.equal(readChart(xml.replace(/ id="typed-chord-[^"]*"/g, "")).bars[0].chords, undefined);
});
