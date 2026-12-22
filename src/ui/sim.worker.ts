import { define } from '../engine/cards.ts';
import { simulate, smartPick } from '../engine/sim.ts';
import type { Game, RawCard } from '../engine/types.ts';

type Ask = { raws: RawCard[]; game: Game } & (
  { think: number } | { think?: undefined; me: number; turns: number; games: number }
);
self.onmessage = (e: MessageEvent<Ask>) => {
  const m = e.data;
  m.raws.forEach(define);
  if (m.think !== undefined) {
    self.postMessage({ think: m.think, action: smartPick(m.game) });
    return;
  }
  let last;
  for (const r of simulate(m.game, m.me, { turns: m.turns, games: m.games, seed: 99 })) {
    last = r;
    self.postMessage({ done: false, result: r });
  }
  self.postMessage({ done: true, result: last });
};
