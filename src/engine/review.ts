// The review after a game. While you play, this notes the moments where the coach would have done
// something else. Afterwards the look-ahead checks those moments, so you only hear about real ones.
import { getDef } from './cards.ts';
import type { Action } from './ai.ts';
import { describe, pickAnswer, planAttack, planBlocks, rankActions } from './ai.ts';
import { endMainPhase, listNames, waiting, wayToPlay } from './game.ts';
import { isFromHand } from './ai/prompts.ts';
import type { Discard } from './ai/worth.ts';
import { rankDiscards } from './ai/worth.ts';
import { choiceHint, whyDiscard, whyKeep } from './coach/choices.ts';
import { explainAttack, explainBlocks } from './coach/fights.ts';
import { explainPlay } from './coach/plays.ts';
import { nick, whatItDoes } from './coach/summary.ts';
import { manaAvailable } from './mana.ts';
import { simulate } from './sim.ts';
import {
  attackers,
  canBlock,
  cloneGame,
  countLands,
  hasKeyword,
  isType,
  nameOf,
  permanents,
  statsOf,
  sum,
} from './state.ts';
import type { Game } from './types.ts';

type MomentKind =
  'mulligan' | 'discard' | 'land' | 'mana' | 'choice' | 'lethal' | 'attack' | 'risky' | 'block';

export interface Moment {
  id: number;
  turn: number;
  kind: MomentKind;
  /** What happened: "You ended your turn with 4 mana unspent." */
  happened: string;
  /** What to do instead: "Cast Dragon Mage." */
  instead: string;
  why: string;
  /** A rough guess at how much it mattered, for choosing which moments to check. */
  weight: number;
  /** For the look-ahead: the game just before, and the two moves to compare. Lost when a game is resumed. */
  test?: { position: Game; yours: Action; better: Action };
}

/** How things stood as one of your turns ended. */
interface TurnNote {
  turn: number;
  life: number;
  damage: number;
  unspent: number;
  missedLand: boolean;
}

/** A spell the coach wanted you to cast earlier this turn. */
interface Wish {
  id: number;
  label: string;
  why: string;
  score: number;
  position: Game;
  better: Action;
  /** What you did instead. */
  yours: Action | null;
}

export interface GameRecord {
  moments: Moment[];
  turns: TurnNote[];
  wish: Wish | null;
}
export const newRecord = (): GameRecord => ({ moments: [], turns: [], wish: null });

/** Saved games are small, so they keep the notes but not the positions. */
export const withoutPositions = ({ moments, turns }: GameRecord): GameRecord => ({
  moments: moments.map(({ test: _test, ...moment }) => moment),
  turns,
  wish: null,
});

type NewMoment = Omit<Moment, 'id' | 'turn'>;

/** One decision of yours: the game before it, the game after it, and the move if it was combat. */
interface Move {
  before: Game;
  after: Game;
  me: number;
  combat?: Action;
}

/** Call this after every move you make. It returns a new record and leaves the old one alone. */
export function noteMove(record: GameRecord, move: Move): GameRecord {
  const { before, after, me } = move;
  const decision = waiting(before);
  if (decision?.player !== me) return record;
  if (after.over && after.winner === me) return record; // nothing to improve about the winning move
  const add = (to: GameRecord, moments: (NewMoment | null)[]): GameRecord => ({
    ...to,
    moments: [
      ...to.moments,
      ...moments
        .filter((moment) => moment !== null)
        .map((moment, i) => ({ ...moment, id: to.moments.length + i, turn: before.turn })),
    ],
  });
  switch (decision.kind) {
    case 'prompt':
      return add(record, [noteMulligan(move), noteDiscard(move)]);
    case 'attack':
      return add(record, [noteAttack(before, me, move.combat)]);
    case 'block':
      return add(record, [noteBlocks(before, me, move.combat)]);
    case 'main': {
      const wish = updateWish(record.wish, move);
      if (!turnEnded(before, after, me)) return { ...record, wish };
      const missedLand = noteLand(move);
      return add(
        {
          ...record,
          wish: null,
          turns: [
            ...record.turns,
            {
              turn: before.turn,
              life: before.players[me].life,
              damage: before.players[me].damageDealt,
              unspent: manaAvailable(before, me),
              missedLand: missedLand !== null,
            },
          ],
        },
        [skippedAttack(before, me), missedLand, noteUnspentMana(move) ?? noteWish(wish, move)],
      );
    }
  }
}

