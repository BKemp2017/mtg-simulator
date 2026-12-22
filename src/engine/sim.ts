// Look-ahead: play many quick games from the current position and see which choice ends up best.
import type { Game } from './types.ts';
import { autoAct, describe, doAction, evaluate, planAttack, planBlocks, rankActions } from './ai.ts';
import type { Action } from './ai.ts';
import { shuffle, listNames, waiting } from './game.ts';
import { canAttack, cloneGame, nameOf, opponents } from './state.ts';

/** Forget what the player couldn't know: reshuffle libraries, and swap opponents' hands for random cards. */
export function hideInfo(game: Game, me: number) {
  for (const player of game.players) {
    if (player.id !== me && player.seat !== 'horde' && player.hand.length) {
      const n = player.hand.length;
      const all = [...player.hand, ...player.library];
      shuffle(game, all);
      player.hand = all.slice(0, n);
      player.library = all.slice(n);
      for (const id of player.hand) game.cards[id].zone = 'hand';
      for (const id of player.library) game.cards[id].zone = 'library';
    } else shuffle(game, player.library);
  }
}
/** Play on until `turns` more of my turns have finished. */
export function playOut(game: Game, me: number, turns: number): Game {
  let mine = 0,
    turn = game.turn;
  for (let i = 0; i < 900 && !game.over && !game.players[me].lost; i++) {
    if (game.turn !== turn) {
      turn = game.turn;
      if (game.active === me && ++mine > turns) break;
    }
    if (!autoAct(game)) break;
  }
  return game;
}
/** The options worth comparing at this decision. */
function choices(game: Game, me: number, top: number): Action[] {
  const w = waiting(game);
  if (w?.kind === 'attack') {
    const plan = planAttack(game, me);
    const foes = opponents(game, me).sort((a, b) => a.life - b.life);
    const every = game.players[me].battlefield
      .filter((id) => canAttack(game, game.cards[id]))
      .map((id) => ({
        id,
        def: plan.find((p) => p.id === id)?.def ?? { kind: 'player' as const, id: foes[0].id },
      }));
    const out: Action[] = [{ type: 'attack', label: 'No attack', attacks: [] }];
    if (every.length > plan.length)
      out.unshift({ type: 'attack', label: 'Attack with everything', attacks: every });
    if (plan.length)
      out.unshift({
        type: 'attack',
        label: `Attack with ${listNames(plan.map((p) => nameOf(game, p.id)))}`,
        attacks: plan,
      });
    return out;
  }
  if (w?.kind === 'block') {
    const plan = planBlocks(game, me);
    const out: Action[] = [{ type: 'block', label: 'No blocks', blocks: [] }];
    if (plan.length)
      out.unshift({
        type: 'block',
        label: plan.map((b) => `${nameOf(game, b.blocker)} blocks ${nameOf(game, b.attacker)}`).join(', '),
        blocks: plan,
      });
    return out;
  }
  const acts = rankActions(game, me)
    .filter((choice) => choice.action.type !== 'pass' && choice.score > 0)
    .slice(0, top - 1)
    .map((choice) => choice.action);
  return [...acts, { type: 'pass' }];
}
export interface SimRow {
  label: string;
  action: Action;
  score: number;
  error: number;
  games: number;
  life: number;
  dealt: number;
  lost: number;
  won: number;
}
export interface SimResult {
  rows: SimRow[];
  turns: number;
  close: boolean;
  games: number;
}

export function* simulate(
  game: Game,
  me: number,
  o: { turns?: number; top?: number; games?: number; seed?: number } = {},
): Generator<SimResult> {
  const turns = o.turns ?? 3,
    games = o.games ?? 40;
  const base = cloneGame(game);
  base.log = [];
  base.quiet = true;
  const acts = choices(base, me, o.top ?? 5);
  // Identical cards are the same choice.
  const seen = new Set<string>();
  const cand = acts.filter((action) => {
    const k = describe(base, action);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const acc = cand.map(() => ({ s: 0, s2: 0, n: 0, life: 0, dealt: 0, dead: 0, won: 0 }));
  const seed = o.seed ?? 12345;
  const result = (): SimResult => {
    const rows = cand
      .map((action, i): SimRow => {
        const c = acc[i],
          m = c.s / Math.max(1, c.n);
        return {
          label: describe(base, action),
          action,
          score: m,
          error: Math.sqrt(Math.max(0, c.s2 / Math.max(1, c.n) - m * m) / Math.max(1, c.n)),
          games: c.n,
          life: c.life / Math.max(1, c.n),
          dealt: c.dealt / Math.max(1, c.n),
          lost: c.dead / Math.max(1, c.n),
          won: c.won / Math.max(1, c.n),
        };
      })
      .sort((a, b) => b.score - a.score);
    return {
      rows,
      turns,
      close:
        rows.length > 1 &&
        rows[0].score - rows[1].score <= Math.max(0.5, 1.6 * Math.hypot(rows[0].error, rows[1].error)),
      games: acc.reduce((a, c) => a + c.n, 0),
    };
  };
  for (let k = 0; k < games; k++) {
    for (let i = 0; i < cand.length; i++) {
      const state = cloneGame(base);
      state.rng = (seed + k * 7919) | 0;
      hideInfo(state, me); // same shuffle for every option, so luck cancels out
      const before = state.players[me].damageDealt;
      if (!doAction(state, me, cand[i]).ok) continue;
      if (cand[i].type !== 'pass')
        while (waiting(state)?.kind === 'prompt' && state.pending!.player === me && autoAct(state));
      playOut(state, me, turns);
      const v = evaluate(state, me);
      const c = acc[i];
      c.s += v;
      c.s2 += v * v;
      c.n++;
      c.life += state.players[me].life;
      c.dealt += state.players[me].damageDealt - before;
      c.dead += state.players[me].lost ? 1 : 0;
      c.won += state.over && state.winner === me ? 1 : 0;
    }
    if (k % 5 === 4 || k === games - 1) yield result();
  }
}

/** Hard opponents test their options before choosing, using only what they could really know. */
export function smartPick(game: Game): Action | null {
  const w = waiting(game);
  if (!w || !needsThought(game)) return null;
  let last: SimResult | undefined;
  for (const r of simulate(game, w.player, { turns: 1, top: 4, games: 8, seed: game.rng })) last = r;
  // Follow the usual plan unless the test clearly prefers something else.
  return !last || last.close || last.rows.length < 2 ? null : last.rows[0].action;
}
export const needsThought = (game: Game) => {
  const w = waiting(game);
  return !!w && game.skill === 'hard' && game.players[w.player].seat === 'ai' && w.kind !== 'prompt';
};
export function smartAct(game: Game, picked = smartPick(game)): boolean {
  const w = waiting(game);
  if (!w) return false;
  return (!!picked && doAction(game, w.player, picked).ok) || autoAct(game);
}
