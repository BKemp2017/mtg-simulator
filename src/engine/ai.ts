// One policy for everyone: AI opponents use it to play, the hint button uses it to explain,
// and the look-ahead simulator uses it to play out the rest of the game.
import type { Activated, Answer, Card, Effect, Game, Prompt, Static, Target } from './types.ts';
import { getDef } from './cards.ts';
import {
  activate,
  answer,
  abilitiesOf,
  canActivate,
  canCast,
  canPlayLand,
  cast,
  manaCostOf,
  declareAttack,
  declareBlocks,
  isHarmful,
  endMainPhase,
  playLand,
  random,
  waiting,
} from './game.ts';
import { manaAvailable, manaSources, planMana } from './mana.ts';
import {
  attackers,
  canAttack,
  canBlock,
  countMatching,
  defenderPlayer,
  faceOf,
  hasKeyword,
  isType,
  matches,
  manaValueOf,
  nameOf,
  amountOf,
  opponents,
  permanents,
  statsOf,
} from './state.ts';
import { costValue } from './cards.ts';

const KEYWORD_VALUE: Record<string, number> = {
  flying: 2,
  'first strike': 1,
  'double strike': 3,
  deathtouch: 2,
  lifelink: 1.5,
  vigilance: 0.7,
  haste: 0.8,
  trample: 1,
  menace: 1,
  hexproof: 1.2,
  indestructible: 3,
  reach: 0.4,
  defender: -2,
  infect: 2,
  wither: 0.5,
};
export function cardValue(game: Game, card: Card): number {
  const face = faceOf(card);
  let v = 0;
  const script = face.script;
  if (isType(card, 'Creature')) {
    const stats = statsOf(game, card);
    v += stats.power * 1.1 + stats.toughness * 0.7;
    for (const k of stats.keywords)
      v +=
        (KEYWORD_VALUE[k] ?? 0) *
        (k === 'flying' || k === 'double strike' ? Math.max(1, stats.power / 4) : 1);
  } else v += manaValueOf(card) * 0.9;
  if (isType(card, 'Land')) v += 1.5;
  if (script.mana.length && !isType(card, 'Land')) v += 2;
  v +=
    script.triggers.length * 1.4 +
    script.activated.length * 0.6 +
    script.statics.length * 0.9 +
    script.unread.length * 0.7;
  if (card.commander) v += 3;
  if (face.loyalty) v += (card.counters.loyalty ?? 0) * 0.7;
  return v;
}
export const boardPower = (game: Game, playerId: number) =>
  game.players[playerId].battlefield.reduce(
    (a, id) => a + (isType(game.cards[id], 'Creature') ? statsOf(game, game.cards[id]).power : 0),
    0,
  );
export function boardThreat(game: Game, playerId: number): number {
  return (
    game.players[playerId].battlefield.reduce(
      (a, id) => a + (isType(game.cards[id], 'Land') ? 0 : cardValue(game, game.cards[id])),
      0,
    ) +
    Math.max(0, game.players[playerId].life) * 0.12
  );
}

/** How good is this position for player p? Used to compare simulated futures. */
export function evaluate(game: Game, playerId: number): number {
  const player = game.players[playerId];
  if (player.lost) return -120;
  if (game.over && game.winner === playerId) return 120;
  const players = game.players.filter((rival) => rival.id !== playerId);
  const mine =
    boardThreat(game, playerId) +
    player.hand.length * 1.6 +
    game.players[playerId].battlefield.filter((id) => isType(game.cards[id], 'Land')).length * 1.1 +
    Math.min(player.life, 40) * 0.35;
  const theirs = players.map((rival) =>
    rival.lost
      ? 0
      : rival.seat === 'horde'
        ? boardThreat(game, rival.id) + rival.library.length * 0.5
        : rival.seat === 'dummy'
          ? rival.life * 0.5
          : boardThreat(game, rival.id) + rival.hand.length * 1.2 + rival.life * 0.4,
  );
  return (
    mine -
    (theirs.reduce((a, b) => a + b, 0) / players.length) * 0.9 +
    players.filter((rival) => rival.lost).length * 15
  );
}

