import SaveChart from "@/components/SaveChart";
import ScoreReference from "@/components/ScoreReference";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { FileMusic, Pencil, Play, Printer, RotateCcw, Square, Trash2, Upload } from "lucide-react";
import AppNavigation from "@/components/AppNavigation";
import BarbershopView from "@/components/BarbershopView";
import ChartEditor from "@/components/ChartEditor";
import ChartPrint, { type PrintChoices } from "@/components/ChartPrint";
import ChartStaff from "@/components/ChartStaff";
import { useStopOnNavigation } from "@/components/StudioChrome";
import { useStudioSession } from "@/context/StudioSession";
import { acrossTo, chordAt, shiftTop, showGaps, withBars, type Spot } from "@/lib/chartEdit";
import { editMeasures, identifyBars, type MeasureAction } from "@/lib/chartStructure";
import { writeChart } from "@/lib/chartExport";
import { ChartPlayer, chartNotes } from "@/lib/chartPlayer";
import { readHarmony } from "@/lib/harmony";
import { readChart, readScoreFile, type ChartBar } from "@/lib/musicxml";
import { formatNote } from "@/lib/noteSelection";

const STORE = "lumina-chart";
type Saved = {
  xml: string;
  title: string;
  lowerTop?: boolean;
  /** Who wrote and arranged it, as it should read on paper. Until it's typed, the scan's guess. */
  credit?: string;
  /** The bars as corrected by hand. The scan itself is always kept beside them. */
  edited?: ChartBar[];
};
/** One step back or forward for undo. */
type Step = Pick<Saved, "edited" | "lowerTop">;
type Snapshot = Step & { selected: Spot | null; time: number | null };

const LOSE_EDITS =
  "Your corrections to this chart will be lost. Download it first if you want to keep them. Go on anyway?";

function load(): Saved | null {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) ?? "null");
    if (!saved || typeof saved.xml !== "string") return null;
    const sound =
      Array.isArray(saved.edited) &&
      saved.edited.length > 0 &&
      saved.edited.every((bar: ChartBar) => Array.isArray(bar?.parts) && bar.parts.length === 4);
    return sound ? { ...saved, edited: identifyBars(saved.edited) } : { ...saved, edited: undefined };
  } catch {
    return null;
  }
}

