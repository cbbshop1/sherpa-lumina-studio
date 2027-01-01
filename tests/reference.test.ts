import { test } from "node:test";
import assert from "node:assert/strict";
import { rectangle, linkFor, locateLinks, shareFile, fullPage } from "../src/lib/reference.ts";
import type { ChartBar } from "../src/lib/musicxml.ts";

test("crop is independent of drag direction and clipped to the PDF", () => {
  const a = { x: 0.75, y: 0.5 }, b = { x: -1, y: 1.1 };
  assert.deepEqual(rectangle(a, b), { x: 0, y: 0.5, w: 0.75, h: 0.5 });
  assert.deepEqual(rectangle(a, b), rectangle(b, a));
});

test("reference follows the music across renumbering and never guesses a deleted endpoint", () => {
  const bars = (ids: string[]) => ids.map((id,i) => ({ id, number: String(i + 1) } as ChartBar));
  const links = [{ page: 2, region: fullPage, first: "a", last: "b" }];
  const inserted = bars(["new", "a", "new2", "b"]);
  assert.equal(locateLinks(links, inserted)[0]?.label, "2–4");
  assert.equal(linkFor(links, inserted, 2), links[0]);
  assert.equal(linkFor(links, inserted, 0), undefined);
  assert.equal(linkFor(links, bars(["a", "c"]), 0), undefined);
  const narrower = { ...links[0], page: 3, first: "b" };
  assert.equal(linkFor([...links, narrower], inserted, 3), narrower);
});

test("share prefers MusicXML and offers XML with identical bytes if needed", async () => {
  const xml = "<score-partwise>♭</score-partwise>";
  assert.equal(shareFile(xml, "Song.musicxml", () => true)?.name, "Song.musicxml");
  const file = shareFile(xml, "Song.musicxml", f => f.type === "application/xml");
  assert.equal(file?.name, "Song.xml");
  assert.equal(await file?.text(), xml);
  assert.equal(shareFile(xml, "Song.musicxml", () => false), undefined);
});
