import { expect } from 'vitest';
import { autoAct } from '../src/engine/ai.ts';
import { answer, declareAttack, make, move, newGame, next, pump, waiting } from '../src/engine/game.ts';
import type { Game, Mode, RawCard } from '../src/engine/types.ts';
import { define } from '../src/engine/cards.ts';
let k = 0;
/** Small made-up cards keep the rules tests independent of any card database. */
export function card(
  name: string,
  type_line: string,
  o: Partial<RawCard> & { cost?: string; pt?: string; text?: string } = {},
): string {
  const [power, toughness] = o.pt?.split('/') ?? [];
  const mana_cost = o.cost ?? '';
  const color_identity =
    o.color_identity ??
    ['W', 'U', 'B', 'R', 'G'].filter((c) => `${mana_cost}${o.text ?? ''}`.includes(`{${c}}`));
  return define({
    id: `t${++k}`,
    name,
    type_line,
    mana_cost,
    oracle_text: o.text ?? '',
    power,
    toughness,
    cmc: [...mana_cost.matchAll(/\{([^}]+)\}/g)].reduce(
      (a, m) => a + (/^\d+$/.test(m[1]) ? +m[1] : m[1] === 'X' ? 0 : 1),
      0,
    ),
    color_identity,
    legalities: { commander: 'legal' },
    ...o,
  }).id;
}
export const land = (n: string, c: string) => card(n, `Basic Land — ${n}`, { text: `({T}: Add {${c}}.)` });

export const mountain = land('Mountain', 'R'),
  plains = land('Plains', 'W'),
  island = land('Island', 'U');
export const cmd = card('Test Captain', 'Legendary Creature — Human', { cost: '{1}{R}', pt: '3/3' });
export const bear = card('Bear', 'Creature — Bear', { cost: '{1}{R}', pt: '2/2' });
export const filler = card('Filler', 'Artifact', { cost: '{9}' });

/** Two players, empty hands, player 0 in their first main phase. */
export function game(other: 'ai' | 'dummy' | 'human' = 'ai', mode: Mode = 'duel'): Game {
  const seat = (name: string, s: 'human' | 'ai' | 'dummy') => ({
    name,
    seat: s,
    commanders: s === 'dummy' ? [] : [cmd],
    cards: s === 'dummy' ? [] : Array(40).fill(filler),
  });
  const g = newGame({ mode, seats: [seat('Me', 'human'), seat('Them', other)], seed: 7 });
  while (g.pending?.kind === 'mulligan') answer(g, { yes: true });
  g.asked = [];
  for (const p of g.players) {
    for (const id of p.hand.slice()) move(g, id, 'library');
  }
  expect(g.phase).toBe('main1');
  return g;
}
export const put = (g: Game, def: string, p = 0, sick = false) => {
  const c = make(g, def, p, 'gone');
  c.zone = 'stack';
  move(g, c.id, 'battlefield', { ctrl: p });
  c.sick = sick;
  if (!g.pending) pump(g);
  return c;
};
export const hand = (g: Game, def: string, p = 0) => {
  const c = make(g, def, p, 'hand');
  g.players[p].hand.push(c.id);
  return c;
};
export const lands = (g: Game, n: number, def = mountain, p = 0) => {
  for (let i = 0; i < n; i++) put(g, def, p);
};
export const swing = (g: Game, ids: number[]) => {
  next(g);
  declareAttack(
    g,
    ids.map((id) => ({ id, def: { t: 'player', id: 1 } })),
  );
};
export const settle = (g: Game) => {
  for (
    let i = 0;
    i < 50 && waiting(g) && (waiting(g)!.kind === 'prompt' || waiting(g)!.kind === 'block');
    i++
  )
    autoAct(g);
};
