import type { ChartBar } from "./musicxml.ts";

export type Point = { x: number; y: number };
export type Region = Point & { w: number; h: number };
export type Passage = { page: number; region: Region };
export type Link = Passage & { first: string; last: string };
export const fullPage: Region = { x: 0, y: 0, w: 1, h: 1 };
export const clamp = (n: number, lo = 0, hi = 1) => Math.max(lo, Math.min(n, hi));

/** Unit coordinates survive rotation of the phone and changes of zoom. */
export function rectangle(a: Point, b: Point): Region {
  const x = Math.min(clamp(a.x), clamp(b.x)), y = Math.min(clamp(a.y), clamp(b.y));
  return { x, y, w: Math.max(clamp(a.x), clamp(b.x)) - x, h: Math.max(clamp(a.y), clamp(b.y)) - y };
}

export function locateLinks(links: Link[], bars: ChartBar[]) {
  const index = new Map(bars.map((b, i) => [b.id, i]));
  return links.map(link => {
    const start = index.get(link.first), end = index.get(link.last);
    if (start === undefined || end === undefined || end < start) return null;
    const label = start === end ? bars[start].number : bars[start].number + "–" + bars[end].number;
    return { start, end, label };
  });
}

export function linkFor(links: Link[], bars: ChartBar[], at: number) {
  const ranges = locateLinks(links, bars);
  // The newest match takes precedence for overlapping passages.
  for (let i = ranges.length - 1; i >= 0; i--) {
    const r = ranges[i];
    if (r && r.start <= at && at <= r.end) return links[i];
  }
}

/** Choose a file format the OS accepts, keeping the MusicXML contents unchanged. */
export function shareFile(xml: string, name: string, accepts: (f: File) => boolean) {
  for (const [filename, type] of [
    [name, "application/vnd.recordare.musicxml+xml"],
    [name.replace(/\.musicxml$/i, ".xml"), "application/xml"],
    [name.replace(/\.musicxml$/i, ".xml"), "text/xml"],
  ]) {
    const file = new File([xml], filename, { type });
    if (accepts(file)) return file;
  }
}
