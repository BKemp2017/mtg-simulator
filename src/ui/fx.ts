// Works out what just changed on the table, so it can be animated.
import { useRef } from 'react';
import type { Game } from '../engine/types.ts';

export interface Float {
  key: string;
  p: number;
  n: number;
  at: number;
}
export interface Fx {
  arrive: Map<number, { stamp: number; i: number; at: number }>;
  floats: Float[];
  shuffled: Set<number>;
}
interface Snap {
  tick: number;
  field: Set<number>;
  hand: Set<number>;
  life: number[];
  shuffles: number[];
}
const KEEP = 1300;
const snap = (game: Game, tick: number): Snap => ({
  tick,
  field: new Set(game.players.flatMap((player) => player.battlefield)),
  hand: new Set(game.players[0].hand),
  life: game.players.map((player) => (player.seat === 'horde' ? player.library.length : player.life)),
  shuffles: game.players.map((player) => player.shuffles),
});

/** `still` is set for changes that shouldn't animate, such as undo. */
export function useFx(game: Game, tick: number, still: React.RefObject<boolean>): Fx {
  const last = useRef<Snap | null>(null);
  const fx = useRef<Fx>({ arrive: new Map(), floats: [], shuffled: new Set() });
  if (last.current?.tick !== tick) {
    const a = last.current,
      b = snap(game, tick);
    last.current = b;
    const now = Date.now();
    const f = fx.current;
    if (!a || still.current) {
      fx.current = { arrive: new Map(), floats: [], shuffled: new Set() };
      still.current = false;
      return fx.current;
    }
    const arrive = new Map([...f.arrive].filter(([, v]) => now - v.at < KEEP));
    let i = 0;
    for (const id of b.field) if (!a.field.has(id)) arrive.set(id, { stamp: tick, i: i++, at: now });
    i = 0;
    for (const id of b.hand) if (!a.hand.has(id)) arrive.set(id, { stamp: tick, i: i++, at: now });
    const floats = f.floats.filter((x) => now - x.at < KEEP);
    b.life.forEach((n, playerId) => {
      if (n !== a.life[playerId])
        floats.push({ key: `${tick}-${playerId}`, p: playerId, n: n - a.life[playerId], at: now });
    });
    fx.current = {
      arrive,
      floats,
      shuffled: new Set(b.shuffles.flatMap((n, playerId) => (n > a.shuffles[playerId] ? [playerId] : []))),
    };
  }
  return fx.current;
}
