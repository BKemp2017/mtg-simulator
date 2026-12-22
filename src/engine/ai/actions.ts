// Ranks everything a player could do in a main phase, with a reason for each.
import { costValue, getDef } from '../cards.ts';
import {
  abilitiesOf,
  activate,
  canActivate,
  canCast,
  canPlayLand,
  cast,
  declareAttack,
  declareBlocks,
  endMainPhase,
  manaCostOf,
  playLand,
} from '../game.ts';
import { manaAvailable, manaSources, planMana } from '../mana.ts';
import { countMatching, faceOf, hasKeyword, isType, nameOf } from '../state.ts';
import type { Activated, Card, Game, Target } from '../types.ts';
import { KEYWORD_VALUE, bestOf, effectWorth, weakensCreature } from './values.ts';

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