const turnEnded = (before: Game, after: Game, me: number) =>
  after.over || after.turn !== before.turn || after.active !== me || ['end', 'cleanup'].includes(after.phase);

// ---- Opening hand ----

function noteMulligan({ before, after, me }: Move): NewMoment | null {
  const { pending } = before;
  if (pending?.kind !== 'mulligan') return null;
  const { hand, mulligans } = before.players[me];
  const kept = after.players[me].mulligans === mulligans;
  if (!kept || pickAnswer(before, pending).yes) return null;
  const lands = hand.filter((id) => isType(before.cards[id], 'Land')).length;
  return {
    kind: 'mulligan',
    happened: `You kept an opening hand with ${lands} land${lands === 1 ? '' : 's'}.`,
    instead: 'Take the mulligan.',
    why: choiceHint(before, me, pending).why,
    weight: 7,
  };
}

// ---- Discards ----

/** Letting go of something this much better than what you kept is worth a word. */
const TOO_GOOD_TO_DISCARD = 3;

/** You gave up a card that was worth a lot more than another one you held. */
function noteDiscard({ before, after, me }: Move): NewMoment | null {
  const { pending } = before;
  if (!pending || pending.intent !== 'lose' || !isFromHand(before, pending) || !pending.min) return null;
  const ids = pending.options!.map(({ id }) => id);
  const ranked = rankDiscards(before, me, ids, pending.op === 'connive');
  const gone = ranked.filter(({ id }) => !after.players[me].hand.includes(id));
  const coach = ranked.slice(0, pending.min);
  if (gone.length !== coach.length) return null;
  const [mistake] = gone.sort((a, b) => b.loss - a.loss);
  const [instead] = coach.filter(({ id }) => !gone.some((other) => other.id === id));
  if (!mistake || !instead) return null;
  const gap = mistake.loss - instead.loss;
  if (gap < TOO_GOOD_TO_DISCARD) return null;
  const [lost, better] = [mistake, instead].map(({ id }) => nick(before, id));
  // Only what sets this discard apart from yours: "+1/+1 counter" isn't a reason if both would give one.
  const shared = mistake.gains.map(({ text }) => text);
  const apart = { ...instead, gains: instead.gains.filter(({ text }) => !shared.includes(text)) };
  const asAnswer = (cards: Discard[], label: string): Action => ({
    type: 'answer',
    label,
    targets: cards.map(({ id }) => ({ kind: 'card', id })),
  });
  return {
    kind: 'discard',
    happened: `You discarded ${lost}${ids.length > 1 ? `, out of ${ids.length} cards` : ''}.`,
    instead: `Discard ${better}.`,
    why: `${lost} is one to hold on to: ${whyKeep(before, me, mistake.id)}. As for ${better}: ${uncapitalize(whyDiscard(apart, ids.length))}`,
    weight: gap,
    test: {
      position: before,
      yours: asAnswer(gone, `Discard ${lost}`),
      better: asAnswer(coach, `Discard ${better}`),
    },
  };
}
const uncapitalize = (text: string) => text.replace(/^\w/, (letter) => letter.toLowerCase());

// ---- Lands and mana ----

const PASS: Action = { type: 'pass' };
/** After this many lands, one more rarely matters. */
const ENOUGH_LANDS = 7;

function noteLand({ before, me }: Move): NewMoment | null {
  const lands = countLands(before, me);
  // The land side of a two-sided card is often worth keeping as a spell.
  const best = rankActions(before, me).find(({ action }) => action.type === 'land' && action.face === 0);
  if (!best || lands >= ENOUGH_LANDS) return null;
  return {
    kind: 'land',
    happened: 'You ended your turn without playing a land.',
    instead: `${describe(before, best.action)}.`,
    why: explainPlay(before, me, best.action).join(' '),
    weight: 12 - lands,
    test: { position: before, yours: PASS, better: best.action },
  };
}

/** Holding up an instant is a real plan, so those don't count as wasted mana. */
function canWait(game: Game, action: Action): boolean {
  if (action.type !== 'cast') return false;
  const { types, script } = getDef(game.cards[action.id].def).faces[action.face];
  return types.includes('Instant') || script.keywords.includes('flash');
}
/** Plays rated lower than this don't change much. */
const WORTH_MENTIONING = 4;

