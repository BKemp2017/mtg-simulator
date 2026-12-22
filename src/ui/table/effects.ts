// Works out what just changed on the table, so it can be animated.
import type { Game } from '../../engine/types.ts';

/** A number that floats up from someone's life total. */
export interface LifeChange {
  key: string;
  player: number;
  amount: number;
  at: number;
}
/** A card that just showed up. `order` staggers cards that arrive together. */
interface Arrival {
  stamp: number;
  order: number;
  at: number;
}
export interface Effects {
  arrivals: Map<number, Arrival>;
  lifeChanges: LifeChange[];
  /** Players whose library was just shuffled. */
  shuffled: Set<number>;
}
export const NO_EFFECTS: Effects = { arrivals: new Map(), lifeChanges: [], shuffled: new Set() };

/** The parts of a game that get animated when they change. */
export interface Snapshot {
  battlefield: Set<number>;
  hand: Set<number>;
  life: number[];
  shuffles: number[];
}
export const snapshot = ({ players }: Game): Snapshot => ({
  battlefield: new Set(players.flatMap((player) => player.battlefield)),
  hand: new Set(players[0].hand),
  life: players.map((player) => (player.seat === 'horde' ? player.library.length : player.life)),
  shuffles: players.map((player) => player.shuffles),
});

/** Long enough for an animation to finish, even if something else happens right after. */
const KEEP_FOR = 1300;

export function nextEffects(previous: Effects, before: Snapshot, after: Snapshot, stamp: number): Effects {
  const at = Date.now();
  const isRecent = (effect: { at: number }) => at - effect.at < KEEP_FOR;
  const arrivals = new Map([...previous.arrivals].filter(([, arrival]) => isRecent(arrival)));
  const addArrivals = (now: Set<number>, then: Set<number>) =>
    [...now].filter((id) => !then.has(id)).forEach((id, order) => arrivals.set(id, { stamp, order, at }));
  addArrivals(after.battlefield, before.battlefield);
  addArrivals(after.hand, before.hand);

  const newLifeChanges = after.life.flatMap((life, player) => {
    const amount = life - before.life[player];
    return amount ? [{ key: `${stamp}-${player}`, player, amount, at }] : [];
  });
  const shuffled = after.shuffles.flatMap((count, player) =>
    count > before.shuffles[player] ? [player] : [],
  );
  return {
    arrivals,
    lifeChanges: [...previous.lifeChanges.filter(isRecent), ...newLifeChanges],
    shuffled: new Set(shuffled),
  };
}
