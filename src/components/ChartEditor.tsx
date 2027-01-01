import NoteEntry from "./NoteEntry";
import type { MeasureAction } from "../lib/chartStructure";
import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Redo2, Undo2, Volume2 } from "lucide-react";
import type { Chart, ChartBar } from "../lib/musicxml";
import {
  acceptBar,
  acrossTo,
  addBeside,
  canTie,
  makeRest,
  nearestPitch,
  neighbour,
  noteAt,
  pitchFor,
  roomFor,
  setChord,
  setLength,
  setPitch,
  setTie,
  setWord,
  stepPitch,
  swapParts,
  takeOut,
  tooLong,
  verseLines,
  type Pitch,
  type Spot,
} from "../lib/chartEdit";
import { writtenAs } from "../lib/chartExport";
import { showChord, tidyChord, type Reading } from "../lib/harmony";
import { formatNote } from "../lib/noteSelection";

const LENGTHS: [number, string][] = [
  [4, "Whole"],
  [2, "Half"],
  [1, "Quarter"],
  [0.5, "Eighth"],
  [0.25, "16th"],
];
const SIGNS: [number, string, string][] = [
  [-1, "♭", "Flat"],
  [0, "♮", "Natural"],
  [1, "♯", "Sharp"],
];
const TYPE_NAMES: Record<string, string> = {
  whole: "whole",
  half: "half",
  quarter: "quarter",
  eighth: "eighth",
  "16th": "16th",
  "32nd": "32nd",
};

type Props = {
  chart: Chart;
  reading: Reading;
  /** The moment whose chord name the chord box changes. */
  chordSpot: { bar: number; at: number } | null;
  /** Changes each time a chord name is clicked, so its box takes the keyboard. */
  chordTurn: number;
  selected: Spot | null;
  /** Which word box should take the keyboard. `turn` changes each time it should do so again. */
  typing: { row: number; turn: number } | null;
  onSelect: (spot: Spot, wordRow?: number) => void;
  /** Take the new bars, keep the old ones for undo, and sound the chord at `hear`. */
  onChange: (bars: ChartBar[], hear?: Spot) => void;
  onMeasures: (action: MeasureAction, count: number) => void;
  onHear: (spot: Spot) => void;
  onUndo?: () => void;
  onRedo?: () => void;
  onDone: () => void;
};

/** A small box for a word or a chord name. It is kept when you leave the box or press Enter. */
function WordBox({
  label,
  value,
  focus,
  onKeep,
  onNext,
}: {
  label: string;
  value: string;
  focus: number;
  onKeep: (text: string) => void;
  onNext?: (text: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  const box = useRef<HTMLInputElement>(null);
  const finished = useRef(false);
  useEffect(() => setDraft(value), [value]);
  useEffect(() => {
    if (focus) box.current?.select();
  }, [focus]);
  return (
    <label className="chart-word">
      {label}
      <input
        ref={box}
        value={draft}
        maxLength={40}
        spellCheck
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => {
          if (!finished.current && draft !== value) onKeep(draft);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            if (!onNext) return box.current?.blur();
            finished.current = true;
            onNext(draft);
          } else if (event.key === "Escape") setDraft(value);
        }}
      />
    </label>
  );
}

