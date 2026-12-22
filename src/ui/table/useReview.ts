// Checks the biggest moments of a finished game in the background.
import { useEffect, useState } from 'react';
import { allRaw } from '../../engine/cards.ts';
import type { Check, GameRecord, Moment } from '../../engine/review.ts';
import { momentsToCheck } from '../../engine/review.ts';
import { ME } from './useGame.ts';

const MOST_CHECKED = 6;

/** A missed knockout is certain, so there's nothing to check. */
const needsCheck = ({ kind, test }: Moment) => !!test && kind !== 'lethal';

export interface CheckedMoment {
  moment: Moment;
  /** Undefined while it's being checked. Null if it can't be. */
  check?: Check | null;
}

export function useReview(record: GameRecord): CheckedMoment[] {
  const [moments] = useState(() => momentsToCheck(record, MOST_CHECKED));
  const [checks, setChecks] = useState<Record<number, Check | null>>({});
  useEffect(() => {
    const testable = moments.filter(needsCheck).map(({ id, test }) => ({ id, ...test! }));
    if (!testable.length) return;
    const worker = new Worker(new URL('../sim.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => setChecks((checks) => ({ ...checks, [data.id]: data.check }));
    // Without the look-ahead, the coach's opinion is still worth showing.
    worker.onerror = () => setChecks(Object.fromEntries(testable.map(({ id }) => [id, null])));
    worker.postMessage({
      raws: allRaw(),
      me: ME,
      moments: testable.map(({ position, ...rest }) => ({ ...rest, position: { ...position, log: [] } })),
    });
    return () => worker.terminate();
  }, []);
  return moments.map((moment) => ({ moment, check: needsCheck(moment) ? checks[moment.id] : null }));
}
