import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { BookOpen, ChevronLeft, ChevronRight, Crop, Link2, Pin, X } from "lucide-react";
import type { PDFDocumentProxy, PDFDocumentLoadingTask } from "pdfjs-dist";
import type { ChartBar } from "../lib/musicxml";
import { clamp, fullPage, linkFor, locateLinks, rectangle, type Link, type Point, type Region } from "../lib/reference";
import "./scoreReference.css";

type Props = {
  bars: ChartBar[];
  xml: string;
  active: number | null;
  jump: (index: number) => void;
};
type View = { page: number; zoom: number; region: Region };
type Prefs = { view: View; position: Point; links: Link[]; height: number; follow: boolean };
const initial: View = { page: 1, zoom: 1, region: fullPage };
const origin = { x: 0, y: 0 };
function preferences(key: string, pages: number): Prefs {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || "null");
    if (saved?.view?.page >= 1 && saved.view.page <= pages && saved.view.region &&
        saved.position && Array.isArray(saved.links)) return saved;
  } catch { /* A private tab can still use the viewer. */ }
  return { view: initial, position: origin, links: [], height: 32, follow: false };
}

export default function ScoreReference(props: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [loaded, setLoaded] = useState<{ pdf: PDFDocumentProxy; key: string } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!file) return;
    let stopped = false, task: PDFDocumentLoadingTask | undefined;
    (async () => {
      try {
        const [reader, bytes, digest] = await Promise.all([
          import("../lib/pdfReader"), file.arrayBuffer(),
          crypto.subtle.digest("SHA-256", new TextEncoder().encode(props.xml)),
        ]);
        if (stopped) return;
        task = reader.openPdf(bytes);
        const pdf = await task.promise;
        const key = "lumina-pdf-" + Array.from(new Uint8Array(digest)).join(".") + "-" + pdf.fingerprints[0];
        if (!stopped) setLoaded({ pdf, key });
      } catch {
        if (!stopped) {
          setError("Couldn’t open this PDF. Choose an unlocked copy of the score.");
          setFile(null);
        }
      }
    })();
    return () => { stopped = true; void task?.destroy(); };
  }, [file, props.xml]);
  const close = () => { setLoaded(null); setFile(null); setError(""); };
  return <div className={loaded ? "reference-dock" : "reference-start"}>
    <input ref={input} aria-label="Choose reference PDF" type="file" accept=".pdf,application/pdf" hidden
      onChange={e => {
        const next = e.target.files?.[0];
        e.target.value = "";
        if (next) { setError(""); setFile(next); }
      }} />
    {loaded ? <Viewer {...props} pdf={loaded.pdf} storageKey={loaded.key} close={close} /> :
      file ? <><span role="status">Opening PDF…</span> <button onClick={close}>Cancel</button></> :
      <><button onClick={() => input.current?.click()}><BookOpen size={16} /> Open reference PDF</button>
        <span>{error || "Local only. Choose the same PDF after a reload to restore your view."}</span></>}
  </div>;
}

