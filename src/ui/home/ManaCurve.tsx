// The small bar chart next to your commander.
import { getDef } from '../../engine/cards.ts';
import type { Deck } from '../../engine/deck.ts';

const LAST = 7; // this bar holds everything that costs 7 or more
const TALLEST = 64;

/** How many cards you have at each cost. */
export function ManaCurve({ deck }: { deck: Deck }) {
  const bars = Array.from({ length: LAST + 1 }, () => 0);
  let lands = 0;
  for (const { def, count } of deck.rows) {
    const { faces, manaValue } = getDef(def);
    if (faces[0].types.includes('Land')) lands += count;
    else bars[Math.min(LAST, Math.floor(manaValue))] += count;
  }
  const most = Math.max(1, ...bars);
  const inWords = bars.map((count, cost) => `${count} cards cost ${cost}${cost === LAST ? ' or more' : ''}`);
  return (
    <div className="curve" role="img" aria-label={`Mana curve. ${inWords.join(', ')}. ${lands} lands.`}>
      {bars.map((count, cost) => (
        <div key={cost}>
          <span>{count || ''}</span>
          <i style={{ height: `${(count / most) * TALLEST}px` }} />
          <b>
            {cost}
            {cost === LAST ? '+' : ''}
          </b>
        </div>
      ))}
      <p className="dim">{lands} lands</p>
    </div>
  );
}
