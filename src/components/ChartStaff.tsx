import { useEffect, useMemo, useRef, useState } from "react";
import type { Chart, ChartNote } from "../lib/musicxml";
import { showChord, type Reading } from "../lib/harmony";
import { keyAlter as signedBy, type Spot } from "../lib/chartEdit";

const G = 9, // distance between staff lines
  BASE_UNIT = 34, // width of one quarter note before stretching
  PAD = 24, // room after a barline for a sharp or flat
  TOP = 44,
  BOTTOM = TOP + 4 * G + 90,
  CHORDS = BOTTOM + 4 * G + 36,
  HEIGHT = CHORDS + 96;
const LETTERS = "CDEFGAB";
// Where each key-signature sign sits, counted in steps up from the bottom line of the treble staff.
const SHARP_SPOTS = [8, 5, 9, 6, 3, 7, 4],
  FLAT_SPOTS = [4, 7, 3, 6, 2, 5, 1];
const SIGNS: Record<number, string> = { [-2]: "𝄫", [-1]: "♭", 0: "♮", 1: "♯", 2: "𝄪" };
const GLYPHS = '"Noto Music", "Segoe UI Symbol", "Apple Symbols", Symbola, serif';

type Props = {
  chart: Chart;
  reading: Reading;
  naming: "numerals" | "clock";
  /** Where playback is, in quarter notes from the top, or null when stopped at the start. */
  time: number | null;
  onSeek: (time: number) => void;
  /** Editing: a click picks the nearest note, rest or word instead of setting the playback spot. */
  editing?: boolean;
  zoom?: number;
  selected?: Spot | null;
  /** `wordRow` says which row of words was clicked, when it was a word. */
  onSelect?: (spot: Spot, wordRow?: number) => void;
  /** Editing: the moment whose chord name is being worked on, and a click on a name. */
  chordSpot?: { bar: number; at: number } | null;
  onChord?: (bar: number, at: number) => void;
  /** For paper: a fixed width and only what belongs on a page. */
  paper?: { width: number; chords: boolean; under: boolean };
};

type System = { first: number; last: number; unit: number; lead: number; x: number[] };
type Words = { at: number; part: number; lines: string[] };

const LYRIC_ROW = 16;
/** Rough width of a syllable in the lyric font, so neighbours can be kept apart. */
const wordWidth = (text: string) => text.length * 6.4 + 4;

/**
 * The words under each bar, gathered from every part. The part that sings most of the
 * words wins where two parts carry a syllable at the same moment; the others fill gaps,
 * so a phrase passed to another voice still shows. A bar that uses only one verse
 * line writes it on the first row, so a scan that numbered a lone line "2" reads normally.
 */
function gatherWords(chart: Chart): Words[][] {
  const counts = [0, 1, 2, 3].map(
    (part) => chart.bars.flatMap((bar) => bar.parts[part]).filter((note) => note.lyric).length,
  );
  const order = [0, 1, 2, 3].sort((a, b) => counts[b] - counts[a]);
  return chart.bars.map((bar) => {
    const byStart = new Map<number, { part: number; lines: string[] }>();
    for (const part of order)
      for (const note of bar.parts[part]) {
        const lines = note.verses ?? (note.lyric ? [note.lyric] : []);
        if (!lines.some(Boolean) || byStart.has(note.at)) continue;
        byStart.set(note.at, { part, lines });
      }
    const used = new Set<number>();
    for (const { lines } of byStart.values()) lines.forEach((line, row) => line && used.add(row));
    const single = used.size === 1 ? [...used][0] : -1;
    return [...byStart.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([at, { part, lines }]) => ({
        at,
        part,
        lines: single >= 0 ? [lines[single]] : lines.slice(0, 3),
      }));
  });
}

