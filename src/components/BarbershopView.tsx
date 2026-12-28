import { useMemo } from "react";
import { Play } from "lucide-react";
import { barbershopView, TIERS } from "../lib/barbershop";
import { showChord, type Reading } from "../lib/harmony";

type Props = {
  reading: Reading;
  barOf: (when: number) => string;
  onPlay: (when: number) => void;
};

const percent = (share: number) => (share > 0 && share < 0.01 ? "under 1%" : `${Math.round(share * 100)}%`);

/** How at home a chart's chords are in barbershop. It describes; the singer decides. */
export default function BarbershopView({ reading, barOf, onPlay }: Props) {
  const view = useMemo(() => barbershopView(reading), [reading]);
  if (!view.tiers.length) return null;
  const doubtful = view.unnamed > 0.25;
  return (
    <section className="chart-story barbershop-view" aria-label="The barbershop view">
      <span className="studio-eyebrow">THE BARBERSHOP VIEW</span>
      {doubtful && (
        <p className="barbershop-doubt">
          Lumina couldn't name the chords in {percent(view.unnamed)} of this chart, so take the numbers here lightly.
        </p>
      )}
      <h2>How at home the chords are</h2>
      <table>
        <tbody>
          {view.tiers.map(({ tier, share }) => (
            <tr key={tier}>
              <th scope="row">
                {TIERS[tier].name}
                <small>{TIERS[tier].chords}</small>
              </th>
              <td className="barbershop-bar" aria-hidden="true">
                <i style={{ width: `${Math.max(1, share * 100)}%` }} />
              </td>
              <td>{percent(share)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>
        Shares are of the song's length, by how long each chord lasts.
        {view.unnamed >= 0.005 &&
          ` The other ${percent(view.unnamed)} is rests, or moments with no clear chord.`}
      </p>
      {view.colors.length > 0 && (
        <>
          <h2>Chords that add color</h2>
          <p>Less usual in the style, and not mistakes. Press one to hear it on its way through.</p>
          <div className="barbershop-colors">
            {view.colors.slice(0, 24).map((chord) => (
              <button key={chord.start} onClick={() => onPlay(chord.start)}>
                <Play size={10} fill="currentColor" /> {showChord(chord.name)} <small>bar {barOf(chord.start)}</small>
              </button>
            ))}
            {view.colors.length > 24 && <small>and {view.colors.length - 24} more</small>}
          </div>
        </>
      )}
      <h2>Barbershop sevenths</h2>
      <p>
        <strong>{percent(view.sevenths)}</strong> of this song's length is on barbershop sevenths, not counting
        ninths. Contest rules once asked for at least a third
        {doubtful
          ? "."
          : view.sevenths >= 1 / 3
            ? ", so it would have passed."
            : ". This one falls short of that, as plenty of true barbershop did."}{" "}
        The rule was dropped years ago, so take this as history and not a grade.
      </p>
    </section>
  );
}