// ---------- answering prompts ----------
function scoreTarget(game: Game, prompt: Prompt, target: Target): number {
  const me = prompt.player;
  if (target.kind === 'stack') {
    const item = game.stack.find((entry) => entry.id === target.id)!;
    return (item.controller === me ? -10 : 5) + manaValueOf(game.cards[item.card]);
  }
  if (target.kind === 'player') {
    const player = game.players[target.id];
    if (prompt.intent === 'harm') {
      if (target.id === me) return -50;
      const amt = prompt.amount ?? 0;
      return amt >= player.life && player.seat !== 'horde'
        ? 100
        : 2.5 +
            amt * 0.35 +
            boardThreat(game, target.id) * 0.03 +
            (player.seat === 'dummy' || player.seat === 'horde' ? 3 : 0);
    }
    return target.id === me ? 5 : -5;
  }
  const card = game.cards[target.id];
  const v = cardValue(game, card);
  const mine = card.controller === me;
  if (prompt.op === 'returnFromGraveyard') return v;
  if (prompt.op === 'pick') return isType(card, 'Creature') ? statsOf(game, card).power : 0;
  if (prompt.op === 'attach')
    return mine
      ? (card.commander ? 6 : 0) +
          v +
          (card.attacking ? 1 : 0) -
          (permanents(game).some((other) => other.attached === card.id) ? 3 : 0)
      : isHarmfulAura(game, prompt)
        ? v
        : -v;
  if (prompt.intent === 'harm') {
    if (mine) return -v - 5;
    if (prompt.op === 'damage' && isType(card, 'Creature')) {
      const left = statsOf(game, card).toughness - card.damage;
      return (prompt.amount ?? 0) >= left ? v + 3 : v * 0.15;
    }
    if (prompt.op === 'tap' && card.tapped) return -1;
    return v;
  }
  if (prompt.op === 'untap') return mine && card.tapped ? v : 0;
  return mine ? v + (card.attacking ? 3 : 0) : -v;
}
const isHarmfulAura = (game: Game, prompt: Prompt) =>
  prompt.source !== undefined &&
  faceOf(game.cards[prompt.source]).script.statics.some(
    (ability) =>
      ability.kind === 'anthem' && (ability.negative?.[1] || ability.keywords.includes('pacified')),
  );
const keepValue = (game: Game, me: number, id: number) => {
  const card = game.cards[id];
  const lands = game.players[me].battlefield.filter((x) => isType(game.cards[x], 'Land')).length;
  const inHand = game.players[me].hand.filter((x) => isType(game.cards[x], 'Land')).length;
  if (isType(card, 'Land')) return lands + inHand < 6 ? 9 - lands * 0.5 : 2;
  return (
    Math.min(manaValueOf(card), 7) * 0.8 +
    2 -
    (manaValueOf(card) > lands + 4 ? 3 : 0) +
    (card.zone === 'battlefield' ? cardValue(game, card) : 0)
  );
};
export function goodHand(game: Game, playerId: number): boolean {
  const h = game.players[playerId].hand;
  const l = h.filter((id) => isType(game.cards[id], 'Land')).length;
  return (
    (l >= 2 &&
      l <= 5 &&
      h.some((id) => !isType(game.cards[id], 'Land') && manaValueOf(game.cards[id]) <= 4)) ||
    game.players[playerId].mulligans >= 2
  );
}

export function pickAnswer(game: Game, prompt: Prompt): Answer {
  const targets = prompt.options ?? [];
  switch (prompt.kind) {
    case 'mulligan':
      return { yes: goodHand(game, prompt.player) };
    case 'respond':
      return {};
    case 'manual':
      return {};
    case 'yesno':
      return { yes: prompt.op !== 'shock' || game.players[prompt.player].life > 12 };
    case 'mode': {
      const item = game.stack.at(-1);
      const effect = item?.effects.find((inner) => inner.op === 'modal') as
        Extract<Effect, { op: 'modal' }> | undefined;
      let best = 0,
        bs = -1e9;
      (prompt.modes ?? []).forEach((t, i) => {
        const e = effect?.modes.find((x) => x.text.replace(/~/g, nameOf(game, item!.card)) === t);
        const s = e
          ? e.effects.reduce((a, inner) => a + effectWorth(game, inner, prompt.player, item!.card), 0)
          : 0;
        if (s > bs) {
          bs = s;
          best = i;
        }
      });
      return { mode: best };
    }
    case 'scry':
      return {
        targets: targets.filter((target) => {
          const card = game.cards[target.id];
          const lands = game.players[prompt.player].battlefield.filter((x) =>
            isType(game.cards[x], 'Land'),
          ).length;
          return isType(card, 'Land')
            ? lands >= 6
            : manaValueOf(card) > lands + 3 || (lands < 3 && manaValueOf(card) > 4);
        }),
      };
    default: {
      if (prompt.intent === 'lose')
        return {
          targets: targets
            .slice()
            .sort((a, b) => keepValue(game, prompt.player, a.id) - keepValue(game, prompt.player, b.id))
            .slice(0, prompt.min),
        };
      if (prompt.intent === 'keep') {
        const f =
          prompt.op === 'fromHand'
            ? (target: Target) => cardValue(game, game.cards[target.id]) + manaValueOf(game.cards[target.id])
            : (target: Target) =>
                keepValue(game, prompt.player, target.id) + cardValue(game, game.cards[target.id]) * 0.3;
        return {
          targets: targets
            .slice()
            .sort((a, b) => f(b) - f(a))
            .slice(0, prompt.max),
        };
      }
      const r = targets
        .map((target) => ({ t: target, s: scoreTarget(game, prompt, target) }))
        .sort((a, b) => b.s - a.s);
      const pos = r.filter((x) => x.s > 0);
      let k = Math.max(prompt.min, Math.min(prompt.max, pos.length));
      if (prompt.op === 'damage' && prompt.amount && prompt.max > 3) k = Math.max(1, Math.min(k, 1));
      return { targets: r.slice(0, k).map((x) => x.t) };
    }
  }
}

