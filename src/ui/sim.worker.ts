// Runs the slow thinking away from the screen, so the table never freezes.
import { define } from '../engine/cards.ts';
import type { Action } from '../engine/ai.ts';
import { checkMoment } from '../engine/review.ts';
import type { SimResult } from '../engine/sim.ts';
import { simulate, smartPick } from '../engine/sim.ts';
import type { Game, RawCard } from '../engine/types.ts';

interface Position {
  /** Cards this worker hasn't seen yet. */
  raws: RawCard[];
  game: Game;
}
/** Pick one move for a hard opponent. `think` is sent back, so a late answer can be ignored. */
interface PickMove extends Position {
  think: number;
}
/** Play out many games to compare your options. */
interface TestOptions extends Position {
  think?: undefined;
  me: number;
  turns: number;
  games: number;
}

/** Compare what you did with what the coach would have done, for the review after a game. */
interface CheckMoments {
  raws: RawCard[];
  me: number;
  moments: { id: number; position: Game; yours: Action; better: Action }[];
}

/** Always the same, so testing the same position twice gives the same answer. */
const SEED = 99;

self.onmessage = ({ data }: MessageEvent<PickMove | TestOptions | CheckMoments>) => {
  data.raws.forEach(define);
  if ('moments' in data) {
    for (const { id, position, yours, better } of data.moments)
      self.postMessage({ id, check: checkMoment(position, data.me, yours, better, SEED) });
    return;
  }
  if (data.think !== undefined) {
    self.postMessage({ think: data.think, action: smartPick(data.game) });
    return;
  }
  const { game, me, turns, games } = data;
  let result: SimResult | undefined;
  for (result of simulate(game, me, { turns, games, seed: SEED })) self.postMessage({ done: false, result });
  self.postMessage({ done: true, result });
};
