import type { Chart, ChartBar } from "./musicxml.ts";
import { withRests } from "./chartEdit.ts";

export type MeasureAction = "before" | "after" | "delete";

/** Older saves predate structural edits and still follow the scan's order. */
export function identifyBars(bars: ChartBar[]): ChartBar[] {
  return bars.map((bar, index) =>
    bar.id ? bar : { ...bar, id: `scan-${index}`, sourceNumber: bar.number },
  );
}

export function validateStructure(bars: ChartBar[]): string[] {
  const errors: string[] = [];
  if (!bars.length) errors.push("Keep at least one measure.");
  const ids = new Set<string>();
  bars.forEach((bar, index) => {
    if (!bar.id || ids.has(bar.id)) errors.push("Measures need distinct identities.");
    if (bar.id) ids.add(bar.id);
    if (bar.parts.length !== 4 || !Number.isFinite(bar.length) || bar.length <= 0)
      errors.push(`Check the voices and duration in measure ${bar.number}.`);
    if (index && bar.pickup) errors.push("Keep the pickup at the beginning.");
  });
  return errors;
}

// Cut only the tie facing the splice. A chain can continue on the other side of the note.
function release(bar: ChartBar, side: "left" | "right"): ChartBar {
  const mark = side === "left" ? "tieStop" : "tieStart";
  const parts = bar.parts.map((part) => {
    const index = side === "left" ? 0 : part.length - 1;
    if (!part[index]?.[mark]) return part;
    const copy = part.slice();
    copy[index] = { ...copy[index], [mark]: false };
    return copy;
  }) as ChartBar["parts"];
  return { ...bar, parts };
}

/** One immutable edit, including any repairs on either side of the cut. */
export function editMeasures(chart: Chart, index: number, action: MeasureAction, count: number) {
  const bars = identifyBars(chart.bars);
  const deleting = action === "delete";
  const at = action === "after" ? index + 1 : index;
  if (!Number.isInteger(index) || !bars[index] || !Number.isInteger(count) || count < 1 || count > 100)
    throw new RangeError("Select a measure and enter a whole number from 1 to 100.");
  if (deleting && at + count > bars.length) throw new RangeError("Too few measures remain.");
  if (deleting && count === bars.length) throw new RangeError("Keep at least one measure.");
  if (!deleting && at === 0 && bars[0].pickup) throw new RangeError("Insert after the pickup.");

  const length = (chart.beats * 4) / chart.beatUnit;
  const blank = (): ChartBar => ({
    id: crypto.randomUUID(),
    number: "",
    length,
    parts: [withRests([], length), withRests([], length), withRests([], length), withRests([], length)],
    pickup: false,
    uneven: false,
  });
  const left = bars.slice(0, at);
  const right = bars.slice(deleting ? at + count : at);
  if (left.length) left[left.length - 1] = release(left[left.length - 1], "right");
  if (right.length) right[0] = release(right[0], "left");

  // A final barline belongs at the end. Preserve internal section breaks on deletion.
  if (!deleting && at === bars.length) left[at - 1] = { ...left[at - 1], edge: undefined };
  if (deleting && left.length && bars.slice(at, at + count).some((bar) => bar.edge))
    left[at - 1] = { ...left[at - 1], edge: true };
  const next = [...left, ...Array.from({ length: deleting ? 0 : count }, blank), ...right];
  const errors = validateStructure(next);
  if (errors.length) throw new RangeError(errors[0]);

  // Keep a zero-based pickup or a numbered excerpt. Source labels remain on sourceNumber.
  const first = bars[0].pickup && !next[0].pickup ? bars[1] : bars[0];
  const start = first && /^\d+$/.test(first.number) ? Number(first.number) : 1;
  const numbered = next.map((bar, i) => {
    const number = String(start + i);
    return bar.number === number ? bar : { ...bar, number };
  });
  return { bars: numbered, focus: Math.min(at, numbered.length - 1) };
}