const bestSpell = (game: Game, me: number) =>
  rankActions(game, me).find(
    ({ action, score }) =>
      (action.type === 'cast' || action.type === 'use') &&
      score >= WORTH_MENTIONING &&
      !canWait(game, action),
  );

function noteUnspentMana({ before, me }: Move): NewMoment | null {
  const best = bestSpell(before, me);
  if (!best) return null;
  const mana = manaAvailable(before, me);
  return {
    kind: 'mana',
    happened: `You ended your turn with ${mana} mana unspent.`,
    instead: `${describe(before, best.action)}.`,
    why: explainPlay(before, me, best.action).slice(0, 3).join(' '),
    weight: best.score,
    test: { position: before, yours: PASS, better: best.action },
  };
}

/** Remembers the best spell you could have cast this turn, and what you did at that point. */
function updateWish(wish: Wish | null, { before, after, me }: Move): Wish | null {
  const best = bestSpell(before, me);
  if (!best || best.action.type !== 'cast' || (wish && wish.score >= best.score)) return wish;
  const { action, score } = best;
  const why = explainPlay(before, me, action).slice(0, 3).join(' ');
  const stillHeld = (id: number) => after.cards[id]?.zone === before.cards[id].zone;
  const used = rankActions(before, me).find(({ action }) => action.type === 'cast' && !stillHeld(action.id));
  return {
    id: action.id,
    label: describe(before, action),
    why,
    score,
    position: before,
    better: action,
    yours: used?.action ?? null,
  };
}

/** You spent your mana, but on something weaker. */
function noteWish(wish: Wish | null, { before, me }: Move): NewMoment | null {
  if (!wish?.yours || wish.yours.type !== 'cast') return null;
  if (!wayToPlay(before, me, before.cards[wish.id])) return null;
  const yours = rankActions(wish.position, me).find(
    ({ action }) => action.type === 'cast' && action.id === (wish.yours as { id: number }).id,
  );
  const gap = wish.score - (yours?.score ?? 0);
  if (gap < WORTH_MENTIONING) return null;
  return {
    kind: 'choice',
    happened: `You cast ${nameOf(wish.position, wish.yours.id)} with your mana.`,
    instead: `${wish.label} first.`,
    why: `${wish.why} ${nick(wish.position, wish.yours.id)} could wait: ${uncapitalize(whatItDoes(wish.position, wish.position.cards[wish.yours.id], 1)) || 'it changes less right away.'}`,
    weight: gap,
    test: { position: wish.position, yours: wish.yours, better: wish.better },
  };
}

// ---- Combat ----

type Attacks = Extract<Action, { type: 'attack' }>['attacks'];
const attackWith = (attacks: Attacks, label: string): Action => ({ type: 'attack', label, attacks });
/** Long lists are hard to read, so only the first few names are shown. */
function names(game: Game, ids: number[]): string {
  const all = listNames(ids.map((id) => nameOf(game, id)));
  const different = [...new Set(ids.map((id) => nameOf(game, id)))];
  if (different.length <= 4) return all;
  const shown = ids.filter((id) => different.indexOf(nameOf(game, id)) < 3);
  return `${listNames(shown.map((id) => nameOf(game, id)))} and ${ids.length - shown.length} more`;
}
const powerOf = (game: Game, id: number) => Math.max(0, statsOf(game, game.cards[id]).power);

/** Ending the turn straight from the first main phase skips combat. */
function skippedAttack(before: Game, me: number): NewMoment | null {
  if (before.phase !== 'main1') return null;
  const position = cloneGame(before);
  position.quiet = true;
  endMainPhase(position);
  const decision = waiting(position);
  return decision?.kind === 'attack' && decision.player === me ? noteAttack(position, me) : null;
}

