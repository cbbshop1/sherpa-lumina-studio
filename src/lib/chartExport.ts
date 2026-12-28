// Write a chart back out as MusicXML, so a corrected chart can be kept, shared,
// and opened in a notation program for printing.
import { parseChord, type Harmony, type Kind } from "./harmony.ts";
import { TYPED_CHORD, type Chart, type ChartNote } from "./musicxml.ts";

const DIVISIONS = 96; // Fine enough for triplets and thirty-seconds alike.
const TYPES: [number, string][] = [
  [4, "whole"],
  [2, "half"],
  [1, "quarter"],
  [0.5, "eighth"],
  [0.25, "16th"],
  [0.125, "32nd"],
];

const escape = (text: string) =>
  text
    // Control characters aren't allowed in XML at all.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
const same = (a: number, b: number) => Math.abs(a - b) < 1e-3;

type Written = { length: number; type?: string; dots: number; triplet: boolean };

/** How a length is drawn: one note, or several tied together when no single one will do. */
export function writtenAs(length: number): Written[] {
  const single = (value: number): Written | null => {
    for (const [size, type] of TYPES) {
      if (same(value, size)) return { length: value, type, dots: 0, triplet: false };
      if (same(value, size * 1.5)) return { length: value, type, dots: 1, triplet: false };
      if (same(value, (size * 2) / 3)) return { length: value, type, dots: 0, triplet: true };
    }
    return null;
  };
  const one = single(length);
  if (one) return [one];
  const out: Written[] = [];
  let left = length;
  for (const size of [6, 4, 3, 2, 1.5, 1, 0.75, 0.5, 0.375, 0.25, 0.125])
    while (left >= size - 1e-3) {
      out.push(single(size)!);
      left -= size;
    }
  // A length no note value reaches keeps its exact duration and no drawn type.
  return left > 1e-3 ? [{ length, dots: 0, triplet: false }] : out;
}

function writeNote(
  note: ChartNote,
  voice: number,
  stem: "up" | "down",
  barLength: number,
  /** Per verse: did the syllable before this one end in a hyphen? */
  open: boolean[],
): string {
  if (note.midi === null && note.at === 0 && same(note.length, barLength))
    return `<note><rest measure="yes"/><duration>${Math.round(note.length * DIVISIONS)}</duration><voice>${voice}</voice></note>`;
  const pieces = writtenAs(note.length);
  return pieces
    .map((piece, index) => {
      const first = index === 0,
        last = index === pieces.length - 1;
      const sung = note.midi !== null;
      const stop = sung && (first ? note.tieStop : true),
        start = sung && (last ? note.tieStart : true);
      const lyrics =
        sung && first
          ? (note.verses ?? (note.lyric ? [note.lyric] : []))
              .map((word, verse) => {
                if (!word) return "";
                const goesOn = word.length > 1 && word.endsWith("-");
                const syllabic = open[verse]
                  ? goesOn
                    ? "middle"
                    : "end"
                  : goesOn
                    ? "begin"
                    : "single";
                open[verse] = goesOn;
                return `<lyric number="${verse + 1}"><syllabic>${syllabic}</syllabic><text>${escape(goesOn ? word.slice(0, -1) : word)}</text></lyric>`;
              })
              .join("")
          : "";
      return [
        "<note>",
        sung
          ? `<pitch><step>${note.step}</step>${note.alter ? `<alter>${note.alter}</alter>` : ""}<octave>${note.octave}</octave></pitch>`
          : "<rest/>",
        `<duration>${Math.round(piece.length * DIVISIONS)}</duration>`,
        stop ? '<tie type="stop"/>' : "",
        start ? '<tie type="start"/>' : "",
        `<voice>${voice}</voice>`,
        piece.type ? `<type>${piece.type}</type>` : "",
        "<dot/>".repeat(piece.dots),
        piece.triplet
          ? "<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>"
          : "",
        sung ? `<stem>${stem}</stem>` : "",
        stop || start
          ? `<notations>${stop ? '<tied type="stop"/>' : ""}${start ? '<tied type="start"/>' : ""}</notations>`
          : "",
        lyrics,
        "</note>",
      ].join("");
    })
    .join("");
}

const KIND_NAMES: Record<Kind, string> = {
  "": "major",
  m: "minor",
  dim: "diminished",
  aug: "augmented",
  "7": "dominant",
  maj7: "major-seventh",
  m7: "minor-seventh",
  m7b5: "half-diminished",
  dim7: "diminished-seventh",
  "6": "major-sixth",
  m6: "minor-sixth",
  "9": "dominant-ninth",
  add9: "major",
  "7b5": "dominant",
  aug7: "augmented-seventh",
};