function Viewer({ pdf, storageKey, bars, active, jump, close }: Props & {
  pdf: PDFDocumentProxy; storageKey: string; close: () => void;
}) {
  const [saved] = useState(() => preferences(storageKey, pdf.numPages));
  const [view, setView] = useState(saved.view);
  const [links, setLinks] = useState(saved.links);
  const [follow, setFollow] = useState(saved.follow);
  const [height, setHeight] = useState(saved.height);
  const [mode, setMode] = useState<"full" | "pin" | "hide">(
    () => window.innerWidth < 760 ? "full" : "pin");
  const [peek, setPeek] = useState(false);
  const [panel, setPanel] = useState(false);
  const [cropping, setCropping] = useState(false);
  const [selection, setSelection] = useState<Region | null>(null);
  const [start, setStart] = useState(0);
  const [end, setEnd] = useState(0);
  const [warning, setWarning] = useState("");
  const [renderError, setRenderError] = useState(false);
  const [ready, setReady] = useState(0);
  const [ratio, setRatio] = useState(1.3);
  const canvas = useRef<HTMLCanvasElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const anchor = useRef<Point | null>(null);
  const position = useRef(saved.position);
  const [viewport, setViewport] = useState({ width: 1, height: 1 });
  const ranges = useMemo(() => locateLinks(links, bars), [links, bars]);
  const match = useMemo(() => active === null ? undefined : linkFor(links, bars, active), [links, bars, active]);
  const full = mode === "full" || peek;
  const visible = mode !== "hide" || peek;
  const { page, zoom, region } = view;
  const cropped = region.w < 1 || region.h < 1;
  const fit = Math.min(1, viewport.height * region.w / (viewport.width * ratio * region.h));
  const pageWidth = viewport.width * (zoom === 0 ? fit : zoom) / region.w;
  const pageHeight = pageWidth * ratio;
  const prefs = useRef<Prefs>(saved);

  useEffect(() => {
    const persist = () => {
      try { localStorage.setItem(storageKey, JSON.stringify({ ...prefs.current, position: position.current })); }
      catch { setWarning("View and links last only for this visit. Browser storage unavailable."); }
    };
    prefs.current = { view, links, height, follow, position: position.current };
    persist();
    let timer: ReturnType<typeof setTimeout>;
    const afterScroll = () => {
      clearTimeout(timer);
      timer = setTimeout(persist, 300);
    };
    const el = scroller.current;
    el?.addEventListener("scroll", afterScroll);
    window.addEventListener("pagehide", persist);
    return () => {
      clearTimeout(timer);
      el?.removeEventListener("scroll", afterScroll);
      window.removeEventListener("pagehide", persist);
      persist();
    };
  }, [storageKey, view, links, height, follow]);

  useEffect(() => {
    let stale = false, cancel: (() => void) | undefined;
    setReady(0);
    setRenderError(false);
    (async () => {
      try {
        const sheet = await pdf.getPage(page);
        if (stale || !canvas.current) return;
        const { width, height } = sheet.getViewport({ scale: 1 });
        // Keep only one bounded bitmap, also when magnifying a small passage.
        const scale = Math.min(2400 / width, 3200 / height, Math.sqrt(4200000 / (width * height)));
        const area = sheet.getViewport({ scale });
        const target = canvas.current;
        target.width = Math.ceil(area.width);
        target.height = Math.ceil(area.height);
        setRatio(height / width);
        const task = sheet.render({ canvas: target, viewport: area });
        cancel = () => task.cancel();
        await task.promise;
        if (!stale) { setReady(page); sheet.cleanup(); }
      } catch { if (!stale) setRenderError(true); }
    })();
    return () => { stale = true; cancel?.(); };
  }, [page, pdf]);

  useLayoutEffect(() => {
    const el = scroller.current!;
    const measure = () => {
      if (el.clientWidth && el.clientHeight) setViewport({ width: el.clientWidth, height: el.clientHeight });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    measure();
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    if (!visible || ready !== page) return;
    const el = scroller.current!;
    el.scrollLeft = position.current.x * pageWidth;
    el.scrollTop = position.current.y * pageHeight;
  }, [view, viewport, visible, pageWidth, pageHeight, ready, page]);

  useEffect(() => {
    if (!full) return;
    const old = document.body.style.overflow;
    const stopPeeking = () => setPeek(false);
    window.addEventListener("blur", stopPeeking);
    document.body.style.overflow = "hidden";
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") { setMode("hide"); setPeek(false); setPanel(false); setCropping(false); }
    };
    window.addEventListener("keydown", escape);
    return () => {
      document.body.style.overflow = old;
      window.removeEventListener("keydown", escape);
      window.removeEventListener("blur", stopPeeking);
    };
  }, [full]);

  const show = (page: number, region: Region = fullPage) => {
    position.current = origin;
    setView({ page, region, zoom: 1 });
    setSelection(null);
    setCropping(false);
  };
  useEffect(() => {
    if (follow && match && !cropping && !panel && !peek &&
        (match.page !== page || match.region !== region)) show(match.page, match.region);
  }, [follow, match]);
  const cropPoint = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    return { x: clamp((e.clientX - box.left) / box.width), y: clamp((e.clientY - box.top) / box.height) };
  };
  const changeMode = (next: typeof mode) => {
    setMode(next); setPanel(false); setCropping(false); setSelection(null);
  };
  const openLinks = () => {
    setStart(active ?? 0);
    setEnd(active ?? 0);
    setPanel(!panel);
  };
  const resize = (pixels: number) => setHeight(clamp(100 * pixels / window.innerHeight, 18, 60));
  const zoomTo = (value: number) => setView({ ...view, zoom: clamp(value, 0.25, 6) });
  return <section className={`score-reference ${full ? "ref-full" : ""} ${peek ? "ref-peeking" : ""}`}
    aria-label="PDF reference" role={full ? "dialog" : "region"}>
    <div className="ref-toolbar">
      {mode !== "full" && <button className="peek-button" title="Hold to see the reference, release to return"
        onPointerDown={e => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId); setPeek(true);
        }}
        onContextMenu={e => e.preventDefault()}
        onLostPointerCapture={() => setPeek(false)}
        onPointerCancel={() => setPeek(false)}
        onPointerUp={() => setPeek(false)}
        onClick={e => { if (e.detail === 0) changeMode("full"); }}>Hold to peek</button>}
      {peek && <span>Release to return</span>}
      {!peek && <>
        <button onClick={() => changeMode(full ? "hide" : "full")}>{full ? "Back to score" : "View PDF"}</button>
        <button aria-pressed={mode === "pin"} onClick={() => changeMode(mode === "pin" ? "hide" : "pin")}>
          <Pin size={14} /> {mode === "pin" ? "Hide" : "Pin"}</button>
        {visible && <>
          <button aria-expanded={panel} onClick={() => { setCropping(false); openLinks(); }}>
            <Link2 size={15} /> Link measures</button>
          <button aria-label="Previous PDF page" disabled={page <= 1} onClick={() => show(page - 1)}><ChevronLeft size={16} /></button>
          <span>{page} / {pdf.numPages}</span>
          <button aria-label="Next PDF page" disabled={page >= pdf.numPages} onClick={() => show(page + 1)}><ChevronRight size={16} /></button>
          <button aria-label="Zoom out" disabled={zoom <= 0.25} onClick={() => zoomTo(zoom / 1.4)}>−</button>
          <button onClick={() => { position.current = origin; setView({ ...view, zoom: zoom === 0 ? 1 : 0 }); }}
            title={zoom === 0 ? "Fit width" : "Fit entire passage"}>{zoom === 0 ? "Fit width" : "Fit page"}</button>
          <button aria-label="Zoom in" disabled={zoom >= 6} onClick={() => zoomTo((zoom || fit) * 1.4)}>+</button>
          {cropped ? <button onClick={() => show(page)}>Full page</button> :
            <button disabled={ready !== page} aria-pressed={cropping} onClick={() => {
              setPanel(false); setCropping(!cropping); setSelection(null);
            }}><Crop size={15} /> {cropping ? "Cancel crop" : "Crop"}</button>}
        </>}
        <button aria-label="Close reference PDF" onClick={close}><X size={16} /></button>
      </>}
    </div>
    {warning && <small>{warning}</small>}
    {panel && !peek && <div className="ref-links">
      <div>Link this {cropped ? "crop" : "page"} to the editable score</div>
      <div className="ref-toolbar">
        <label>From <select value={start} onChange={e => {
          const i = Number(e.target.value); setStart(i); setEnd(Math.max(i, end));
        }}>{bars.map((b, i) => <option value={i} key={b.id}>{b.number}</option>)}</select></label>
        <label>Through <select value={end} onChange={e => setEnd(Number(e.target.value))}>
          {bars.map((b, i) => i >= start && <option value={i} key={b.id}>{b.number}</option>)}</select></label>
        <button disabled={!bars[start]?.id || !bars[end]?.id || end < start} onClick={() => {
          const first = bars[start].id!, last = bars[end].id!;
          setLinks([...links.filter(l => l.first !== first || l.last !== last), { first, last, page, region }]);
          setFollow(true);
        }}>Save link</button>
        <label><input type="checkbox" checked={follow} onChange={e => setFollow(e.target.checked)} /> Follow score</label>
      </div>
      {links.map((link, i) => <div className="ref-toolbar" key={link.first + "/" + link.last}>
        <button disabled={!ranges[i]} onClick={() => {
          show(link.page, link.region); changeMode("pin"); jump(ranges[i]!.start);
        }}>{ranges[i] ? "Go to " + ranges[i]!.label : "Measure removed"} · p. {link.page}</button>
        <button onClick={() => setLinks(links.filter((_, j) => j !== i))}>Unlink</button>
      </div>)}
    </div>}
    {cropping && !peek && <div className="ref-toolbar">
      <span>Drag a box around the music.</span>
      <button disabled={!selection || selection.w * pageWidth < 18 || selection.h * pageHeight < 18}
        onClick={() => { if (selection) { show(page, selection); changeMode("pin"); } }}>Pin crop</button>
    </div>}
    <div className="ref-scroll" ref={scroller} hidden={!visible}
      style={{ height: full ? undefined : height + "dvh" }}
      onScroll={e => {
        if (visible && ready === page && !peek) position.current = {
          x: clamp(e.currentTarget.scrollLeft / pageWidth), y: clamp(e.currentTarget.scrollTop / pageHeight),
        };
      }}>
      {ready !== page && <div role="status">{renderError ? "Couldn’t render this page." : "Rendering page…"}</div>}
      <div className="ref-bitmap" style={{ width: pageWidth * region.w, height: pageHeight * region.h,
        display: ready === page ? "block" : "none", touchAction: cropping ? "none" : "auto" }}
        onPointerDown={e => {
          if (!cropping || !e.isPrimary) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          anchor.current = cropPoint(e); setSelection(null);
        }}
        onPointerMove={e => {
          if (cropping && anchor.current && e.currentTarget.hasPointerCapture(e.pointerId))
            setSelection(rectangle(anchor.current, cropPoint(e)));
        }}
        onPointerUp={e => {
          if (cropping && anchor.current && e.currentTarget.hasPointerCapture(e.pointerId))
            setSelection(rectangle(anchor.current, cropPoint(e)));
          anchor.current = null;
        }}
        onPointerCancel={() => { anchor.current = null; setSelection(null); }}>
        <canvas ref={canvas} style={{ width: pageWidth, height: pageHeight, left: -region.x * pageWidth, top: -region.y * pageHeight }} />
        {cropping && selection && <div className="ref-selection" style={{
          left: selection.x * 100 + "%", top: selection.y * 100 + "%", width: selection.w * 100 + "%", height: selection.h * 100 + "%",
        }} />}
      </div>
    </div>
    {!full && visible && <div role="separator" tabIndex={0} aria-label="Resize PDF pane" aria-orientation="horizontal"
      className="ref-divider" aria-valuemin={18} aria-valuemax={60} aria-valuenow={Math.round(height)}
      onKeyDown={e => {
        if (["ArrowUp", "ArrowDown"].includes(e.key)) {
          e.preventDefault(); setHeight(clamp(height + (e.key === "ArrowUp" ? -4 : 4), 18, 60));
        }
      }}
      onPointerDown={e => e.currentTarget.setPointerCapture(e.pointerId)}
      onPointerMove={e => {
        if (e.currentTarget.hasPointerCapture(e.pointerId) && scroller.current)
          resize(e.clientY - scroller.current.getBoundingClientRect().top);
      }} />}
  </section>;
}