/** Bring in a score, see its four parts, hear them, and watch what the chords are doing. */
export default function ChartRoom() {
  const { stop: stopPreview } = useStudioSession();
  useStopOnNavigation();
  const [saved, setSaved] = useState<Saved | null>(load);
  const [error, setError] = useState("");
  const [naming, setNaming] = useState<"numerals" | "clock">("numerals");
  const [scoreZoom, setScoreZoom] = useState(1);
  const [bpm, setBpm] = useState(96);
  const [measureNumber, setMeasureNumber] = useState("1");
  const [heard, setHeard] = useState([true, true, true, true]);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState<number | null>(null);
  const [dropping, setDropping] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const player = useRef<ChartPlayer | null>(null);

  const [resume, setResume] = useState<Spot | null>(null);
  const [editing, setEditing] = useState(false);
  const [selected, setSelected] = useState<Spot | null>(null);
  const [typing, setTyping] = useState<{ row: number; turn: number } | null>(null);
  const turns = useRef(0);
  const [past, setPast] = useState<Snapshot[]>([]);
  const [future, setFuture] = useState<Snapshot[]>([]);
  const [unkept, setUnkept] = useState(false);
  /** A chord name that was clicked. Without one, the chord box follows the selected note. */
  const [chordPick, setChordPick] = useState<{ bar: number; at: number; turn: number } | null>(null);
  const [printing, setPrinting] = useState(false);
  const [onPaper, setOnPaper] = useState(false);
  const [choices, setChoices] = useState<PrintChoices>({ chords: true, under: false });

  const xml = saved?.xml,
    lowerTop = saved?.lowerTop,
    edited = saved?.edited;
  const scan = useMemo(() => {
    if (!xml) return null;
    try {
      return readChart(xml, lowerTop);
    } catch {
      return null;
    }
  }, [xml, lowerTop]);
  const read = useMemo(() => {
    if (!scan) return null;
    const chart = edited ? withBars(scan, edited) : scan;
    return { chart, reading: readHarmony(chart), notes: chartNotes(chart) };
  }, [scan, edited]);
  const drawn = useMemo(
    () => (read && editing ? withBars(read.chart, showGaps(read.chart.bars)) : read?.chart),
    [read, editing],
  );

  useEffect(() => {
    try {
      if (saved) localStorage.setItem(STORE, JSON.stringify(saved));
      else localStorage.removeItem(STORE);
      setUnkept(false);
    } catch {
      // Too large to keep, or storage is off: the chart lasts for this visit.
      setUnkept(true);
    }
  }, [saved]);

  // The printed page is only built when it's wanted, and dropped when the chart moves on.
  useEffect(() => setOnPaper(false), [saved]);
  useEffect(() => {
    const ready = () => flushSync(() => setOnPaper(true));
    window.addEventListener("beforeprint", ready);
    return () => window.removeEventListener("beforeprint", ready);
  }, []);

  const halt = useCallback(() => {
    player.current?.stop();
    setPlaying(false);
  }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && halt();
    const onHide = () => document.hidden && halt();
    window.addEventListener("keydown", onKey);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("visibilitychange", onHide);
      player.current?.dispose();
      player.current = null;
    };
  }, [halt]);
  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const tick = () => {
      setTime(player.current?.position() ?? null);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  const putAway = () => {
    halt();
    setEditing(false);
    setResume(null);
    setSelected(null);
    setPrinting(false);
    setTyping(null);
    setChordPick(null);
    setPast([]);
    setFuture([]);
    setTime(null);
    player.current?.seek(0);
  };
  const open = async (file: File) => {
    setError("");
    try {
      const xml = await readScoreFile(await file.arrayBuffer());
      const chart = readChart(xml);
      if (!chart.bars.some((bar) => bar.parts.some((part) => part.length)))
        throw new Error("empty");
      const scanned = chart.title.length > 48 || !chart.title;
      if (saved?.edited && !window.confirm(LOSE_EDITS)) return;
      putAway();
      setMeasureNumber(chart.bars[0].number);
      setSaved({
        xml,
        // A scan often mistakes a line of small print for the title.
        title: !scanned
          ? chart.title
          : /^[\w-]{24,}$/.test(file.name.replace(/\.\w+$/, ""))
            ? "Untitled chart"
            : file.name.replace(/\.(mxl|musicxml|xml)$/i, ""),
      });
    } catch {
      setError(
        "Lumina couldn't read that file. It needs a MusicXML score, which ends in .mxl, .musicxml or .xml. Open MusicXML first, then choose Open reference PDF above the staff.",
      );
    }
  };
  const start = (from: number) => {
    if (!read) return;
    stopPreview();
    player.current ??= new ChartPlayer();
    heard.forEach((on, part) => player.current!.setLevel(part, on ? 1 : 0));
    const end = read.reading.barStarts[read.reading.barStarts.length - 1];
    setPlaying(true);
    setTime(from);
    void player.current.play(read.notes, bpm, from >= end - 0.01 ? 0 : from, end, () => {
      setPlaying(false);
      setTime(null);
      player.current?.seek(0);
    });
  };
  const seek = (when: number) => {
    if (playing) start(when);
    else {
      player.current ??= new ChartPlayer();
      player.current.seek(when);
      setTime(when);
    }
  };
  const toggle = (part: number) =>
    setHeard((current) => {
      const next = current.map((on, index) => (index === part ? !on : on));
      player.current?.setLevel(part, next[part] ? 1 : 0);
      return next;
    });
  const only = (part: number) =>
    setHeard((current) => {
      const alone = current.every((on, index) => on === (index === part));
      const next = current.map((_, index) => alone || index === part);
      next.forEach((on, index) => player.current?.setLevel(index, on ? 1 : 0));
      return next;
    });

  // ---- Correcting the chart by hand
  const step = (): Snapshot => ({ edited, lowerTop, selected, time });
  const record = (next: Step) => {
    halt();
    setPast((steps) => [...steps.slice(-199), step()]);
    setFuture([]);
    setSaved({ ...saved!, ...next });
  };
  const hear = (bars: ChartBar[], spot: Spot) => {
    halt();
    stopPreview();
    player.current ??= new ChartPlayer();
    heard.forEach((on, part) => player.current!.setLevel(part, on ? 1 : 0));
    void player.current.sound(chordAt(bars, spot));
  };
  const change = (bars: ChartBar[], spot?: Spot) => {
    if (!read || bars === read.chart.bars) return;
    record({ edited: bars, lowerTop: saved?.lowerTop });
    if (spot) hear(bars, spot);
  };
  const locate = (spot: Spot | null, when: number | null, label: string) => {
    setSelected(spot);
    setResume(null);
    setTyping(null);
    setChordPick(null);
    setMeasureNumber(label);
    player.current ??= new ChartPlayer();
    player.current.seek(when ?? 0);
    setTime(when);
  };
  const restructure = (action: MeasureAction, count: number) => {
    if (!read || !selected) return;
    const { bars, focus } = editMeasures(read.chart, selected.bar, action, count);
    record({ edited: bars, lowerTop });
    const start = bars.slice(0, focus).reduce((sum, bar) => sum + bar.length, 0);
    locate({ bar: focus, part: selected.part, at: 0 }, start, bars[focus].number);
  };
  const travel = (from: Snapshot[], setFrom: typeof setPast, setTo: typeof setPast) => () => {
    const target = from[from.length - 1];
    halt();
    setFrom(from.slice(0, -1));
    setTo((steps) => [...steps, step()]);
    setSaved({ ...saved!, edited: target.edited, lowerTop: target.lowerTop });
    const bars = target.edited ?? scan!.bars;
    locate(target.selected, target.time, bars[target.selected?.bar ?? 0].number);
  };
  const select = (spot: Spot, wordRow?: number) => {
    setSelected(spot);
    setChordPick(null);
    setTyping(wordRow === undefined ? null : { row: wordRow, turn: ++turns.current });
  };
  const beat = read ? 4 / read.chart.beatUnit : 1;
  const chordSpot =
    chordPick ?? (selected && { bar: selected.bar, at: Math.floor(selected.at / beat + 1e-6) * beat });
  const selectChord = (bar: number, at: number) => {
    if (!read) return;
    const part = selected?.part ?? 1;
    setSelected(acrossTo(read.chart.bars, { bar, part, at }, part));
    setTyping(null);
    setChordPick({ bar, at, turn: ++turns.current });
  };
  // Keep the whole line being edited clear of the tools at the bottom of the window.
  useEffect(() => {
    if (!editing || !selected) return;
    const line = document.querySelector(".chart-picked")?.closest("svg")?.getBoundingClientRect();
    const tools = document.querySelector<HTMLElement>(".chart-editor");
    if (!line) return;
    const floor = window.innerHeight - (tools?.offsetHeight ?? 0);
    const ceiling = document.querySelector<HTMLElement>(".reference-dock")?.offsetHeight ?? 0;
    if (line.top < ceiling) window.scrollBy({ top: line.top - ceiling - 8 });
    else if (line.bottom > floor) window.scrollBy({ top: Math.min(line.bottom - floor, line.top - ceiling - 8) });
  }, [editing, selected, scoreZoom]);
  const chart = read?.chart,
    reading = read?.reading;
  const barOf = (when: number) => {
    if (!chart || !reading) return "";
    let bar = 0;
    while (bar < chart.bars.length - 1 && reading.barStarts[bar + 1] <= when + 1e-6) bar++;
    return chart.bars[bar].number;
  };
  const fixes = chart
    ? [
        chart.loweredTop && "the top staff is read an octave lower, as tenor and lead sing it",
        chart.repairs.rejoinedBars &&
          `${chart.repairs.rejoinedBars} bar${chart.repairs.rejoinedBars === 1 ? "" : "s"} split by the scan ${chart.repairs.rejoinedBars === 1 ? "was" : "were"} rejoined`,
        chart.repairs.movedNotes &&
          `${chart.repairs.movedNotes} stray note${chart.repairs.movedNotes === 1 ? "" : "s"} went back to ${chart.repairs.movedNotes === 1 ? "its part" : "their parts"}`,
        chart.repairs.lengthenedNotes &&
          `${chart.repairs.lengthenedNotes} note${chart.repairs.lengthenedNotes === 1 ? "" : "s"} missing a dot ${chart.repairs.lengthenedNotes === 1 ? "was" : "were"} held as long as the chord around ${chart.repairs.lengthenedNotes === 1 ? "it" : "them"}`,
        chart.repairs.filledRests &&
          `${chart.repairs.filledRests} missing rest${chart.repairs.filledRests === 1 ? " was" : "s were"} put back`,
        chart.repairs.trimmedNotes &&
          `${chart.repairs.trimmedNotes} note${chart.repairs.trimmedNotes === 1 ? "" : "s"} running past the barline ${chart.repairs.trimmedNotes === 1 ? "was" : "were"} cut to fit`,
      ].filter(Boolean)
    : [];

  return (
    <div className="lumina-app chart-page">
      <AppNavigation />
      <main className="lumina-main">
        <div className="workspace-title">
          <div>
            <p className="studio-eyebrow">READ A CHART</p>
            <h1>The chart room</h1>
          </div>
          <p>Bring in a score. See its four parts, hear them, and watch what the chords are doing.</p>
        </div>

        <input
          ref={picker}
          type="file"
          accept=".mxl,.musicxml,.xml"
          hidden
          aria-label="Choose a MusicXML score"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void open(file);
          }}
        />
        {error && (
          <p className="chart-error" role="alert">
            {error}
          </p>
        )}

        {!chart || !reading ? (
          <section
            className={`chart-drop ${dropping ? "over" : ""}`}
            onDragOver={(event) => {
              event.preventDefault();
              setDropping(true);
            }}
            onDragLeave={() => setDropping(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDropping(false);
              const file = event.dataTransfer.files[0];
              if (file) void open(file);
            }}
          >
            <FileMusic size={34} />
            <h2>Drop a score here</h2>
            <p>
              Lumina reads MusicXML, the format notation programs save for sharing. It works best
              with four voices, written the barbershop way on two staves or as four separate lines.
            </p>
            <button className="chart-choose" onClick={() => picker.current?.click()}>
              <Upload size={15} /> Choose a file
            </button>
            <p className="chart-small">
              Only have a PDF? A free program called Audiveris turns a PDF into MusicXML. Your chart
              stays in this browser. Nothing is uploaded.
            </p>
          </section>
        ) : (
          <>
            <section className="chart-head">
              <div className="chart-title">
                <input
                  aria-label="Chart title"
                  value={saved!.title}
                  maxLength={80}
                  onChange={(event) => setSaved({ ...saved!, title: event.target.value })}
                />
                <p>
                  {formatNote(reading.tonic)} {reading.mode} · {chart.beats}/{chart.beatUnit} ·{" "}
                  {chart.bars.length} bars · {chart.voices.join(", ")}
                </p>
              </div>
              <div className="chart-file">
                <button
                  aria-pressed={editing}
                  onClick={() => {
                    halt();
                    setSelected(editing ? null : resume);
                    setResume(null);
                    setEditing(!editing);
                  }}
                >
                  <Pencil size={13} /> {editing ? "Done editing" : "Edit"}
                </button>
                <SaveChart title={saved!.title} serialize={() => writeChart(chart, saved!.title, reading.harmonies, saved!.credit)} />
                <button aria-expanded={printing} onClick={() => setPrinting(!printing)}>
                  <Printer size={13} /> Print
                </button>
                {edited && (
                  <button
                    onClick={() => {
                      if (!window.confirm("Throw away every correction and go back to the scan?")) return;
                      record({ edited: undefined, lowerTop: saved?.lowerTop });
                      locate(null, null, scan!.bars[0].number);
                    }}
                  >
                    <RotateCcw size={13} /> Back to the scan
                  </button>
                )}
                <button onClick={() => picker.current?.click()}>
                  <Upload size={13} /> Open another
                </button>
                <button
                  onClick={() => {
                    if (edited && !window.confirm(LOSE_EDITS)) return;
                    putAway();
                    setSaved(null);
                  }}
                >
                  <Trash2 size={13} /> Remove
                </button>
              </div>
            </section>

            {printing && (
              <section className="chart-print-choices" aria-label="Print">
                <label>
                  <input
                    type="checkbox"
                    checked={choices.chords}
                    onChange={(event) => setChoices({ ...choices, chords: event.target.checked })}
                  />
                  Chord names
                </label>
                <label>
                  <input
                    type="checkbox"
                    disabled={!choices.chords}
                    checked={choices.chords && choices.under}
                    onChange={(event) => setChoices({ ...choices, under: event.target.checked })}
                  />
                  {naming === "clock" ? "Clock hours under them" : "Numerals under them"}
                </label>
                <label className="chart-credit">
                  Credit line
                  <input
                    value={saved!.credit ?? chart.composer}
                    maxLength={120}
                    placeholder="Words, music, arrangement"
                    onChange={(event) => setSaved({ ...saved!, credit: event.target.value })}
                  />
                </label>
                <button
                  onClick={() => {
                    halt();
                    flushSync(() => setOnPaper(true));
                    window.print();
                  }}
                >
                  <Printer size={13} /> Print or save as PDF
                </button>
              </section>
            )}
            {onPaper && (
              <ChartPrint
                chart={chart}
                reading={reading}
                naming={naming}
                title={saved!.title}
                credit={saved!.credit ?? chart.composer}
                choices={choices}
              />
            )}
            {unkept && (
              <p className="chart-warning" role="alert">
                This browser couldn't save the chart, so it lasts only until you leave the page.
                {edited ? " Download it to keep your corrections." : ""}
              </p>
            )}
            {chart.repairs.unevenBars > 0 && (
              <p className="chart-warning" role="status">
                {chart.repairs.unevenBars} {chart.repairs.unevenBars === 1 ? "bar needs" : "bars need"} review. Look for the underlined measure numbers marked with a ?, and press Edit to fix them.
              </p>
            )}
            {fixes.length > 0 && <details className="chart-repairs">
              <summary>Import adjustments</summary>
              <p>Tidied on the way in: {fixes.join(", ")}.</p>
            </details>}
            <label className="chart-octave">
              <input type="checkbox" checked={chart.octaveTreble} onChange={(event) => {
                const lower = event.target.checked;
                halt();
                if (!edited) return setSaved({ ...saved!, lowerTop: lower });
                // Corrected bars hold sounding notes, so the top two parts move with the box.
                const after = readChart(saved!.xml, lower).octaveTreble;
                record({
                  lowerTop: lower,
                  edited: after === chart.octaveTreble ? edited : shiftTop(edited, after ? -1 : 1),
                });
              }} />
              Top staff sounds an octave lower
            </label>

            <section className="chart-controls" aria-label="Playback">
              <button
                className={`chart-play ${playing ? "on" : ""}`}
                onClick={() => (playing ? halt() : start(player.current?.position() ?? 0))}
              >
                {playing ? (
                  <>
                    <Square size={12} fill="currentColor" /> Stop
                  </>
                ) : (
                  <>
                    <Play size={13} fill="currentColor" /> Play
                  </>
                )}
              </button>
              <button
                disabled={playing || !time}
                onClick={() => {
                  player.current?.seek(0);
                  setTime(null);
                }}
              >
                From the top
              </button>
              <form className="chart-measure" onSubmit={(event) => {
                event.preventDefault();
                const index = chart.bars.findIndex((bar) => bar.number === measureNumber.trim());
                if (index < 0) return window.alert("That measure number isn't in this chart.");
                seek(reading.barStarts[index]);
                if (editing) select({ bar: index, part: selected?.part ?? 1, at: 0 });
              }}>
                <label htmlFor="chart-measure">Measure</label>
                <input id="chart-measure" type="text" size={5} required value={measureNumber} onChange={(event) => setMeasureNumber(event.target.value)} />
                <button type="submit">Go to measure</button>
              </form>
              <label className="chart-tempo">
                Tempo <span>{bpm}</span>
                <input
                  type="range"
                  aria-label="Tempo"
                  min={40}
                  max={180}
                  step={4}
                  value={bpm}
                  onChange={(event) => {
                    setBpm(Number(event.target.value));
                    if (playing) halt();
                  }}
                />
              </label>
              <div className="chart-parts" role="group" aria-label="Parts you hear">
                {chart.voices.map((voice, part) => (
                  <span key={voice}>
                    <button aria-pressed={heard[part]} onClick={() => toggle(part)}>
                      {voice}
                    </button>
                    <button aria-label={`Hear only the ${voice.toLowerCase()}`} onClick={() => only(part)}>
                      solo
                    </button>
                  </span>
                ))}
              </div>
              <div className="piano-mode" role="group" aria-label="How chords are named">
                <button aria-pressed={naming === "numerals"} onClick={() => setNaming("numerals")}>
                  Numerals
                </button>
                <button aria-pressed={naming === "clock"} onClick={() => setNaming("clock")}>
                  Clock
                </button>
              </div>
            </section>
            <p className="chart-hint">
              {editing
                ? "Choose a note or rest, then Measures to insert or delete bars. Click a word or chord name to edit it. Arrow keys move and change pitch, letters A to G name a note, and Delete makes a rest. Your corrections are saved in this browser."
                : naming === "clock"
                ? `The barbershop clock: ${formatNote(reading.tonic)} is home at 12. Each hour is one more step around the circle of fifths, and the music walks back toward 12.`
                : "Choose a measure or click the score to set your starting point, then press Play. Under each chord is its place in the key."}
            </p>

            <label className="ref-score-scale">Score size
              <select value={scoreZoom} onChange={e => setScoreZoom(Number(e.target.value))}>
                {[1, 1.25, 1.5, 2].map(z => <option key={z} value={z}>{100 * z}%</option>)}
              </select>
            </label>
            <ScoreReference key={xml} xml={xml!} bars={chart.bars}
              active={playing && time !== null
                ? Math.max(0, reading.barStarts.findIndex(t => t > time) - 1)
                : selected?.bar ?? null}
              jump={index => {
                halt();
                locate({ bar: index, part: selected?.part ?? 1, at: 0 }, reading.barStarts[index], chart.bars[index].number);
                setEditing(true);
              }} />
            <ChartStaff
              zoom={scoreZoom}
              chart={drawn ?? chart}
              reading={reading}
              naming={naming}
              time={time}
              onSeek={seek}
              editing={editing}
              selected={selected}
              onSelect={select}
              chordSpot={chordSpot}
              onChord={selectChord}
            />
            {!editing && resume && (
              <div className="chart-editor">
                <button onClick={() => {
                  halt();
                  select(resume);
                  setResume(null);
                  setEditing(true);
                }}>Resume editing at measure {chart.bars[resume.bar].number}</button>
              </div>
            )}
            {editing && (
              <ChartEditor
                chart={chart}
                reading={reading}
                chordSpot={chordSpot}
                chordTurn={chordPick?.turn ?? 0}
                selected={selected}
                typing={typing}
                onSelect={select}
                onChange={change}
                onMeasures={restructure}
                onHear={(spot) => hear(chart.bars, spot)}
                onUndo={past.length ? travel(past, setPast, setFuture) : undefined}
                onRedo={future.length ? travel(future, setFuture, setPast) : undefined}
                onDone={() => {
                  setResume(selected);
                  setSelected(null);
                  setEditing(false);
                }}
              />
            )}

            <section className="chart-story" aria-label="What the chords are doing">
              <span className="studio-eyebrow">WHAT THE CHORDS ARE DOING</span>
              {reading.brackets.length ? (
                <ul>
                  {reading.brackets.map((bracket) => (
                    <li key={`${bracket.kind}${bracket.start}`} className={bracket.kind}>
                      <button onClick={() => start(bracket.start)}>
                        <Play size={11} fill="currentColor" /> Bars {barOf(bracket.start)} to{" "}
                        {barOf(bracket.end - 0.01)}
                      </button>
                      <span>{bracket.story ?? bracket.label}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p>This chart stays close to home. Lumina found no long leans, circles or jumps across the clock.</p>
              )}
              <p>
                This is Lumina's reading, made beat by beat from the four parts. Passing notes and
                scanning mistakes can fool it, so trust your ear where the two disagree.
              </p>
            </section>
            <BarbershopView reading={reading} barOf={barOf} onPlay={start} />
          </>
        )}
      </main>
    </div>
  );
}
