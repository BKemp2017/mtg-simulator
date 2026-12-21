import { define } from '../engine/cards.ts';
import { simulate } from '../engine/sim.ts';
import type { Game, RawCard } from '../engine/types.ts';

self.onmessage = (e: MessageEvent<{ raws: RawCard[]; game: Game; me: number; turns: number; games: number }>) => {
  const { raws, game, me, turns, games } = e.data; raws.forEach(define); let last;
  for (const r of simulate(game, me, { turns, games, seed: 99 })) { last = r; self.postMessage({ done: false, result: r }); } self.postMessage({ done: true, result: last });
};