function writeHarmony(harmony: Harmony): string {
  const chord = parseChord(harmony.name);
  const typed = harmony.heard !== undefined;
  const note = (tag: string, name: string) => {
    const alter = (name.match(/#/g)?.length ?? 0) - (name.slice(1).match(/b/g)?.length ?? 0);
    return `<${tag}><${tag}-step>${name[0]}</${tag}-step>${alter ? `<${tag}-alter>${alter}</${tag}-alter>` : ""}</${tag}>`;
  };
  // The ending goes out exactly as typed, so "7b9" comes back as "7b9".
  const text = !typed && ["add9", "7b5"].includes(harmony.kind) ? ` text="${harmony.kind}"` : typed ? ` text="${escape(chord ? chord.suffix : harmony.name)}"` : "";
  return `<harmony${typed ? ` id="${TYPED_CHORD}${harmony.bar}-${Math.round(harmony.at * DIVISIONS)}"` : ""}>${note(
    "root",
    chord?.root ?? "C",
  )}<kind${text}>${chord ? KIND_NAMES[chord.kind] : "none"}</kind>${chord?.bass ? note("bass", chord.bass) : ""}${
    harmony.at ? `<offset>${Math.round(harmony.at * DIVISIONS)}</offset>` : ""
  }</harmony>`;
}

/** The chart as a two-staff MusicXML score, two voices to a staff, the barbershop way. */
export function writeChart(chart: Chart, title: string, harmonies: Harmony[] = [], credit = chart.composer): string {
  const staff = (which: 0 | 1) => {
    const open: boolean[][] = [[], []];
    return chart.bars
      .map((bar, index) => {
        const head =
          index === 0
            ? `<attributes><divisions>${DIVISIONS}</divisions><key><fifths>${chart.fifths}</fifths></key><time><beats>${chart.beats}</beats><beat-type>${chart.beatUnit}</beat-type></time>${
                which === 0
                  ? `<clef><sign>G</sign><line>2</line>${chart.octaveTreble ? "<clef-octave-change>-1</clef-octave-change>" : ""}</clef>`
                  : "<clef><sign>F</sign><line>4</line></clef>"
              }</attributes>`
            : "";
        const names =
          which === 0
            ? harmonies
                .filter((harmony) => harmony.bar === index && harmony.name)
                .map(writeHarmony)
                .join("")
            : "";
        const voices = [0, 1]
          .map((voice) => {
            let at = 0,
              body = "";
            for (const note of bar.parts[which * 2 + voice]) {
              const gap = Math.round((note.at - at) * DIVISIONS);
              if (gap > 0) body += `<forward><duration>${gap}</duration></forward>`;
              else if (gap < 0) body += `<backup><duration>${-gap}</duration></backup>`;
              body += writeNote(note, voice + 1, voice ? "down" : "up", bar.length, open[voice]);
              at = note.at + note.length;
            }
            const spent = Math.round(at * DIVISIONS);
            return body + (voice === 0 && spent ? `<backup><duration>${spent}</duration></backup>` : "");
          })
          .join("");
        const end =
          index === chart.bars.length - 1
            ? '<barline location="right"><bar-style>light-heavy</bar-style></barline>'
            : bar.edge
              ? '<barline location="right"><bar-style>light-light</bar-style></barline>'
              : "";
        return `<measure number="${escape(bar.number)}"${bar.pickup ? ' implicit="yes"' : ""}>${head}${names}${voices}${end}</measure>`;
      })
      .join("\n");
  };
  const names = [`${chart.voices[0]} / ${chart.voices[1]}`, `${chart.voices[2]} / ${chart.voices[3]}`];
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">
<score-partwise version="4.0">
<work><work-title>${escape(title)}</work-title></work>
<identification>${credit ? `<creator type="composer">${escape(credit)}</creator>` : ""}<encoding><software>Lumina</software></encoding></identification>
<part-list>${names.map((name, index) => `<score-part id="P${index + 1}"><part-name>${escape(name)}</part-name></score-part>`).join("")}</part-list>
<part id="P1">
${staff(0)}
</part>
<part id="P2">
${staff(1)}
</part>
</score-partwise>
`;
}

/** A safe file name from the chart's title. */
export const fileNameFor = (title: string) =>
  `${title.replace(/[\\/:*?"<>|]+/g, "").replace(/\s+/g, " ").trim().slice(0, 80) || "Untitled chart"}.musicxml`;
