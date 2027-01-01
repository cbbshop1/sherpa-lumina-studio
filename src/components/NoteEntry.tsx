import { useState, type PointerEvent } from "react";
import type { Chart, ChartBar } from "../lib/musicxml";
import { placeNote, staffPitch, type Pitch, type Spot } from "../lib/chartEdit";

type Target = { at: number; line: number };
const letters = "CDEFGAB";
const pitchName = (p: Pitch) => p.step + (["𝄫", "♭", "", "♯", "𝄪"][p.alter + 2] ?? "") + p.octave;
const y = (line: number) => 148 - line * 12;

/** One enlarged staff. Dragging adjusts the preview. Only release writes the note. */
export default function NoteEntry({ chart, selected, onChange, onSelect }: {
  chart: Chart;
  selected: Spot;
  onChange: (bars: ChartBar[], spot: Spot) => void;
  onSelect: (spot: Spot) => void;
}) {
  const [duration, setDuration] = useState(1);
  const [dot, setDot] = useState(false);
  const [sign, setSign] = useState("key");
  const [preview, setPreview] = useState<Target | null>(null);
  const [result, setResult] = useState<{ bars: ChartBar[]; text: string } | null>(null);
  const message = result?.bars === chart.bars ? result.text : "";
  const { bar, part } = selected;
  const measure = chart.bars[bar];
  const beat = 4 / chart.beatUnit;
  const grid = Math.min(beat, dot ? duration / 2 : duration);
  const length = duration * (dot ? 1.5 : 1);
  const slots = Math.ceil(measure.length / grid);
  const bottom = staffPitch(0, part, chart);
  const x = (at: number) => 100 * Math.min(slots - 0.35, at / grid + 0.5) / slots + "%";
  const pitchAt = (line: number) => {
    const pitch = staffPitch(line, part, chart);
    return sign === "key" ? pitch : { ...pitch, alter: Number(sign) };
  };
  const target = (e: PointerEvent<SVGSVGElement>): Target | null => {
    const box = e.currentTarget.getBoundingClientRect();
    const horizontal = (e.clientX - box.left) / box.width;
    const vertical = (e.clientY - box.top) / box.height;
    if (horizontal < 0 || horizontal >= 1 || vertical < 0 || vertical > 1) return null;
    return { at: Math.floor(horizontal * slots) * grid, line: Math.round((148 - vertical * 200) / 12) };
  };
  const put = ({ at, line }: Target) => {
    const spot = { bar, part, at };
    const pitch = pitchAt(line);
    try {
      const bars = placeNote(chart.bars, spot, pitch, length);
      onChange(bars, spot);
      onSelect(spot);
      setResult({ bars, text: `Added ${pitchName(pitch)} on beat ${1 + at / beat}.` });
    } catch (error) {
      setResult({ bars: chart.bars, text: error instanceof Error ? error.message : "Unable to place this note." });
    }
  };
  const head = (at: number, line: number, name: string, ghost = false) => (
    <g key={ghost ? "preview" : at} fill={ghost ? "#dc5638" : "#071426"}>
      {[-4, -2, 10, 12].filter(n => n < 0 ? line <= n : line >= n).map(n =>
        <rect key={n} x={x(at)} y={y(n) - 1} width={30} height={2} transform="translate(-15 0)" />)}
      <ellipse cx={x(at)} cy={y(line)} rx={10} ry={7} />
      <text x={x(at)} y={y(line) - 11} fontSize="12" fontWeight="bold" textAnchor="middle"
        stroke="#fff7e6" strokeWidth={3} paintOrder="stroke">{name}</text>
    </g>
  );
  return (
    <section className="note-entry" aria-label="Place notes">
      <div className="chart-measure-tools">
        <label>Voice <select value={part} onChange={e => {
          onSelect({ bar, part: Number(e.target.value), at: 0 });
          setResult(null);
        }}>{chart.voices.map((voice, n) => <option value={n} key={n}>{voice}</option>)}</select></label>
        <label>Length <select value={duration} onChange={e => { setDuration(Number(e.target.value)); setResult(null); }}>
          <option value="4">Whole</option><option value="2">Half</option><option value="1">Quarter</option>
          <option value="0.5">Eighth</option><option value="0.25">16th</option>
        </select></label>
        <button aria-pressed={dot} onClick={() => setDot(!dot)}>Dot</button>
        <select aria-label="Accidental" value={sign} onChange={e => setSign(e.target.value)}>
          <option value="key">In key</option><option value="-1">♭ Flat</option>
          <option value="0">♮ Natural</option><option value="1">♯ Sharp</option>
        </select>
      </div>
      <small role="status">{preview ? `${pitchName(pitchAt(preview.line))} · Beat ${1 + preview.at / beat}` :
        message || "Tap a line or space under a beat. Slide to adjust, release to place."}</small>
      <svg aria-label={`Measure ${measure.number}, ${chart.voices[part]}, ${part < 2 ? "treble" : "bass"} staff`}
        tabIndex={0}
        onKeyDown={e => {
          const current = preview ?? { at: Math.floor(selected.at / grid) * grid, line: 4 };
          if (e.key === "Enter" || e.key === " ") {
            put(current);
            setPreview(null);
          } else if (e.key === "Escape") setPreview(null);
          else if (e.key === "ArrowRight" || e.key === "ArrowLeft")
            setPreview({ ...current, at: Math.max(0, Math.min((slots - 1) * grid, current.at + (e.key === "ArrowRight" ? grid : -grid))) });
          else if (e.key === "ArrowUp" || e.key === "ArrowDown")
            setPreview({ ...current, line: Math.max(-4, Math.min(12, current.line + (e.key === "ArrowUp" ? 1 : -1))) });
          else return;
          e.preventDefault();
        }}
        onBlur={() => setPreview(null)}
        onPointerDown={e => {
          if (!e.isPrimary || e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          setPreview(target(e));
        }}
        onPointerMove={e => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) setPreview(target(e));
        }}
        onPointerCancel={() => setPreview(null)}
        onPointerUp={e => {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
          const where = target(e);
          setPreview(null);
          if (where) put(where);
        }}>
        {Array.from({ length: slots }, (_, i) => {
          const at = i * grid;
          const main = Number.isInteger(at / beat);
          const occupied = measure.parts[part].some(n => n.midi !== null && n.at < at + grid && n.at + n.length > at);
          return <g key={i}>
            <rect x={100 * i / slots + "%"} width={100 / slots + "%"} height="100%"
              fill={occupied ? "#dad8d1" : i % 2 ? "#fff7e6" : "#f4e9d0"} />
            <text x={x(at)} y="15" textAnchor="middle" fontSize="12" fill="#071426">
              {main ? 1 + at / beat : at / beat % 1 === 0.5 ? "&" : "·"}
            </text>
          </g>;
        })}
        {[0, 2, 4, 6, 8].map(n => <line key={n} x2="100%" y1={y(n)} y2={y(n)} stroke="#56606c" />)}
        {measure.parts[part].map(n => {
          if (n.midi === null) return null;
          const line = (n.octave - bottom.octave) * 7 + letters.indexOf(n.step) - letters.indexOf(bottom.step);
          return head(n.at, line, pitchName(n));
        })}
        {preview && head(preview.at, preview.line, pitchName(pitchAt(preview.line)), true)}
      </svg>
      <small>{part < 2 ? chart.octaveTreble ? "Octave treble" : "Treble" : "Bass"} · Bottom line {pitchName(bottom)} · Gray shows existing music.</small>
    </section>
  );
}