// ---------- valuing cards ----------
function bestOf(game: Game, me: number, f: (c: Card) => boolean) {
  let b = 0;
  for (const card of permanents(game))
    if (card.controller !== me && f(card)) b = Math.max(b, cardValue(game, card));
  return b;
}
export function effectWorth(game: Game, effect: Effect, me: number, sourceId: number, x = 0): number {
  const card = game.cards[sourceId];
  const item = { x } as never;
  const n =
    'amount' in effect && typeof effect.amount === 'object'
      ? amountOf(game, effect.amount, me, card, item)
      : 0;
  const side = (w: unknown) => (w === 'you' ? 1 : w === 'each' ? 0 : w === 'target' ? 1 : -1);
  switch (effect.op) {
    case 'draw':
      return side('who' in effect && effect.who) * n * 2.4;
    case 'gain':
      return side(effect.who) * n * 0.3;
    case 'lose':
      return -side(effect.who) * n * 0.35 * (effect.who === 'eachOpponent' ? opponents(game, me).length : 1);
    case 'discard':
      return effect.who === 'you'
        ? -1.5 * n
        : 1.8 *
            n *
            (effect.who === 'eachOpponent'
              ? opponents(game, me).filter((player) => player.hand.length).length
              : 1);
    case 'scry':
    case 'surveil':
      return 0.6 * n;
    case 'mill':
      return 0.1;
    case 'playerCounter':
      return (effect.kind === 'poison' ? -side(effect.who) * 2 : side(effect.who)) * n;
    case 'token':
      return effect.who === 'you'
        ? n *
            (effect.token.power !== undefined
              ? effect.token.power * 1.1 + (effect.token.toughness ?? 0) * 0.7 + effect.token.keywords.length
              : 1.6)
        : 0;
    case 'search':
      return effect.destination === 'battlefield' ? 4 : 4.5;
    case 'returnFromGraveyard':
      return 4;
    case 'fromHand':
      return 6;
    case 'sacrifice':
      return effect.who === 'eachOpponent' ? 3 * opponents(game, me).length : effect.who === 'you' ? -2.5 : 3;
    case 'damage': {
      if (effect.to.sel === 'who')
        return effect.to.who === 'eachOpponent'
          ? n * 0.5 * opponents(game, me).length
          : effect.to.who === 'you'
            ? -n * 0.3
            : n * 0.4;
      if (effect.to.sel === 'all') {
        const filter = effect.to.filter;
        let s = 0;
        for (const other of permanents(game))
          if (
            matches(game, other, filter, me, sourceId) &&
            isType(other, 'Creature') &&
            statsOf(game, other).toughness - other.damage <= n
          )
            s += (other.controller === me ? -1.15 : 1) * cardValue(game, other);
        return s;
      }
      if (effect.to.sel === 'target') {
        const filter = effect.to.spec.filter;
        const kill = filter
          ? bestOf(
              game,
              me,
              (other) =>
                matches(game, other, filter, me, sourceId) &&
                isType(other, 'Creature') &&
                statsOf(game, other).toughness - other.damage <= n,
            )
          : 0;
        const face = effect.to.spec.players
          ? opponents(game, me).some((player) => player.life <= n && player.seat !== 'horde')
            ? 60
            : n * 0.45
          : 0;
        return Math.max(kill, face);
      }
      return 0;
    }
    case 'destroy':
    case 'exile':
    case 'bounce':
    case 'steal':
    case 'tuck':
    case 'tap': {
      const m = effect.op === 'bounce' ? 0.45 : effect.op === 'tap' ? 0.2 : effect.op === 'steal' ? 1.8 : 1;
      if (effect.to.sel === 'all') {
        const filter = effect.to.filter;
        let s = 0;
        for (const other of permanents(game))
          if (matches(game, other, filter, me, sourceId))
            s += (other.controller === me ? -1.15 : 1) * cardValue(game, other);
        return s * m;
      }
      if (effect.to.sel === 'target') {
        const filter = effect.to.spec.filter ?? {};
        return bestOf(game, me, (other) => matches(game, other, filter, me, sourceId)) * m;
      }
      return 0;
    }
    case 'pump': {
      if (isHarmful(effect)) return effect.to.sel === 'target' ? 2 : 3;
      const now = game.phase === 'main1' && game.active === me;
      const mine = permanents(game).filter((other) => other.controller === me && canAttack(game, other));
      return now && mine.length
        ? (effect.to.sel === 'all' ? mine.length : 1) *
            (amountOf(game, effect.power, me, card, item) * 0.7 + effect.keywords.length * 0.8)
        : 0;
    }
    case 'counters':
      return effect.kind === '+1/+1' ? n * 1.6 : 0.5;
    case 'fight':
      return 3;
    case 'win':
      return 500;
    case 'extraTurn':
      return 12;
    case 'extraCombat':
      return 5;
    case 'extraLand':
      return 1.5;
    case 'mana':
      return 0;
    case 'attach':
      return 3;
    case 'may':
      return effect.effects.reduce((a, inner) => a + effectWorth(game, inner, me, sourceId, x), 0);
    case 'modal':
      return Math.max(
        ...effect.modes.map((m) =>
          m.effects.reduce((a, inner) => a + effectWorth(game, inner, me, sourceId, x), 0),
        ),
      );
    case 'manual':
      return 1;
    default:
      return 0.3;
  }
}

