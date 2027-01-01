import { createPortal } from "react-dom";
import type { Chart } from "../lib/musicxml";
import type { Reading } from "../lib/harmony";
import { formatNote } from "../lib/noteSelection";
import ChartStaff from "./ChartStaff";

export type PrintChoices = { chords: boolean; under: boolean };

type Props = {
  chart: Chart;
  reading: Reading;
  naming: "numerals" | "clock";
  title: string;
  credit: string;
  choices: PrintChoices;
};

// While this is on the page, paper shows it and nothing else. On screen it stays out of sight.
const PAPER = `
@page { margin: 14mm 13mm; }
@media screen { .chart-print { display: none; } }
@media print {
  html, body { background: #fff !important; height: auto !important; overflow: visible !important; }
  body > :not(.chart-print) { display: none !important; }
}`;

/** The chart as a page of music: a title, a credit, and the staves, with nothing to click. */
export default function ChartPrint({ chart, reading, naming, title, credit, choices }: Props) {
  return createPortal(
    <div className="chart-print">
      <style>{PAPER}</style>
      <header>
        <h1>{title}</h1>
        <p>
          <span>{chart.voices.join(", ")}</span>
          <span>{credit}</span>
        </p>
        {choices.chords && choices.under && (
          <p className="chart-print-key">
            {naming === "clock"
              ? `Under each chord is its hour on the clock. ${formatNote(reading.tonic)} is home, at 12.`
              : `Under each chord is its place in ${formatNote(reading.tonic)} ${reading.mode}.`}
          </p>
        )}
      </header>
      <ChartStaff
        chart={chart}
        reading={reading}
        naming={naming}
        time={null}
        onSeek={() => {}}
        paper={{ width: 900, ...choices }}
      />
    </div>,
    document.body,
  );
}
