// Look-ahead: play many quick games from the current position and see which choice ends up best.
import type { Game } from './types.ts';
import { autoAct, describe, doAction, evaluate, planAttack, planBlocks, rank } from './ai.ts';
import type { Action } from './ai.ts';
import { shuffle, tally, waiting } from './game.ts';
import { canAttack, cloneGame, nameOf, opps } from './state.ts';

/** Forget what the player couldn't know: reshuffle libraries, and swap opponents' hands for random cards. */
export function hideInfo(g: Game, me: number) {
  for (const p of g.players) {
    if (p.id !== me && p.seat !== 'horde' && p.hand.length) {
      const n = p.hand.length;
      const all = [...p.hand, ...p.library];
      shuffle(g, all);
      p.hand = all.slice(0, n);
      p.library = all.slice(n);
      for (const id of p.hand) g.cards[id].zone = 'hand';
      for (const id of p.library) g.cards[id].zone = 'library';
    } else shuffle(g, p.library);
  }
}
/** Play on until `turns` more of my turns have finished. */
export function playOut(g: Game, me: number, turns: number): Game {
  let mine = 0,
    turn = g.turn;
  for (let i = 0; i < 900 && !g.over && !g.players[me].lost; i++) {
    if (g.turn !== turn) {
      turn = g.turn;
      if (g.active === me && ++mine > turns) break;
    }
    if (!autoAct(g)) break;
  }
  return g;
}
/** The options worth comparing at this decision. */
function choices(g: Game, me: number, top: number): Action[] {
  const w = waiting(g);
  if (w?.kind === 'attack') {
    const plan = planAttack(g, me);
    const foes = opps(g, me).sort((a, b) => a.life - b.life);
    const every = g.players[me].battlefield
      .filter((id) => canAttack(g, g.cards[id]))
      .map((id) => ({
        id,
        def: plan.find((p) => p.id === id)?.def ?? { t: 'player' as const, id: foes[0].id },
      }));
    const out: Action[] = [{ a: 'attack', label: 'No attack', ds: [] }];
    if (every.length > plan.length) out.unshift({ a: 'attack', label: 'Attack with everything', ds: every });
    if (plan.length)
      out.unshift({ a: 'attack', label: `Attack with ${tally(plan.map((p) => nameOf(g, p.id)))}`, ds: plan });
    return out;
  }
  if (w?.kind === 'block') {
    const plan = planBlocks(g, me);
    const out: Action[] = [{ a: 'block', label: 'No blocks', bs: [] }];
    if (plan.length)
      out.unshift({
        a: 'block',
        label: plan.map((b) => `${nameOf(g, b.blocker)} blocks ${nameOf(g, b.attacker)}`).join(', '),
        bs: plan,
      });
    return out;
  }
  const acts = rank(g, me)
    .filter((r) => r.action.a !== 'pass' && r.score > 0)
    .slice(0, top - 1)
    .map((r) => r.action);
  return [...acts, { a: 'pass' }];
}
export interface SimRow {
  label: string;
  action: Action;
  score: number;
  err: number;
  n: number;
  life: number;
  dealt: number;
  dead: number;
  won: number;
}
export interface SimResult {
  rows: SimRow[];
  turns: number;
  close: boolean;
  games: number;
}

export function* simulate(
  g0: Game,
  me: number,
  o: { turns?: number; top?: number; games?: number; seed?: number } = {},
): Generator<SimResult> {
  const turns = o.turns ?? 3,
    games = o.games ?? 40;
  const base = cloneGame(g0);
  base.log = [];
  base.quiet = true;
  const acts = choices(base, me, o.top ?? 5);
  // Identical cards are the same choice.
  const seen = new Set<string>();
  const cand = acts.filter((a) => {
    const k = describe(base, a);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const acc = cand.map(() => ({ s: 0, s2: 0, n: 0, life: 0, dealt: 0, dead: 0, won: 0 }));
  const seed = o.seed ?? 12345;
  const result = (): SimResult => {
    const rows = cand
      .map((a, i): SimRow => {
        const c = acc[i],
          m = c.s / Math.max(1, c.n);
        return {
          label: describe(base, a),
          action: a,
          score: m,
          err: Math.sqrt(Math.max(0, c.s2 / Math.max(1, c.n) - m * m) / Math.max(1, c.n)),
          n: c.n,
          life: c.life / Math.max(1, c.n),
          dealt: c.dealt / Math.max(1, c.n),
          dead: c.dead / Math.max(1, c.n),
          won: c.won / Math.max(1, c.n),
        };
      })
      .sort((a, b) => b.score - a.score);
    return {
      rows,
      turns,
      close:
        rows.length > 1 &&
        rows[0].score - rows[1].score <= Math.max(0.5, 1.6 * Math.hypot(rows[0].err, rows[1].err)),
      games: acc.reduce((a, c) => a + c.n, 0),
    };
  };
  for (let k = 0; k < games; k++) {
    for (let i = 0; i < cand.length; i++) {
      const g = cloneGame(base);
      g.rng = (seed + k * 7919) | 0;
      hideInfo(g, me); // same shuffle for every option, so luck cancels out
      const before = g.players[me].dealt;
      if (!doAction(g, me, cand[i]).ok) continue;
      if (cand[i].a !== 'pass')
        while (waiting(g)?.kind === 'prompt' && g.pending!.player === me && autoAct(g));
      playOut(g, me, turns);
      const v = evaluate(g, me);
      const c = acc[i];
      c.s += v;
      c.s2 += v * v;
      c.n++;
      c.life += g.players[me].life;
      c.dealt += g.players[me].dealt - before;
      c.dead += g.players[me].lost ? 1 : 0;
      c.won += g.over && g.winner === me ? 1 : 0;
    }
    if (k % 5 === 4 || k === games - 1) yield result();
  }
}

/** Hard opponents test their options before choosing, using only what they could really know. */
export function smartPick(g: Game): Action | null {
  const w = waiting(g);
  if (!w || !needsThought(g)) return null;
  let last: SimResult | undefined;
  for (const r of simulate(g, w.player, { turns: 1, top: 4, games: 8, seed: g.rng })) last = r;
  // Follow the usual plan unless the test clearly prefers something else.
  return !last || last.close || last.rows.length < 2 ? null : last.rows[0].action;
}
export const needsThought = (g: Game) => {
  const w = waiting(g);
  return !!w && g.skill === 'hard' && g.players[w.player].seat === 'ai' && w.kind !== 'prompt';
};
export function smartAct(g: Game, picked = smartPick(g)): boolean {
  const w = waiting(g);
  if (!w) return false;
  return (!!picked && doAction(g, w.player, picked).ok) || autoAct(g);
}