export type Action =
  | { type: 'land'; id: number; face: number }
  | { type: 'cast'; id: number; face: number; x: number }
  | { type: 'use'; id: number; ability: number; x: number }
  | { type: 'pass' }
  | { type: 'attack'; label: string; attacks: { id: number; def: Target }[] }
  | { type: 'block'; label: string; blocks: { blocker: number; attacker: number }[] };
export interface Ranked {
  action: Action;
  score: number;
  why: string;
}
export const describe = (game: Game, action: Action): string =>
  action.type === 'attack' || action.type === 'block'
    ? action.label
    : action.type === 'land'
      ? `Play ${getDef(game.cards[action.id].def).faces[action.face].name}`
      : action.type === 'cast'
        ? `Cast ${getDef(game.cards[action.id].def).faces[action.face].name}${action.x ? ` with X = ${action.x}` : ''}`
        : action.type === 'use'
          ? `Use ${nameOf(game, action.id)}${faceOf(game.cards[action.id]).script.activated[action.ability].label ? ` (${faceOf(game.cards[action.id]).script.activated[action.ability].label})` : "'s ability"}`
          : game.phase === 'main1'
            ? 'Go to combat'
            : 'End your turn';
export function doAction(game: Game, playerId: number, action: Action) {
  return action.type === 'land'
    ? playLand(game, playerId, action.id, action.face)
    : action.type === 'cast'
      ? cast(game, playerId, action.id, { face: action.face, x: action.x })
      : action.type === 'use'
        ? activate(game, playerId, action.id, action.ability, action.x)
        : (action.type === 'attack'
            ? declareAttack(game, action.attacks)
            : action.type === 'block'
              ? declareBlocks(game, playerId, action.blocks)
              : endMainPhase(game),
          { ok: true as const });
}
const facesOf = (card: Card) => (getDef(card.def).layout === 'modal_dfc' ? [0, 1] : [0]);