function noteAttack(game: Game, me: number, move?: Action): NewMoment | null {
  const chosen = move?.type === 'attack' ? move.attacks : [];
  const plan = planAttack(game, me);
  const ids = chosen.map(({ id }) => id);
  const missed = plan.filter(({ id }) => !ids.includes(id));
  const test = {
    position: game,
    yours: attackWith(chosen, 'Your attack'),
    better: attackWith(
      plan.map(({ id, def }) => ({ id, def })),
      'The coach’s attack',
    ),
  };
  const target = plan[0]?.def;
  if (target?.kind === 'player' && plan[0].why.startsWith('This is lethal')) {
    const { life, name } = game.players[target.id];
    if (unblockedDamage(game, target.id, plan) >= life && unblockedDamage(game, target.id, chosen) < life)
      return {
        kind: 'lethal',
        happened: `You could have knocked out ${name} this turn.`,
        instead: `Attack ${name} with ${names(
          game,
          plan.map(({ id }) => id),
        )}.`,
        why: `They had ${life} life and couldn't block enough of it.`,
        weight: 100,
        test,
      };
  }
  const damage = sum(missed, ({ id }) => powerOf(game, id));
  if (damage >= 3)
    return {
      kind: 'attack',
      happened: `You left ${names(
        game,
        missed.map(({ id }) => id),
      )} out of the attack.`,
      instead: `Attack with ${names(
        game,
        plan.map(({ id }) => id),
      )}.`,
      why: explainAttack(game, me, plan).why,
      weight: damage * 1.2,
      test,
    };
  const risky = ids.filter((id) => !plan.some((attack) => attack.id === id) && couldLose(game, id));
  if (!risky.length) return null;
  return {
    kind: 'risky',
    happened: `You attacked with ${names(game, risky)} into creatures that could block and kill it.`,
    instead: plan.length
      ? `Attack with only ${names(
          game,
          plan.map(({ id }) => id),
        )}.`
      : 'Stay home that turn.',
    why: `${explainAttack(game, me, plan)
      .others.map(({ label, why }) => `${label.replace(' stays home', '')}: ${why}.`)
      .slice(0, 2)
      .join(' ')} A creature you keep can block now and attack later, when the way is clear.`.trim(),
    weight: sum(risky, (id) => powerOf(game, id)) + 2,
    test,
  };
}

function unblockedDamage(game: Game, rival: number, attacks: Attacks): number {
  const blockers = permanents(game).filter(
    (card) => card.controller === rival && isType(card, 'Creature') && !card.tapped,
  );
  const open = attacks.filter(
    ({ id, def }) =>
      def.kind === 'player' &&
      def.id === rival &&
      !blockers.some((blocker) => canBlock(game, blocker, game.cards[id])),
  );
  return sum(open, ({ id }) => powerOf(game, id));
}

/** Could an untapped creature block this one and kill it? */
function couldLose(game: Game, id: number): boolean {
  const card = game.cards[id];
  if (hasKeyword(game, card, 'indestructible')) return false;
  const { toughness } = statsOf(game, card);
  return permanents(game).some(
    (blocker) =>
      blocker.controller !== card.controller &&
      isType(blocker, 'Creature') &&
      !blocker.tapped &&
      canBlock(game, blocker, card) &&
      (powerOf(game, blocker.id) >= toughness || hasKeyword(game, blocker, 'deathtouch')),
  );
}

function noteBlocks(game: Game, me: number, move?: Action): NewMoment | null {
  const chosen = move?.type === 'block' ? move.blocks : [];
  const plan = planBlocks(game, me);
  const missed = plan.filter(({ attacker }) => !chosen.some((block) => block.attacker === attacker));
  if (!missed.length) return null;
  const incoming = sum(attackers(game), ({ id }) => powerOf(game, id));
  const isDeadly = incoming >= game.players[me].life;
  const blocks = plan.map(
    ({ blocker, attacker }) => `${nameOf(game, attacker)} with ${nameOf(game, blocker)}`,
  );
  return {
    kind: 'block',
    happened: `You let ${names(
      game,
      missed.map(({ attacker }) => attacker),
    )} through unblocked.`,
    instead: `Block ${blocks.join(', and ')}.`,
    why: explainBlocks(game, me, plan).why,
    weight: sum(missed, ({ attacker }) => powerOf(game, attacker)) + (isDeadly ? 30 : 0),
    test: {
      position: game,
      yours: { type: 'block', label: 'Your blocks', blocks: chosen },
      better: { type: 'block', label: 'The coach’s blocks', blocks: plan },
    },
  };
}

// ---- After the game ----

