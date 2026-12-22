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
      const count = player.hand.length;
      const all = [...player.hand, ...player.library];
      shuffle(game, all);
      player.hand = all.slice(0, count);
      player.library = all.slice(count);
      for (const id of player.hand) game.cards[id].zone = 'hand';
      for (const id of player.library) game.cards[id].zone = 'library';
    } else shuffle(game, player.library);
  }
}
const MAX_DECISIONS = 900;

/** Play on until `turns` more of my turns have finished. */
export function playOut(game: Game, me: number, turns: number): Game {
  let myTurns = 0;
  let { turn } = game;
  for (let i = 0; i < MAX_DECISIONS && !game.over && !game.players[me].lost; i++) {
    if (game.turn !== turn) {
      turn = game.turn;
      if (game.active === me && ++myTurns > turns) break;
    }
    if (!autoAct(game)) break;
  }
  return game;
}

/** The options worth comparing at this decision. The usual plan comes first. */
function choices(game: Game, me: number, most: number): Action[] {
  switch (waiting(game)?.kind) {
    case 'attack':
      return attackChoices(game, me);
    case 'block':
      return blockChoices(game, me);
  }
  const worthDoing = rankActions(game, me)
    .filter(({ action, score }) => action.type !== 'pass' && score > 0)
    .slice(0, most - 1);
  return [...worthDoing.map(({ action }) => action), { type: 'pass' }];
}

function attackChoices(game: Game, me: number): Action[] {
  const plan = planAttack(game, me);
  const weakest = opponents(game, me).sort((a, b) => a.life - b.life)[0];
  const everyone = game.players[me].battlefield
    .filter((id) => canAttack(game, game.cards[id]))
    .map((id) => ({
      id,
      def: plan.find((attack) => attack.id === id)?.def ?? { kind: 'player' as const, id: weakest.id },
    }));
  const names = listNames(plan.map((attack) => nameOf(game, attack.id)));
  const options: Action[] = [];
  if (plan.length) options.push({ type: 'attack', label: `Attack with ${names}`, attacks: plan });
  if (everyone.length > plan.length)
    options.push({ type: 'attack', label: 'Attack with everything', attacks: everyone });
  return [...options, { type: 'attack', label: 'No attack', attacks: [] }];
}

function blockChoices(game: Game, me: number): Action[] {
  const plan = planBlocks(game, me);
  const label = plan
    .map((block) => `${nameOf(game, block.blocker)} blocks ${nameOf(game, block.attacker)}`)
    .join(', ');
  const noBlocks: Action = { type: 'block', label: 'No blocks', blocks: [] };
  return plan.length ? [{ type: 'block', label, blocks: plan }, noBlocks] : [noBlocks];
}

/** How one option did, averaged over its games. */
export interface SimRow {
  label: string;
  action: Action;
  score: number;
  /** How far off the score could be. More games make it smaller. */
  error: number;
  games: number;
  life: number;
  dealt: number;
  /** The share of games lost and won, from 0 to 1. */
  lost: number;
  won: number;
  /** How many turns of the game were played, on average. Fewer means someone won sooner. */
  length: number;
}
export interface SimResult {
  rows: SimRow[];
  turns: number;
  /** The best two options are too close to call. */
  close: boolean;
  games: number;
}

interface SimOptions {
  turns?: number;
  /** How many options to compare. */
  top?: number;
  games?: number;
  seed?: number;
  /** Compare exactly these, instead of the usual options. */
  only?: Action[];
  /** Extra score for each turn sooner that a game is won. */
  speedBonus?: number;
}

/** Running totals for one option. */
class Tally {
  games = 0;
  score = 0;
  scoreSquared = 0;
  life = 0;
  dealt = 0;
  lost = 0;
  won = 0;
  length = 0;

  add(game: Game, me: number, start: Game, speedBonus: number) {
    const length = game.turn - start.turn;
    const hasWon = game.over && game.winner === me;
    const score = evaluate(game, me) - (hasWon ? length * speedBonus : 0);
    const player = game.players[me];
    this.games++;
    this.score += score;
    this.scoreSquared += score * score;
    this.life += player.life;
    this.dealt += player.damageDealt - start.players[me].damageDealt;
    this.lost += player.lost ? 1 : 0;
    this.won += hasWon ? 1 : 0;
    this.length += length;
  }

  summary(label: string, action: Action): SimRow {
    const games = Math.max(1, this.games);
    const score = this.score / games;
    const variance = Math.max(0, this.scoreSquared / games - score * score);
    return {
      label,
      action,
      score,
      error: Math.sqrt(variance / games),
      games: this.games,
      life: this.life / games,
      dealt: this.dealt / games,
      lost: this.lost / games,
      won: this.won / games,
      length: this.length / games,
    };
  }
}

/** Plays every option the same number of times, reporting results as they come in. */
export function* simulate(game: Game, me: number, options: SimOptions = {}): Generator<SimResult> {
  const { turns = 3, games = 40, top = 5, seed = 12345, only, speedBonus = 0 } = options;
  const start = cloneGame(game);
  start.log = [];
  start.quiet = true;
  // Two copies of the same card are the same choice.
  const byLabel = new Map<string, Action>();
  for (const action of only ?? choices(start, me, top)) {
    const label = describe(start, action);
    if (!byLabel.has(label)) byLabel.set(label, action);
  }
  const candidates = [...byLabel].map(([label, action]) => ({ label, action, tally: new Tally() }));

  for (let round = 0; round < games; round++) {
    for (const { action, tally } of candidates) {
      const trial = cloneGame(start);
      trial.rng = (seed + round * 7919) | 0;
      hideInfo(trial, me); // same shuffle for every option, so luck cancels out
      if (!doAction(trial, me, action).ok) continue;
      if (action.type !== 'pass') finishChoices(trial, me);
      playOut(trial, me, turns);
      tally.add(trial, me, start, speedBonus);
    }
    const isLast = round === games - 1;
    if (round % 5 === 4 || isLast) yield summarize(candidates, turns);
  }
}

/** Answers any questions the action raised, such as what to target. */
function finishChoices(game: Game, me: number) {
  while (game.pending?.player === me && waiting(game)?.kind === 'prompt') if (!autoAct(game)) break;
}

function summarize(candidates: { label: string; action: Action; tally: Tally }[], turns: number): SimResult {
  const rows = candidates
    .map(({ label, action, tally }) => tally.summary(label, action))
    .sort((a, b) => b.score - a.score);
  const [best, second] = rows;
  const close =
    !!second && best.score - second.score <= Math.max(0.5, 1.6 * Math.hypot(best.error, second.error));
  return { rows, turns, close, games: rows.reduce((total, row) => total + row.games, 0) };
}

export function needsThought(game: Game): boolean {
  const decision = waiting(game);
  if (!decision || decision.kind === 'prompt') return false;
  return game.skill === 'hard' && game.players[decision.player].seat === 'ai';
}

/** Hard opponents test their options before choosing, using only what they could really know. */
export function smartPick(game: Game): Action | null {
  const decision = waiting(game);
  if (!decision || !needsThought(game)) return null;
  const results = [...simulate(game, decision.player, { turns: 1, top: 4, games: 8, seed: game.rng })];
  const final = results.at(-1);
  // Follow the usual plan unless the test clearly prefers something else.
  return !final || final.close || final.rows.length < 2 ? null : final.rows[0].action;
}

export function smartAct(game: Game, picked = smartPick(game)): boolean {
  const decision = waiting(game);
  if (!decision) return false;
  return (!!picked && doAction(game, decision.player, picked).ok) || autoAct(game);
}
