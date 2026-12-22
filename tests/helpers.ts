// Made-up cards and shortcuts for setting up a game in tests.
import { expect } from 'vitest';
import { autoAct } from '../src/engine/ai.ts';
import {
  answer,
  declareAttack,
  createCard,
  move,
  newGame,
  endMainPhase,
  pump,
  waiting,
} from '../src/engine/game.ts';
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
  const game = newGame({ mode, seats: [seat('Me', 'human'), seat('Them', other)], seed: 7 });
  while (game.pending?.kind === 'mulligan') answer(game, { yes: true });
  game.asked = [];
  for (const player of game.players) {
    for (const id of player.hand.slice()) move(game, id, 'library');
  }
  expect(game.phase).toBe('main1');
  return game;
}
export const put = (game: Game, def: string, playerId = 0, sick = false) => {
  const card = createCard(game, def, playerId, 'gone');
  card.zone = 'stack';
  move(game, card.id, 'battlefield', { controller: playerId });
  card.summoningSick = sick;
  if (!game.pending) pump(game);
  return card;
};
export const hand = (game: Game, def: string, playerId = 0) => {
  const card = createCard(game, def, playerId, 'hand');
  game.players[playerId].hand.push(card.id);
  return card;
};
export const lands = (game: Game, n: number, def = mountain, playerId = 0) => {
  for (let i = 0; i < n; i++) put(game, def, playerId);
};
export const swing = (game: Game, ids: number[]) => {
  endMainPhase(game);
  declareAttack(
    game,
    ids.map((id) => ({ id, def: { kind: 'player', id: 1 } })),
  );
};
export const settle = (game: Game) => {
  for (
    let i = 0;
    i < 50 && waiting(game) && (waiting(game)!.kind === 'prompt' || waiting(game)!.kind === 'block');
    i++
  )
    autoAct(game);
};