/** What the look-ahead made of one moment. */
export interface Check {
  verdict: 'better' | 'same' | 'yoursWasBetter';
  /** Averages for the coach's move minus yours. Percentages go from 0 to 100. */
  damage: number;
  life: number;
  wins: number;
  /** How many turns earlier the game ended. */
  sooner: number;
  games: number;
}

/** Enough games to tell a real difference from luck. */
const GAMES = 40;
/** Winning a turn sooner is worth about as much as a good creature. */
const SPEED_BONUS = 4;

/** Null if the two moves couldn't both be played out. */
export function checkMoment(
  position: Game,
  me: number,
  yours: Action,
  better: Action,
  seed: number,
): Check | null {
  const turns = position.mode === 'pod' ? 2 : 3;
  const result = [
    ...simulate(position, me, { turns, games: GAMES, seed, only: [yours, better], speedBonus: SPEED_BONUS }),
  ].at(-1);
  const mine = result?.rows.find((row) => row.action === yours);
  const theirs = result?.rows.find((row) => row.action === better);
  if (!result || !mine?.games || !theirs?.games) return null;
  let verdict: Check['verdict'] = theirs.score > mine.score ? 'better' : 'yoursWasBetter';
  if (result.close) verdict = 'same';
  return {
    verdict,
    damage: theirs.dealt - mine.dealt,
    life: theirs.life - mine.life,
    wins: 100 * (theirs.won - mine.won),
    sooner: theirs.won > 0.5 ? (mine.length - theirs.length) / position.players.length : 0,
    games: theirs.games,
  };
}

/** The moments worth checking, biggest first. Limited per turn and per kind, so tips don't repeat. */
export function momentsToCheck({ moments }: GameRecord, most: number): Moment[] {
  const turnsSeen = new Set<number>();
  const ofKind = new Map<MomentKind, number>();
  return [...moments]
    .sort((a, b) => b.weight - a.weight)
    .filter(({ turn, kind }) => {
      const already = ofKind.get(kind) ?? 0;
      if (turnsSeen.has(turn) || already >= (kind === 'lethal' ? 1 : 2)) return false;
      turnsSeen.add(turn);
      ofKind.set(kind, already + 1);
      return true;
    })
    .slice(0, most);
}

export interface Summary {
  /** Turns you took, not counting everyone else's. */
  turns: number;
  damage: number;
  missedLands: number[];
  unspent: number;
  /** The worst stretch between two of your turns. */
  worst: { from: number; to: number; lost: number } | null;
}

export function summarize({ turns }: GameRecord, game: Game, me: number): Summary {
  const missedLands = turns.filter((note) => note.missedLand).map((note) => note.turn);
  const unspent = sum(turns, (note) => note.unspent);
  const endedOnMyTurn = game.over && game.active === me && turns.at(-1)?.turn !== game.turn;
  let worst: Summary['worst'] = null;
  const lifeAtTheEnd = { turn: game.turn, life: Math.max(0, game.players[me].life) };
  [...turns, lifeAtTheEnd].forEach((note, i, all) => {
    const lost = i ? all[i - 1].life - note.life : 0;
    if (lost >= 8 && lost > (worst?.lost ?? 0)) worst = { from: all[i - 1].turn, to: note.turn, lost };
  });
  return {
    turns: turns.length + (endedOnMyTurn ? 1 : 0),
    damage: game.players[me].damageDealt,
    missedLands,
    unspent,
    worst,
  };
}

/** One-line reminders, for things that happened more than once. */
export function habitsToBuild(moments: Moment[]): string[] {
  const count = (...kinds: MomentKind[]) => moments.filter(({ kind }) => kinds.includes(kind)).length;
  const habits: string[] = [];
  if (count('land') >= 2)
    habits.push('Before you end your turn, check: have I played a land? It is the easiest habit to build.');
  if (count('mana') >= 2)
    habits.push('Look at your open mana before you end your turn, and ask what else it could buy.');
  if (count('attack', 'lethal') >= 2)
    habits.push('Attack more often. If nothing can block a creature, it should usually be attacking.');
  if (count('risky') >= 2)
    habits.push('Before you attack, look at each untapped creature across the table that could block.');
  if (count('discard') >= 2)
    habits.push(
      'Before you discard, ask of each card: how soon could I cast it, and could it win me the game?',
    );
  if (count('block') >= 2)
    habits.push('Block when your creature survives or trades up. Your life total is not free.');
  return habits.slice(0, 2);
}