/** The tools for the selected note, rest or word. Stays in view at the bottom while the chart scrolls. */
export default function ChartEditor({
  chart,
  reading,
  chordSpot,
  chordTurn,
  selected,
  typing,
  onSelect,
  onChange,
  onMeasures,
  onHear,
  onUndo,
  onRedo,
  onDone,
}: Props) {
  const [entry, setEntry] = useState(false);
  const [measures, setMeasures] = useState(false);
  const [quantity, setQuantity] = useState("1");
  const [confirming, setConfirming] = useState(false);
  const [feedback, setFeedback] = useState("");
  const count = Number(quantity);
  const valid = Number.isInteger(count) && count > 0 && count <= 100;
  const bars = chart.bars;
  const note = selected ? noteAt(bars, selected) : undefined;
  const bar = selected ? bars[selected.bar] : undefined;
  const remaining = selected ? bars.length - selected.bar : 0;
  const deleteIssue = !valid ? "Enter a whole number from 1 to 100." :
    count > remaining ? `Only ${remaining} ${remaining === 1 ? "measure remains" : "measures remain"} from here.` :
    count === bars.length ? "Keep at least one measure." : "";
  const range = selected && bar && !deleteIssue
    ? count === 1 ? `measure ${bar.number}` : `measures ${bar.number}–${bars[selected.bar + count - 1].number}`
    : "";
  // A confirmation belongs only to the exact selection and score that opened it.
  useEffect(() => {
    setConfirming(false);
  }, [selected, bars, quantity, measures]);
  const applyMeasures = (action: MeasureAction) => {
    if (!bar || !valid || (action === "delete" && (!confirming || deleteIssue))) return;
    try {
      onMeasures(action, count);
      setFeedback(action === "delete" ? `Deleted ${range}. Undo to restore.` :
        `Inserted ${count} ${count === 1 ? "measure" : "measures"} ${action} measure ${bar.number}. Undo to remove.`);
      setQuantity("1");
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : "Could not change the measures.");
    }
    setConfirming(false);
  };
  const sung = !!note && note.midi !== null;
  const shape = note ? writtenAs(note.length) : [];
  const single = shape.length === 1 ? shape[0] : null;
  const dotted = !!single?.dots;
  const base = single && !single.triplet ? (dotted ? single.length / 1.5 : single.length) : 0;
  const room = selected && note ? (roomFor(bars, selected) || note.length) : 0;

  const act = {
    length: (length: number) => selected && onChange(setLength(bars, selected, length), selected),
    pitch: (pitch: Pitch) => selected && onChange(setPitch(bars, selected, pitch), selected),
    step: (by: number) => sung && act.pitch(stepPitch(note!, by, chart.fifths)),
    sing: () => selected && act.pitch(pitchFor(bars, selected, chart.fifths)),
    silence: () => selected && onChange(makeRest(bars, selected)),
    takeOut: () => {
      if (!selected) return;
      const next = takeOut(bars, selected);
      onChange(next);
      if (!noteAt(next, selected)) onSelect(neighbour(next, selected, -1) ?? { ...selected, at: 0 });
    },
    add: (side: "before" | "after") => {
      if (!selected || !note) return;
      onChange(addBeside(bars, selected, side), selected);
      if (side === "after") onSelect({ ...selected, at: Math.round((note.at + note.length) * 96) / 96 });
    },
    move: (by: 1 | -1) => {
      const next = selected && neighbour(bars, selected, by);
      if (next) onSelect(next);
    },
    across: (part: number) => selected && onSelect(acrossTo(bars, selected, part)),
    swap: (part: number) => {
      if (!selected) return;
      const next = swapParts(bars, selected, part);
      onChange(next, selected);
      onSelect(acrossTo(next, selected, part));
    },
    review: () => {
      const waiting = bars.map((each, index) => (each.uneven ? index : -1)).filter((index) => index >= 0);
      const next = waiting.find((index) => index > (selected?.bar ?? -1)) ?? waiting[0];
      if (next === undefined) return;
      const off = bars[next].parts.findIndex(
        (part) => !part.length || Math.max(...part.map((each) => each.at + each.length)) !== bars[next].length,
      );
      onSelect(acrossTo(bars, { bar: next, part: 0, at: 0 }, Math.max(0, off)));
    },
  };

  // The keyboard does the common things, unless something is being typed.
  const latest = useRef({ act, note, selected, sung, base, dotted, room, entry, measures, onUndo, onRedo });
  latest.current = { act, note, selected, sung, base, dotted, room, entry, measures, onUndo, onRedo };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest?.("input, textarea, select, [contenteditable], [role='dialog']")) return;
      const now = latest.current;
      const key = event.key.toLowerCase();
      if ((event.ctrlKey || event.metaKey) && !event.altKey) {
        const redo = key === "y" || (key === "z" && event.shiftKey);
        if (!redo && key !== "z") return;
        event.preventDefault();
        (redo ? now.onRedo : now.onUndo)?.();
        return;
      }
      if (now.entry || now.measures || event.altKey || event.ctrlKey || event.metaKey || !now.selected || !now.note) return;
      const { act: run } = now;
      if (key === "arrowleft") run.move(-1);
      else if (key === "arrowright") run.move(1);
      else if (key === "arrowup") run.step(event.shiftKey ? 7 : 1);
      else if (key === "arrowdown") run.step(event.shiftKey ? -7 : -1);
      else if (key === "delete" || key === "backspace") {
        if (now.sung) run.silence();
        else run.takeOut();
      } else if (key === ".") {
        const next = now.dotted ? now.base : now.base * 1.5;
        if (next && next <= now.room) run.length(next);
      } else if (/^[a-g]$/.test(key)) {
        const near = now.sung
          ? { step: now.note.step, alter: now.note.alter, octave: now.note.octave }
          : pitchFor(chart.bars, now.selected, chart.fifths);
        run.pitch(nearestPitch(key.toUpperCase(), near, chart.fifths));
      } else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [chart]);

  const named = sung
    ? `${formatNote(note!.step + (note!.alter > 0 ? "#".repeat(note!.alter) : "b".repeat(-note!.alter)))}, `
    : "";
  const kind = !note
    ? ""
    : `${
        single?.type
          ? `${dotted ? "dotted " : ""}${single.triplet ? "triplet " : ""}${TYPE_NAMES[single.type]}`
          : `${note.length}-beat`
      } ${sung ? "note" : "rest"}`;
  const lines = bar ? verseLines(bar) : [];
  const moment = chordSpot && bars[chordSpot.bar] ? reading.barStarts[chordSpot.bar] + chordSpot.at : -1;
  const chord = reading.harmonies.find(
    (harmony) => harmony.start <= moment + 1e-6 && moment < harmony.start + harmony.length - 1e-6,
  );
  const typedOver = chord?.heard !== undefined;
  // A name already typed is changed where it starts; otherwise a new one starts at this moment.
  const nameChord = (text: string) => {
    if (!chord || !chordSpot) return;
    const name = tidyChord(text);
    const place = typedOver ? { bar: chord.bar, at: chord.at } : chordSpot;
    const own = typedOver ? chord.heard : chord.name;
    onChange(setChord(bars, place.bar, place.at, name === own ? "" : name));
  };

  return (
    <section className="chart-editor" aria-label="Edit the chart">
      <div className="chart-editor-row">
        <strong role="status">
          {selected && note && bar
            ? `Bar ${bar.number} · ${chart.voices[selected.part]} · ${named}${kind}`
            : "Click a note, a rest or a word to change it."}
        </strong>
        <span className="chart-editor-end">
          <button disabled={!bar} aria-pressed={entry} onClick={() => {
            setMeasures(false);
            setEntry(!entry);
          }}>{entry ? "Edit notes" : "Place notes"}</button>
          <button disabled={!bar} aria-pressed={measures} onClick={() => {
            setFeedback("");
            setEntry(false);
            setMeasures(!measures);
            setQuantity("1");
          }}>{measures ? "Edit notes" : "Measures"}</button>
          {chart.repairs.unevenBars > 0 && (
            <button onClick={act.review}>Next bar with a ?</button>
          )}
          <button onClick={() => { setFeedback(""); onUndo?.(); }} disabled={!onUndo} aria-label="Undo" title="Undo">
            <Undo2 size={15} />
          </button>
          <button onClick={() => { setFeedback(""); onRedo?.(); }} disabled={!onRedo} aria-label="Redo" title="Redo">
            <Redo2 size={15} />
          </button>
          <button className="chart-editor-done" onClick={onDone}>
            Done
          </button>
        </span>
      </div>
      {selected && bar && measures && (
        confirming && range ? (
          <div role="group" aria-label="Confirm deletion">
            <p role="alert">Delete {range} from all four parts? You can undo this.</p>
            <div className="chart-measure-tools">
              <button onClick={() => setConfirming(false)}>Cancel</button>
              <button onClick={() => applyMeasures("delete")}>Delete {range}</button>
            </div>
          </div>
        ) : (
          <>
            <div className="chart-measure-tools" role="group" aria-label="Edit measures">
              <label className="chart-editor-label">
                # of measures <input aria-label="Number of measures" type="number" inputMode="numeric"
                  min={1} max={100} step={1} value={quantity}
                  onChange={(event) => { setFeedback(""); setQuantity(event.target.value); }} />
              </label>
              <button disabled={!valid || bar.pickup} onClick={() => applyMeasures("before")}>Insert before</button>
              <button disabled={!valid} onClick={() => applyMeasures("after")}>Insert after</button>
              <button disabled={!!deleteIssue} onClick={() => {
                setFeedback("");
                setConfirming(true);
              }}>Delete from here</button>
            </div>
            <small role="status">{deleteIssue || feedback ||
              `Delete from here removes ${range} from all four parts. Edits renumber measures and cut ties across the edit.`}</small>
          </>
        )
      )}
      {selected && bar && entry && (
        <NoteEntry key={bar.id ?? selected.bar} chart={chart} selected={selected}
          onSelect={onSelect} onChange={onChange} />
      )}
      {selected && note && bar && !measures && !entry && (
        <>
          <div className="chart-editor-row">
            <div role="group" aria-label="Move around">
              <button onClick={() => act.move(-1)} aria-label="Previous note" title="Previous note">
                <ChevronLeft size={15} />
              </button>
              <button onClick={() => act.move(1)} aria-label="Next note" title="Next note">
                <ChevronRight size={15} />
              </button>
              {chart.voices.map((voice, part) => (
                <button key={voice} aria-pressed={selected.part === part} onClick={() => act.across(part)}>
                  {voice}
                </button>
              ))}
            </div>
            <div role="group" aria-label="Length">
              {LENGTHS.map(([length, name]) => (
                <button
                  key={name}
                  aria-pressed={base === length}
                  disabled={length > room}
                  onClick={() => act.length(length)}
                >
                  {name}
                </button>
              ))}
              <button
                aria-pressed={dotted}
                disabled={!base || (!dotted && base * 1.5 > room)}
                onClick={() => act.length(dotted ? base : base * 1.5)}
              >
                Dot
              </button>
            </div>
          </div>
          <div className="chart-editor-row">
            {sung ? (
              <>
                <div role="group" aria-label="Pitch">
                  <button onClick={() => act.step(1)} aria-label="Up a step" title="Up a step">
                    <ChevronUp size={15} />
                  </button>
                  <button onClick={() => act.step(-1)} aria-label="Down a step" title="Down a step">
                    <ChevronDown size={15} />
                  </button>
                  {SIGNS.map(([alter, sign, name]) => (
                    <button
                      key={name}
                      aria-label={name}
                      title={name}
                      aria-pressed={note.alter === alter}
                      onClick={() => act.pitch({ step: note.step, alter, octave: note.octave })}
                    >
                      {sign}
                    </button>
                  ))}
                  <button onClick={() => act.step(7)}>Octave up</button>
                  <button onClick={() => act.step(-7)}>Octave down</button>
                </div>
                <div role="group" aria-label="This note">
                  <button
                    aria-pressed={note.tieStart}
                    disabled={!note.tieStart && !canTie(bars, selected)}
                    title="Hold this note into the next one of the same pitch"
                    onClick={() => onChange(setTie(bars, selected, !note.tieStart), selected)}
                  >
                    Tie to next
                  </button>
                  <button onClick={act.silence}>Turn into a rest</button>
                </div>
              </>
            ) : (
              <button onClick={act.sing}>Turn into a note</button>
            )}
            <div role="group" aria-label="Swap this note with another part">
              <span className="chart-editor-label">Swap with</span>
              {chart.voices.map(
                (voice, part) =>
                  part !== selected.part && (
                    <button
                      key={voice}
                      title={`Trade this note with whatever the ${voice.toLowerCase()} has here`}
                      onClick={() => act.swap(part)}
                    >
                      {voice}
                    </button>
                  ),
              )}
            </div>
            <div role="group" aria-label="Add or take out">
              <button onClick={() => act.add("before")}>Add before</button>
              <button onClick={() => act.add("after")}>Add after</button>
              <button onClick={act.takeOut} title="What follows in this bar moves up to fill the gap">
                Take out
              </button>
            </div>
            <button onClick={() => onHear(selected)} aria-label="Hear this chord" title="Hear this chord">
              <Volume2 size={15} />
            </button>
          </div>
            <div className="chart-editor-row">
              {sung &&
                lines.map((line, index) => (
                  <WordBox
                    key={`${selected.bar}-${selected.part}-${selected.at}-${line}`}
                    label={lines.length > 1 ? `Word, line ${index + 1}` : "Word"}
                    value={note.verses?.[line] ?? (line === 0 ? (note.lyric ?? "") : "")}
                    focus={typing && Math.min(typing.row, lines.length - 1) === index ? typing.turn : 0}
                    onKeep={(text) => onChange(setWord(bars, selected, line, text))}
                    onNext={(text) => {
                      const next = setWord(bars, selected, line, text);
                      onChange(next);
                      const on = neighbour(next, selected, 1, true);
                      if (on) onSelect(on, index);
                    }}
                  />
                ))}
              {sung && (
                <small>Enter moves to the next note. End with a hyphen if the word carries on.</small>
              )}
              {chord && chordSpot && (
                <>
                  <WordBox
                    key={`chord-${chordSpot.bar}-${chordSpot.at}`}
                    label="Chord"
                    value={showChord(chord.name)}
                    focus={chordTurn}
                    onKeep={nameChord}
                  />
                  {typedOver && (
                    <button onClick={() => onChange(setChord(bars, chord.bar, chord.at, ""))}>
                      {chord.heard ? `Back to ${showChord(chord.heard)}, as Lumina hears it` : "Let Lumina name it"}
                    </button>
                  )}
                </>
              )}
              {bar.uneven &&
                (tooLong(bar) ? (
                  <small>This bar runs past the barline. Shorten a note or take one out.</small>
                ) : (
                  <button onClick={() => onChange(acceptBar(bars, selected.bar))}>
                    This bar is right, drop the ?
                  </button>
                ))}
            </div>
        </>
      )}
    </section>
  );
}