/** How much wider than its beats a bar must be so its syllables don't run together. */
function crowding(words: Words[], length: number, unit: number) {
  let need = 1;
  for (let i = 0; i < words.length; i++) {
    const here = words[i],
      next = words[i + 1];
    const gap = (next ? next.at : length) - here.at;
    if (gap <= 0) continue;
    for (let row = 0; row < here.lines.length; row++) {
      const a = here.lines[row] ?? "",
        b = next?.lines[row] ?? "";
      if (!a) continue;
      const room = next ? (wordWidth(a) + wordWidth(b)) / 2 : wordWidth(a) / 2;
      need = Math.max(need, room / (gap * unit));
    }
  }
  return Math.min(3, need);
}

export default function ChartStaff({
  chart,
  reading,
  naming,
  time,
  onSeek,
  editing = false,
  zoom = 1,
  selected = null,
  onSelect,
  chordSpot = null,
  onChord,
  paper,
}: Props) {
  const holder = useRef<HTMLDivElement>(null);
  const [measured, setWidth] = useState(1000);
  const width = paper?.width ?? measured;
  // Without chord names or brackets underneath, more music fits on a page.
  const chordRow = paper && !paper.under ? 15 : 32;
  // Moves across the clock get a line of their own, when there are any.
  const lanes = reading.brackets.some((bracket) => bracket.kind === "across") ? 17 : 0;
  const height = !paper
    ? HEIGHT + lanes
    : paper.chords
      ? CHORDS + chordRow + (paper.under ? 26 : 10)
      : BOTTOM + 4 * G + 34;
  useEffect(() => {
    const element = holder.current;
    if (!element) return;
    const measure = () => {
      const style = getComputedStyle(element);
      // Keep engraving readable on narrow screens; the holder scrolls when needed.
      setWidth(Math.max(320, element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const keyWidth = Math.abs(chart.fifths) * 9 + (chart.fifths ? 6 : 0);
  // A narrow screen gets tighter spacing so at least two bars share a line.
  const UNIT = width < 560 ? 25 : BASE_UNIT;
  const words = useMemo(() => gatherWords(chart), [chart]);
  const verseRows = useMemo(
    () => Math.max(1, ...words.flat().map((entry) => entry.lines.length)),
    [words],
  );
  // Each bar's width in quarter notes, widened where syllables would collide.
  const span = useMemo(
    () => chart.bars.map((bar, index) => bar.length * crowding(words[index], bar.length, UNIT)),
    [chart, words, UNIT],
  );
  const scale = (bar: number) => (chart.bars[bar].length ? span[bar] / chart.bars[bar].length : 1);
  const systems = useMemo(() => {
    const list: System[] = [];
    let first = 0;
    while (first < chart.bars.length) {
      const lead = 52 + keyWidth + (first === 0 ? 24 : 0);
      const room = width - lead - 10;
      let last = first,
        used = PAD + span[first] * UNIT;
      while (last + 1 < chart.bars.length && used + PAD + span[last + 1] * UNIT <= room) {
        last++;
        used += PAD + span[last] * UNIT;
      }
      const count = last - first + 1;
      const music = used - PAD * count;
      const final = last === chart.bars.length - 1;
      const stretch = Math.min(final ? 1.25 : 3, (room - PAD * count) / music);
      const unit = UNIT * Math.max(0.6, stretch);
      const x: number[] = [];
      let at = lead;
      for (let bar = first; bar <= last; bar++) {
        x.push(at);
        at += PAD + span[bar] * unit;
      }
      x.push(at);
      list.push({ first, last, unit, lead, x });
      first = last + 1;
    }
    return list;
  }, [chart, width, keyWidth, UNIT, span]);

  const keyAlter = (step: string) => signedBy(chart.fifths, step);

  return (
    <div className={`chart-staff ${editing ? "editing" : ""} ${paper ? "paper" : ""}`} ref={holder}>
      {systems.map((system) => {
        const start = reading.barStarts[system.first],
          end = reading.barStarts[system.last + 1];
        const xOf = (bar: number, at: number) =>
          system.x[bar - system.first] + PAD + at * system.unit * scale(bar);
        const xAt = (when: number) => {
          if (when >= end) return system.x[system.x.length - 1];
          let bar = system.first;
          while (bar < system.last && reading.barStarts[bar + 1] <= when) bar++;
          return xOf(bar, when - reading.barStarts[bar]);
        };
        const right = system.x[system.x.length - 1];
        const staffTop = (staff: number) => (staff === 0 ? TOP : BOTTOM);
        // Steps above the bottom line of the staff the note is written on.
        const spot = (note: ChartNote, staff: number) =>
          (note.octave + (staff === 0 && chart.octaveTreble ? 1 : 0)) * 7 +
          LETTERS.indexOf(note.step) -
          (staff === 0 ? 30 : 18);
        const yOf = (place: number, staff: number) =>
          staffTop(staff) + 4 * G - (place * G) / 2;

        const marks: JSX.Element[] = [];
        // Everything a click can pick while editing, and where it was drawn.
        const targets: { spot: Spot; x: number; y: number; word?: number; row?: number }[] = [];
        const isPicked = (bar: number, part: number, at: number) =>
          editing && selected?.bar === bar && selected.part === part && selected.at === at;
        const halo = (x: number, y: number) => <circle cx={x} cy={y} r={12} className="chart-picked" />;
        for (let bar = system.first; bar <= system.last; bar++) {
          const data = chart.bars[bar];
          for (const staff of [0, 1]) {
            const upper = data.parts[staff * 2],
              lower = data.parts[staff * 2 + 1];
            // Sharps, flats and naturals last until the barline, as on paper.
            const state = new Map<string, number>();
            const shown = new Map<ChartNote, string>();
            [...upper, ...lower]
              .filter((note) => note.midi !== null)
              .sort((a, b) => a.at - b.at)
              .forEach((note) => {
                const key = `${note.step}${note.octave}`;
                const current = state.get(key) ?? keyAlter(note.step);
                if (note.alter !== current && !note.tieStop)
                  shown.set(note, SIGNS[note.alter] ?? "");
                state.set(key, note.alter);
              });
            [upper, lower].forEach((part, which) => {
              const up = which === 0;
              const other = which === 0 ? lower : upper;
              part.forEach((note, index) => {
                const key = `${bar}-${staff}-${which}-${index}`;
                if (note.midi === null) {
                  // One rest serves both parts when they rest together.
                  const shared = other.some(
                    (twin) => twin.midi === null && twin.at === note.at && twin.length === note.length,
                  );
                  // While editing, each part keeps its own rest so either can be picked.
                  const merged = shared && !editing;
                  if (merged && !up) return;
                  const y = staffTop(staff) + (merged ? 2 : up ? 1 : 3) * G;
                  const whole = note.length >= data.length || note.length >= 4;
                  const x = whole
                    ? (system.x[bar - system.first] + system.x[bar - system.first + 1]) / 2
                    : xOf(bar, note.at);
                  if (editing) {
                    targets.push({ spot: { bar, part: staff * 2 + which, at: note.at }, x, y });
                    if (isPicked(bar, staff * 2 + which, note.at))
                      marks.push(<g key={`${key}-halo`}>{halo(x, y)}</g>);
                  }
                  marks.push(
                    whole || note.length >= 2 ? (
                      <rect
                        key={key}
                        x={x - 6}
                        y={whole ? y - (merged ? G : 0) : y - 4}
                        width={12}
                        height={4}
                        className="chart-ink"
                      />
                    ) : (
                      <text key={key} x={x} y={y + 6} className="chart-glyph" fontSize={24} textAnchor="middle">
                        {note.length >= 1 ? "𝄽" : "𝄾"}
                      </text>
                    ),
                  );
                  return;
                }
                const place = spot(note, staff);
                const twin = other.find((n) => n.midi !== null && n.at === note.at);
                const crowded = !!twin && Math.abs(spot(twin, staff) - place) === 1 && !up;
                const x = xOf(bar, note.at) + (crowded ? 11 : 0);
                const y = yOf(place, staff);
                const hollow = note.length >= 2;
                const stem = note.length < 4;
                const flags = note.length < 1 ? (note.length <= 0.25 ? 2 : 1) : 0;
                const dotted = [6, 3, 1.5, 0.75].includes(note.length);
                const stemX = up ? x + 5 : x - 5;
                const tip = up ? y - 29 : y + 29;
                const ledgers: number[] = [];
                for (let line = -2; line >= place; line -= 2) ledgers.push(line);
                for (let line = 10; line <= place; line += 2) ledgers.push(line);
                if (editing) targets.push({ spot: { bar, part: staff * 2 + which, at: note.at }, x, y });
                marks.push(
                  <g key={key}>
                    {isPicked(bar, staff * 2 + which, note.at) && halo(x, y)}
                    {ledgers.map((line) => (
                      <line
                        key={line}
                        x1={x - 9}
                        x2={x + 9}
                        y1={yOf(line, staff)}
                        y2={yOf(line, staff)}
                        className="chart-line"
                      />
                    ))}
                    {shown.has(note) && (
                      <text x={x - 15} y={y + 5} className="chart-glyph" fontSize={16} textAnchor="middle">
                        {shown.get(note)}
                      </text>
                    )}
                    <ellipse
                      cx={x}
                      cy={y}
                      rx={5.6}
                      ry={4}
                      transform={`rotate(-20 ${x} ${y})`}
                      className={hollow ? "chart-hollow" : "chart-ink"}
                    />
                    {stem && <line x1={stemX} x2={stemX} y1={y} y2={tip} className="chart-stem" />}
                    {Array.from({ length: flags }, (_, flag) => {
                      const from = tip + (up ? 1 : -1) * flag * 7;
                      return (
                        <path
                          key={flag}
                          d={`M${stemX} ${from} q 9 ${up ? 7 : -7} 6 ${up ? 17 : -17}`}
                          className="chart-flag"
                        />
                      );
                    })}
                    {dotted && (
                      <circle cx={x + 10} cy={place % 2 === 0 ? y - G / 2 : y} r={1.7} className="chart-ink" />
                    )}
                    {note.tieStart && (
                      <path
                        d={`M${x + 4} ${y + (up ? 7 : -7)} q ${(note.length * system.unit * scale(bar)) / 2 - 4} ${up ? 8 : -8} ${note.length * system.unit * scale(bar) - 8} 0`}
                        className="chart-flag"
                      />
                    )}
                  </g>,
                );
              });
            });
          }
        }

        // The words, between the staves: one row per verse.
        for (let bar = system.first; bar <= system.last; bar++)
          words[bar].forEach((entry) =>
            entry.lines.forEach((line, row) => {
              if (!line) return;
              const y = TOP + 4 * G + (verseRows > 1 ? 44 : 52) + row * LYRIC_ROW;
              if (editing)
                targets.push({
                  spot: { bar, part: entry.part, at: entry.at },
                  x: xOf(bar, entry.at),
                  y: y - 4,
                  word: wordWidth(line) / 2 + 3,
                  row,
                });
              marks.push(
                  <text
                    key={`w-${bar}-${entry.at}-${row}`}
                    x={xOf(bar, entry.at)}
                    y={y}
                    className={`chart-lyric ${isPicked(bar, entry.part, entry.at) ? "picked" : ""}`}
                    textAnchor="middle"
                  >
                    {line}
                  </text>,
              );
            }),
          );

        // Chord names, on two rows so close neighbours don't sit on each other.
        const edge = [0, 0];
        const labels = (paper && !paper.chords ? [] : reading.harmonies)
          .filter((harmony) => harmony.name && harmony.bar >= system.first && harmony.bar <= system.last)
          .map((harmony) => {
            const x = xOf(harmony.bar, harmony.at);
            const name = showChord(harmony.name);
            const under =
              naming === "clock" ? (harmony.root < 0 ? "" : `${harmony.clock} o'clock`) : harmony.numeral;
            const wide = Math.max(name.length * 8.5, under.length * 6.6) + 10;
            const row = x >= edge[0] ? 0 : 1;
            edge[row] = x + wide;
            const start = reading.barStarts[harmony.bar] + harmony.at;
            const wanted = chordSpot ? reading.barStarts[chordSpot.bar] + chordSpot.at : -1;
            const picked = editing && wanted >= start - 1e-6 && wanted < start + harmony.length - 1e-6;
            return (
              <g key={harmony.start} transform={`translate(${x - 5} ${CHORDS + row * chordRow})`}>
                <text className={`chart-chord ${picked ? "picked" : ""} ${harmony.heard !== undefined ? "typed" : ""}`}>
                  {name}
                </text>
                {(!paper || paper.under) && (
                  <text className="chart-numeral" y={14}>
                    {under}
                  </text>
                )}
                {editing && (
                  <rect
                    x={-4}
                    y={-14}
                    width={wide - 4}
                    height={32}
                    className="chart-chord-hit"
                    onClick={() => onChord?.(harmony.bar, harmony.at)}
                  >
                    <title>Change this chord name</title>
                  </rect>
                )}
              </g>
            );
          });

        const spans = (paper ? [] : reading.brackets)
          .filter((bracket) => bracket.start < end && bracket.end > start)
          .map((bracket) => {
            const from = xAt(Math.max(bracket.start, start)) - 6,
              to = xAt(Math.min(bracket.end, end)) - 10;
            const y = CHORDS + 66 + { lean: 0, circle: 16, across: 33 }[bracket.kind];
            const opens = bracket.start >= start,
              closes = bracket.end <= end;
            return (
              <g key={`${bracket.kind}${bracket.start}`} className={`chart-bracket ${bracket.kind}`}>
                <path
                  d={`M${from} ${y - (opens ? 6 : 0)} V${y} H${to} V${y - (closes ? 6 : 0)}`}
                />
                {/* A label that would run off the page is tucked back against the edge. */}
                {from + 6 + bracket.label.length * 5.6 > width - 8 ? (
                  <text x={Math.min(to, width - 8)} y={y + 12} textAnchor="end">
                    {opens ? bracket.label : "…continues"}
                  </text>
                ) : (
                  <text x={from + 6} y={y + 12}>
                    {opens ? bracket.label : "…continues"}
                  </text>
                )}
              </g>
            );
          });

        const pick = (event: React.MouseEvent<SVGRectElement>) => {
          const box = event.currentTarget.ownerSVGElement!.getBoundingClientRect();
          const x = (event.clientX - box.left) * width / box.width,
            y = (event.clientY - box.top) * height / box.height;
          const word = targets.find(
            (target) => target.word && Math.abs(target.x - x) <= target.word && Math.abs(target.y - y) <= 9,
          );
          if (word) return onSelect?.(word.spot, word.row);
          const notes = targets.filter((target) => !target.word);
          // Sideways counts double: people aim for a beat first, then a height.
          const far = (target: (typeof notes)[number]) => Math.hypot((target.x - x) * 2, target.y - y);
          const nearest = notes.sort((a, b) => far(a) - far(b))[0];
          if (nearest) onSelect?.(nearest.spot);
        };

        const cursor = time !== null && time >= start && time < end ? xAt(time) : null;
        return (
          <svg
            key={system.first}
            width={width * zoom}
            height={height * zoom}
            viewBox={`0 0 ${width} ${height}`}
            role="img"
            aria-label={`Bars ${chart.bars[system.first].number} to ${chart.bars[system.last].number}`}
          >
            {[0, 1].map((staff) =>
              [0, 1, 2, 3, 4].map((line) => (
                <line
                  key={`${staff}${line}`}
                  x1={10}
                  x2={right}
                  y1={staffTop(staff) + line * G}
                  y2={staffTop(staff) + line * G}
                  className="chart-line"
                />
              )),
            )}
            <line x1={10} x2={10} y1={TOP} y2={BOTTOM + 4 * G} className="chart-stem" />
            <text x={14} y={TOP + 4 * G - 2} fontSize={48} className="chart-glyph">
              𝄞
            </text>
            {chart.octaveTreble && (
              <text x={25} y={TOP + 4 * G + 21} fontSize={11} className="chart-eight">
                8
              </text>
            )}
            <text x={16} y={BOTTOM + 27} fontSize={38} className="chart-glyph">
              𝄢
            </text>
            {[0, 1].map((staff) =>
              Array.from({ length: Math.abs(chart.fifths) }, (_, index) => {
                const place =
                  (chart.fifths > 0 ? SHARP_SPOTS : FLAT_SPOTS)[index] - (staff === 1 ? 2 : 0);
                return (
                  <text
                    key={`${staff}${index}`}
                    x={52 + index * 9}
                    y={yOf(place, staff) + 5}
                    fontSize={16}
                    textAnchor="middle"
                    className="chart-glyph"
                  >
                    {chart.fifths > 0 ? "♯" : "♭"}
                  </text>
                );
              }),
            )}
            {system.first === 0 &&
              [0, 1].map((staff) => (
                <g key={staff} className="chart-time">
                  <text x={52 + keyWidth + 8} y={staffTop(staff) + 2 * G - 1} textAnchor="middle">
                    {chart.beats}
                  </text>
                  <text x={52 + keyWidth + 8} y={staffTop(staff) + 4 * G - 1} textAnchor="middle">
                    {chart.beatUnit}
                  </text>
                </g>
              ))}
            {system.x.slice(1).map((x, index) => (
              <line key={x} x1={x} x2={x} y1={TOP} y2={BOTTOM + 4 * G} className="chart-line">
                <title>{index}</title>
              </line>
            ))}
            {/* A double bar closes a section, and a heavy one closes the song. */}
            {system.x.slice(1).map((x, index) => {
              const bar = system.first + index;
              const last = bar === chart.bars.length - 1;
              if (!last && !chart.bars[bar].edge) return null;
              return (
                <g key={`edge${x}`} className="chart-edge">
                  <line x1={x - 4.5} x2={x - 4.5} y1={TOP} y2={BOTTOM + 4 * G} className="chart-line" />
                  {last && <rect x={x - 1.5} y={TOP} width={3.5} height={BOTTOM + 4 * G - TOP} className="chart-ink" />}
                </g>
              );
            })}
            {Array.from({ length: system.last - system.first + 1 }, (_, index) => {
              const bar = system.first + index;
              const left = system.x[index],
                wide = system.x[index + 1] - left;
              const flagged = chart.bars[bar].uneven && !paper;
              return (
                <g key={bar}>
                  {!paper && <rect
                    x={left}
                    y={TOP - (editing ? 34 : 14)}
                    width={wide}
                    height={BOTTOM + 4 * G - TOP + (editing ? 68 : 28)}
                    className={`chart-bar ${editing && selected?.bar === bar ? "picked" : ""}`}
                    onClick={editing ? pick : () => onSeek(reading.barStarts[bar])}
                  >
                    {!editing && <title>{`Play from bar ${chart.bars[bar].number}`}</title>}
                  </rect>}
                  {(index === 0 || editing || flagged) && (
                    <text x={left + 4} y={TOP - 32} className={`chart-number ${flagged ? "uneven" : ""}`}>
                      {chart.bars[bar].number}
                      {flagged ? " ?" : ""}
                      {flagged && (
                        <title>The notes in this bar don't add up in the scan, so it may play unevenly.</title>
                      )}
                    </text>
                  )}
                </g>
              );
            })}
            <g className="chart-marks">
              {marks}
              {labels}
              {spans}
            </g>
            {cursor !== null && !editing && (
              <line x1={cursor} x2={cursor} y1={TOP - 10} y2={BOTTOM + 4 * G + 10} className="chart-cursor" />
            )}
          </svg>
        );
      })}
    </div>
  );
}