export function rankActions(game: Game, playerId: number): Ranked[] {
  const player = game.players[playerId];
  const out: Ranked[] = [
    { action: { type: 'pass' }, score: 1, why: 'Nothing else here is worth the mana right now.' },
  ];
  const mana = manaAvailable(game, playerId);
  const landsOut = player.battlefield.filter((id) => isType(game.cards[id], 'Land')).length;
  const pool = [...player.hand, ...player.command];
  for (const id of player.hand)
    for (const face of facesOf(game.cards[id]))
      if (canPlayLand(game, playerId, id, face).ok) {
        const cardFace = getDef(game.cards[id].def).faces[face];
        const have = new Set(manaSources(game, playerId).flatMap((source) => source.colors));
        const cols = new Set(
          cardFace.script.mana
            .flatMap((ability) => ability.units.flat())
            .flatMap((c) => (c === 'ID' || c === 'OPP' ? player.identity : [c])),
        );
        const news = [...cols].filter((c) => c !== 'C' && !have.has(c));
        const tapped =
          !!cardFace.script.enters.tapped &&
          !(
            typeof cardFace.script.enters.unless === 'object' &&
            countMatching(game, cardFace.script.enters.unless.count, playerId) >=
              (cardFace.script.enters.unless.min ?? 0)
          );
        const wantNow = pool.some((h) => {
          const card = game.cards[h];
          const v = costValue(manaCostOf(game, playerId, card));
          return !isType(card, 'Land') && v === mana + 1;
        });
        const fetch = cardFace.script.activated.some((ability) =>
          ability.effects.some((effect) => effect.op === 'search'),
        );
        const s =
          60 +
          news.length * 3 +
          cols.size * 0.6 +
          (tapped ? (wantNow ? -5 : 2.5) : wantNow ? 2 : 0) +
          (fetch ? 1.5 : 0) +
          (cardFace.supertypes.includes('Basic') ? -0.4 : 0) -
          (face ? 4 : 0);
        out.push({
          action: { type: 'land', id, face },
          score: s,
          why: `${news.length ? `You don't have ${news.map(colorName).join(' or ')} mana yet, and this gives it to you. ` : ''}${tapped && !wantNow ? "It enters tapped, so play it on a turn when you don't need the mana. " : wantNow && !tapped ? 'It gives you mana right away for something in your hand. ' : ''}Playing a land every turn matters more than almost anything early on.`,
        });
      }
  for (const id of pool)
    for (const face of facesOf(game.cards[id])) {
      const card = game.cards[id];
      const cardFace = getDef(card.def).faces[face];
      if (cardFace.types.includes('Land')) continue;
      let x = 0;
      if (cardFace.cost.includes('X')) {
        while (x < 20 && planMana(game, playerId, manaCostOf(game, playerId, card, face), x + 1)) x++;
        if (!x) continue;
      }
      if (!canCast(game, playerId, id, face, x).ok) continue;
      const script = cardFace.script;
      const mv = costValue(manaCostOf(game, playerId, card, face)) + x;
      let s = 0;
      let why = '';
      const etb = script.triggers
        .filter((trigger) => trigger.on === 'enters' && trigger.subject === 'self')
        .reduce(
          (a, trigger) =>
            a + trigger.effects.reduce((b, effect) => b + effectWorth(game, effect, playerId, id, x), 0),
          0,
        );
      if (cardFace.types.includes('Creature')) {
        s =
          (cardFace.power ?? 0) * 1.1 +
          (cardFace.toughness ?? 0) * 0.7 +
          script.keywords.reduce((a, k) => a + (KEYWORD_VALUE[k] ?? 0), 0) +
          etb +
          (script.triggers.length + script.statics.length) * 1.3 +
          2;
        why =
          etb > 2
            ? 'You get its enters effect right away, and a body on the board. '
            : `A ${cardFace.powerToughness} body puts pressure on the table. `;
        if (card.commander) {
          s += 4;
          const tax = 2 * (player.timesCast[id] ?? 0);
          why = tax
            ? `Your commander is your engine, even with ${tax} extra tax. `
            : 'Your deck is built around your commander, so get it out when you can. ';
        }
        if (script.mana.length) {
          s += landsOut < 5 ? 5 : 0;
          why = 'It makes mana, so your bigger cards arrive sooner. ';
        }
      } else if (script.mana.length) {
        s = landsOut < 6 ? 11 - mv : 4;
        why = 'Mana first: it pays you back every turn after this one. ';
      } else if (cardFace.types.includes('Instant') || cardFace.types.includes('Sorcery')) {
        s =
          script.spell.reduce((a, inner) => a + effectWorth(game, inner, playerId, id, x), 0) -
          (script.additionalCost ? 2 : 0);
        const effect = script.spell[0];
        const kills = script.spell.some((inner) =>
          ['destroy', 'exile', 'damage', 'steal'].includes(inner.op),
        );
        if (kills && s < (cardFace.types.includes('Instant') ? 6 : 4.5)) s = -1;
        why = kills
          ? script.spell.some((inner) => 'to' in inner && (inner.to as { sel: string }).sel === 'all')
            ? 'They have more to lose than you do, so clearing the board helps you. '
            : "There's a real threat worth removing. "
          : effect?.op === 'draw' || effect?.op === 'scry'
            ? 'More cards means more options, and your mana would go unused otherwise. '
            : effect?.op === 'search'
              ? effect.destination === 'battlefield'
                ? 'Extra land puts you ahead of everyone else. '
                : 'You get to pick the exact card you need. '
              : 'Good value at this point in the game. ';
        if (script.spell.every((inner) => inner.op === 'counter')) s = -1;
        if (script.spell.every((inner) => inner.op === 'pump')) s -= 1.5;
        if (script.spell.every((inner) => inner.op === 'manual')) s = 3;
      } else if (cardFace.subtypes.includes('Equipment')) {
        const any = player.battlefield.some((q) => isType(game.cards[q], 'Creature'));
        s = any ? 4.5 : 1.5;
        why = 'You have a creature that can use it. ';
      } else {
        s =
          3.5 +
          etb +
          script.triggers.reduce(
            (a, trigger) =>
              a +
              Math.max(
                0,
                trigger.effects.reduce((b, effect) => b + effectWorth(game, effect, playerId, id), 0),
              ) *
                0.6,
            0,
          ) +
          script.statics.length * 1.5 +
          (cardFace.loyalty ?? 0) * 0.7;
        why = 'It keeps giving you value every turn, so earlier is better. ';
        if (script.enchant) {
          s = weakensCreature(script.statics)
            ? bestOf(game, playerId, (other) => isType(other, 'Creature'))
            : 3;
          why = weakensCreature(script.statics)
            ? 'It shuts down their best creature. '
            : 'It makes one of your creatures a real threat. ';
        }
      }
      if (s > 0) {
        s += mv * 0.8;
        if (mv >= mana - 1 && mv > 1)
          why += `It uses ${mv >= mana ? 'all' : 'nearly all'} of your mana, so nothing goes to waste.`;
      }
      out.push({ action: { type: 'cast', id, face, x }, score: s, why: why.trim() });
    }
  for (const id of [...player.battlefield, ...player.hand]) {
    const card = game.cards[id];
    for (const { a: ability, i } of abilitiesOf(game, card)) {
      if (!canActivate(game, playerId, id, i).ok) continue;
      const r = rateUse(game, playerId, card, ability);
      if (r.s > 0) out.push({ action: { type: 'use', id, ability: i, x: 0 }, score: r.s, why: r.why });
    }
  }
  return out.sort((a, b) => b.score - a.score);
}
const weakensCreature = (ss: Static[]) =>
  ss.some(
    (ability) =>
      ability.kind === 'anthem' && (ability.negative?.[1] || ability.keywords.includes('pacified')),
  );
