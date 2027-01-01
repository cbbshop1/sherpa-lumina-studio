import { test } from "node:test";
import assert from "node:assert/strict";
import { readChart, type ChartBar } from "../src/lib/musicxml.ts";
import { editMeasures, identifyBars, validateStructure } from "../src/lib/chartStructure.ts";
import { withBars } from "../src/lib/chartEdit.ts";
import { chartNotes } from "../src/lib/chartPlayer.ts";
import { readHarmony } from "../src/lib/harmony.ts";
import { writeChart } from "../src/lib/chartExport.ts";

function score() {
  const part = [1, 2, 3].map((n) => `<measure number="${n}">
    <attributes><divisions>1</divisions><time><beats>3</beats><beat-type>4</beat-type></time></attributes>
    <note><pitch><step>F</step><octave>3</octave></pitch><duration>3</duration>
      <voice>1</voice><lyric><text>word${n}</text></lyric></note></measure>`).join("");
  return readChart(`<score-partwise>${[1,2,3,4].map(i => `<part id="P${i}">${part}</part>`).join("")}</score-partwise>`);
}

test("two inserted 3/4 measures move the music six beats and survive export", () => {
  const chart = score();
  chart.bars[1].chords = [{ at: 0, name: "C7" }];
  const original = structuredClone(chart);
  const { bars, focus } = editMeasures(chart, 0, "after", 2);
  assert.deepEqual(chart, original);
  assert.equal(focus, 1);
  assert.deepEqual(validateStructure(bars), []);
  assert.deepEqual(bars.map(b => b.number), ["1", "2", "3", "4", "5"]);
  assert.equal(bars[3].id, chart.bars[1].id);
  assert.equal(bars[3].sourceNumber, "2");
  for (const b of bars.slice(1, 3))
    for (const p of b.parts) assert.deepEqual(p.map(n => [n.midi, n.length]), [[null, 3]]);
  const next = withBars(chart, bars);
  const harmony = readHarmony(next);
  assert.equal(harmony.barStarts[3], 9);
  const back = readChart(writeChart(next, "Test", harmony.harmonies));
  assert.equal(back.bars.length, 5);
  assert.deepEqual(back.bars[3].chords, bars[3].chords);
  assert.equal(back.bars[3].parts[0][0].lyric, "word2");
  assert.deepEqual(chartNotes(back), chartNotes(next));
  assert.deepEqual(editMeasures(next, 1, "delete", 2).bars, original.bars);
});

test("a rest or empty measure cannot extend a tied lead across silence", () => {
  const chart = score();
  chart.bars[0].parts[1][0].tieStart = true;
  chart.bars[1].parts[1][0].tieStop = true;
  assert.equal(chartNotes(chart).find(n => n.part === 1)?.length, 6);
  const { bars } = editMeasures(chart, 1, "before", 1);
  assert.equal(bars[0].parts[1][0].tieStart, false);
  assert.equal(bars[2].parts[1][0].tieStop, false);
  const gap: ChartBar = { ...bars[1], parts: [[], [], [], []] };
  const broken = withBars(chart, [chart.bars[0], gap, chart.bars[1]]);
  assert.deepEqual(chartNotes(broken).filter(n => n.part === 1).map(n => n.length), [3, 3]);
});

test("removing the middle of a tie chain does not join the survivors", () => {
  const chart = score();
  chart.bars.forEach((b, i) => {
    const note = b.parts[1][0];
    note.tieStart = i < 2;
    note.tieStop = i > 0;
  });
  chart.bars[1].edge = true;
  const { bars } = editMeasures(chart, 1, "delete", 1);
  assert.equal(bars[0].edge, true);
  assert.equal(bars[0].parts[1][0].tieStart, false);
  assert.equal(bars[1].parts[1][0].tieStop, false);
});

test("legacy IDs, pickups, invalid ranges and deleting the last measure", () => {
  const chart = score();
  const legacy = chart.bars.map(({ id, sourceNumber, ...bar }) => bar);
  assert.deepEqual(identifyBars(legacy), chart.bars);
  assert.ok(validateStructure([chart.bars[0], chart.bars[0]]).length);
  Object.assign(chart.bars[0], { pickup: true, number: "0", length: 1 });
  assert.throws(() => editMeasures(chart, 0, "before", 1));
  assert.equal(editMeasures(chart, 0, "after", 1).bars[1].length, 3);
  for (const count of [0, -1, 1.5, 3, 101]) assert.throws(() => editMeasures(chart, 0, "delete", count));
  assert.throws(() => editMeasures(chart, 2, "delete", 2));
  assert.equal(editMeasures(chart, 2, "delete", 1).focus, 1);
});