export const colorName = (c: string) =>
  ({ W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green', C: 'colorless' })[c] ?? c;

function rateUse(game: Game, playerId: number, card: Card, ability: Activated): { s: number; why: string } {
  const no = { s: -1, why: '' };
  const effect = ability.effects[0];
  const mv = costValue(ability.cost.mana);
  if (ability.label === 'Equip') {
    if (game.phase !== 'main1') return no;
    const cur = card.attached !== null ? game.cards[card.attached] : null;
    const cards = game.players[playerId].battlefield
      .map((i) => game.cards[i])
      .filter((other) => isType(other, 'Creature') && !hasKeyword(game, other, 'shroud'));
    if (!cards.length) return no;
    if (cur && cur.controller === playerId) return no;
    return { s: 7 - mv * 0.5, why: 'Equip before combat so the bonus counts this turn.' };
  }
  if (ability.label === 'Cycle') {
    const lands = game.players[playerId].battlefield.filter((i) => isType(game.cards[i], 'Land')).length;
    return isType(card, 'Land') && lands >= 5 && game.phase === 'main2'
      ? { s: 2, why: 'You have enough lands, so trade this one for a fresh card.' }
      : no;
  }
  if (effect?.op === 'crew') return no;
  if (card.usedAbilities.filter((u) => faceOf(card).script.activated[u] === ability).length >= 1) return no;
  const w = ability.effects.reduce((s, inner) => s + effectWorth(game, inner, playerId, card.id), 0);
  if (ability.cost.loyalty !== undefined)
    return {
      s: 12 + w + ability.cost.loyalty * 0.5,
      why: 'Planeswalker abilities cost no mana, so use one every turn.',
    };
  if (ability.effects.some((inner) => inner.op === 'search') && ability.cost.sacrificeSelf)
    return { s: 50, why: 'Crack it now: you get the land you need, and your deck gets one land thinner.' };
  if (
    ability.cost.sacrifice ||
    (ability.cost.sacrificeSelf && !faceOf(card).subtypes.some((s) => ['Clue', 'Food', 'Blood'].includes(s)))
  )
    return w > 9 ? { s: w - 5, why: 'The effect is worth more than what you give up.' } : no;
  if (ability.effects.every((inner) => inner.op === 'pump')) {
    if (game.phase !== 'main1') return no;
    return {
      s: w - mv * 0.3 > 1 ? 2 + w * 0.3 : -1,
      why: 'You have spare mana, so make the attack hit harder.',
    };
  }
  const s =
    w -
    (ability.cost.life ?? 0) * 0.5 +
    (mv === 0 ? 2 : 0) -
    (ability.cost.tap && isType(card, 'Creature') ? 1 : 0);
  return s > 1.2 && !ability.effects.some((inner) => inner.op === 'manual')
    ? { s: 2 + s * 0.7, why: "It's extra value from mana you'd otherwise leave unused." }
    : no;
}

// ---------- combat ----------
export interface AttackPlan {
  id: number;
  def: Target;
  why: string;
}
export function planAttack(game: Game, playerId: number): AttackPlan[] {
  const mine = game.players[playerId].battlefield
    .map((id) => game.cards[id])
    .filter((card) => canAttack(game, card));
  const foes = opponents(game, playerId);
  if (!mine.length || !foes.length) return [];
  const all = permanents(game);
  const blockersOf = (q: number) =>
    all.filter((card) => card.controller === q && isType(card, 'Creature') && !card.tapped);
  // Could they kill us on the way back?
  const crack =
    foes.reduce(
      (a, player) =>
        a +
        (player.seat === 'dummy'
          ? 0
          : all
              .filter((card) => card.controller === player.id && isType(card, 'Creature'))
              .reduce((b, card) => b + Math.max(0, statsOf(game, card).power), 0)) *
          (foes.length > 1 ? 0.55 : 1),
      0,
    ) * (foes.some((player) => player.seat === 'horde') ? 1.35 : 1);
  const life = game.players[playerId].life;
  const out: AttackPlan[] = [];
  const target = foes
    .map((player) => {
      const cards = blockersOf(player.id);
      const open = mine
        .filter((a) => !cards.some((b) => canBlock(game, b, a)))
        .reduce((s, a) => s + statsOf(game, a).power, 0);
      return {
        f: player,
        bs: cards,
        open,
        s:
          open * 2 -
          player.life * 0.25 +
          boardThreat(game, player.id) * 0.25 -
          cards.length +
          (player.seat !== 'horde' && open >= player.life ? 200 : 0),
      };
    })
    .sort((a, b) => b.s - a.s);
  const lethal = target.find((t) => t.f.seat !== 'horde' && t.open >= t.f.life);
  if (lethal)
    return mine.map((a) => ({
      id: a.id,
      def: { kind: 'player', id: lethal.f.id },
      why: `This is lethal on ${lethal.f.name}.`,
    }));
  let guard = 0;
  const need = life - crack < 12;
  for (const a of mine.sort((card, other) => statsOf(game, other).power - statsOf(game, card).power)) {
    const stats = statsOf(game, a);
    const trig = faceOf(a).script.triggers.some((trigger) => trigger.on === 'attacks');
    if (stats.power <= 0 && !trig) continue;
    let best: { t: (typeof target)[number]; v: number; why: string } | null = null;
    for (const t of target) {
      const cards = t.bs.filter((b) => canBlock(game, b, a));
      let v = 0,
        why = '';
      if (!cards.length || (stats.keywords.has('menace') && cards.length < 2)) {
        v = stats.power + 2;
        why = `${t.f.name} has nothing that can block it.`;
      } else {
        const kills = (b: Card) =>
          (statsOf(game, b).power >= stats.toughness && !stats.keywords.has('indestructible')) ||
          hasKeyword(game, b, 'deathtouch');
        const dies = (b: Card) =>
          stats.power >= statsOf(game, b).toughness || stats.keywords.has('deathtouch');
        const worst = cards
          .map((b) => (kills(b) ? -cardValue(game, a) : 0) + (dies(b) ? cardValue(game, b) * 0.9 : 0))
          .reduce((x, y) => Math.min(x, y));
        v = worst + stats.power * 0.25;
        why = worst >= 0 ? 'Any block is bad for them.' : 'They could trade with it.';
      }
      if (trig) v += 2.5;
      v += t.s * 0.02;
      if (!best || v > best.v) best = { t, v, why };
    }
    if (
      faceOf(a).script.triggers.some(
        (trigger) =>
          trigger.on === 'attacks' &&
          trigger.effects.some(
            (effect) =>
              effect.op === 'may' &&
              effect.effects.some(
                (inner) =>
                  inner.op === 'fromHand' &&
                  game.players[playerId].hand.some((h) =>
                    matches(game, game.cards[h], inner.filter, playerId),
                  ),
              ),
          ),
      )
    ) {
      best!.v += 9;
      best!.why = 'Its attack trigger puts a big card into play for free.';
    }
    const mustStay = need && guard < Math.ceil(crack / 6) && !stats.keywords.has('vigilance') && best!.v < 8;
    if (mustStay) {
      guard++;
      continue;
    }
    if (best && best.v > 0.4 && !(a.commander && best.v < 2))
      out.push({ id: a.id, def: { kind: 'player', id: best.t.f.id }, why: best.why });
  }
  // A planeswalker that one unblocked attacker can finish is worth more than the same damage to a player.
  for (const player of foes)
    for (const id of game.players[player.id].battlefield) {
      const card = game.cards[id];
      if (!isType(card, 'Planeswalker') || isType(card, 'Creature')) continue;
      const hit = out
        .filter(
          (o) =>
            o.def.kind === 'player' &&
            o.def.id === player.id &&
            statsOf(game, game.cards[o.id]).power >= (card.counters.loyalty ?? 0) &&
            o.why.includes('nothing that can block'),
        )
        .sort((x, y) => statsOf(game, game.cards[x.id]).power - statsOf(game, game.cards[y.id]).power)[0];
      if (hit) {
        hit.def = { kind: 'card', id };
        hit.why = `It can take out ${nameOf(game, id)}.`;
      }
    }
  return out;
}
export interface BlockPlan {
  blocker: number;
  attacker: number;
  why: string;
}
export function planBlocks(game: Game, playerId: number): BlockPlan[] {
  const cards = attackers(game)
    .filter((a) => a.attacking && defenderPlayer(game, a.attacking) === playerId)
    .sort((a, b) => statsOf(game, b).power - statsOf(game, a).power);
  const free = game.players[playerId].battlefield
    .map((id) => game.cards[id])
    .filter((card) => isType(card, 'Creature') && !card.tapped);
  const out: BlockPlan[] = [];
  let incoming = cards
    .filter((a) => a.attacking!.kind === 'player')
    .reduce((s, a) => s + statsOf(game, a).power * (hasKeyword(game, a, 'double strike') ? 2 : 1), 0);
  const life = game.players[playerId].life;
  const used = new Set<number>();
  const cmdDanger = (a: Card) =>
    a.commander && (game.players[playerId].commanderDamage[a.id] ?? 0) + statsOf(game, a).power >= 21;
  for (const a of cards) {
    if (hasKeyword(game, a, 'menace')) continue;
    const stats = statsOf(game, a);
    const o = free
      .filter((b) => !used.has(b.id) && canBlock(game, b, a))
      .map((b) => {
        const size = statsOf(game, b);
        const first = stats.keywords.has('first strike') || stats.keywords.has('double strike');
        const dies =
          (stats.power >= size.toughness - b.damage || stats.keywords.has('deathtouch')) &&
          !size.keywords.has('indestructible');
        const kills =
          (size.power >= stats.toughness - a.damage || size.keywords.has('deathtouch')) &&
          !stats.keywords.has('indestructible') &&
          !(first && dies && !size.keywords.has('first strike'));
        return {
          b,
          dies,
          kills,
          v: (kills ? cardValue(game, a) : 0) - (dies ? cardValue(game, b) : 0) + (dies ? 0 : 0.5),
        };
      })
      .sort((x, y) => y.v - x.v);
    if (!o.length) continue;
    const danger = incoming >= life - 3 || cmdDanger(a);
    const good =
      o[0].v > 0.4
        ? o[0]
        : danger
          ? o.slice().sort((x, y) => cardValue(game, x.b) - cardValue(game, y.b))[0]
          : null;
    if (!good) continue;
    used.add(good.b.id);
    incoming -= stats.power;
    out.push({
      blocker: good.b.id,
      attacker: a.id,
      why:
        good.kills && !good.dies
          ? 'It kills the attacker and survives.'
          : good.kills
            ? 'They trade, and you come out ahead.'
            : good.dies
              ? 'A chump block: you lose the creature, but you stay alive.'
              : 'It stops the damage and survives.',
    });
  }
  return out;
}

/** Beginner play: often leaves mana unused, attacks timidly and forgets to block. */
function easyAct(game: Game, playerId: number, kind: 'main' | 'attack' | 'block'): boolean {
  if (kind === 'attack') {
    declareAttack(
      game,
      planAttack(game, playerId).filter(() => random(game) < 0.55),
    );
    return true;
  }
  if (kind === 'block') {
    declareBlocks(
      game,
      playerId,
      planBlocks(game, playerId).filter(() => random(game) < 0.6),
    );
    return true;
  }
  const r = rankActions(game, playerId).filter(
    (choice) => choice.action.type !== 'pass' && choice.score >= 1.5,
  );
  const land = r.find((choice) => choice.action.type === 'land');
  if (land && doAction(game, playerId, land.action).ok) return true;
  if (
    r.length &&
    random(game) < 0.6 &&
    doAction(game, playerId, r[Math.floor(random(game) * r.length)].action).ok
  )
    return true;
  endMainPhase(game);
  return true;
}
/** Make the next decision for whoever is up. Returns false when nobody is waiting. */
export function autoAct(game: Game): boolean {
  const w = waiting(game);
  if (!w) return false;
  if (game.skill === 'easy' && game.players[w.player].seat === 'ai' && w.kind !== 'prompt')
    return easyAct(game, w.player, w.kind);
  if (w.kind === 'prompt') {
    answer(game, pickAnswer(game, game.pending!));
    return true;
  }
  if (w.kind === 'attack') {
    declareAttack(game, planAttack(game, w.player));
    return true;
  }
  if (w.kind === 'block') {
    declareBlocks(game, w.player, planBlocks(game, w.player));
    return true;
  }
  for (const choice of rankActions(game, w.player)) {
    if (choice.action.type === 'pass' || choice.score < 1.5) break;
    if (doAction(game, w.player, choice.action).ok) return true;
  }
  endMainPhase(game);
  return true;
}
export { attackers };
