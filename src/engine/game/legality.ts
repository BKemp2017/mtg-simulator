// What a player is allowed to do right now, and the reason when they are not.
import { getDef } from '../cards.ts';
import { planMana } from '../mana.ts';
import { faceOf, isType, statics } from '../state.ts';
import type { Activated, Card, Game } from '../types.ts';
import { canPayExtras, crewFor, manaCostOf } from './costs.ts';
import { usableElsewhere, wayToPlay } from './playFrom.ts';
import { hasTargets, legalTargets } from './targets.ts';

export const sorceryTime = (game: Game, playerId: number) =>
  game.active === playerId &&
  (game.phase === 'main1' || game.phase === 'main2') &&
  !game.stack.length &&
  !game.pending;

export const hasTiming = (game: Game, playerId: number) =>
  !game.over &&
  (sorceryTime(game, playerId) ||
    (game.pending?.kind === 'respond' && game.pending.player === playerId) ||
    (!game.pending && game.active === playerId && game.phase === 'attackers'));

export const isInstant = (game: Game, card: Card, face = 0) => {
  const cardFace = getDef(card.def).faces[face];
  return cardFace.types.includes('Instant') || cardFace.script.keywords.includes('flash');
};

export function landsLeft(game: Game, playerId: number) {
  let allowed = 1 + game.players[playerId].extraLands;
  for (const { source, ability } of statics(game))
    if (ability.kind === 'extraLand' && source.controller === playerId) allowed += ability.amount;
  return allowed - game.players[playerId].landsPlayed;
}

export type Verdict = { ok: true } | { ok: false; why: string };

const refuse = (why: string): Verdict => ({ ok: false, why });

/** Mayhem is easy to miss: it only works on the turn the card was discarded. */
const cantFromHere = (card: Card) =>
  card.zone === 'graveyard' && faceOf(card).script.mayhem
    ? 'Mayhem only works on the turn you discarded it.'
    : null;

export function canPlayLand(game: Game, playerId: number, id: number, face = 0): Verdict {
  const card = game.cards[id];
  if (!getDef(card.def).faces[face]?.types.includes('Land')) return refuse('Not a land.');
  if (!wayToPlay(game, playerId, card, face))
    return refuse(cantFromHere(card) ?? 'You can only play lands from your hand.');
  if (!sorceryTime(game, playerId)) return refuse('Lands can only be played in your own main phase.');
  if (landsLeft(game, playerId) <= 0) return refuse("You've already played a land this turn.");
  return { ok: true };
}

export function canCast(game: Game, playerId: number, id: number, face = 0, x = 0): Verdict {
  const card = game.cards[id];
  const cardFace = getDef(card.def).faces[face];
  if (!cardFace || cardFace.types.includes('Land')) return refuse('Lands are played, not cast.');
  if (!wayToPlay(game, playerId, card, face))
    return refuse(cantFromHere(card) ?? "You can't cast that from there.");
  if (!hasTiming(game, playerId))
    return refuse(
      game.active === playerId
        ? 'Finish the current step first.'
        : "It's not your turn. Only instants and flash cards can be cast now.",
    );
  if (!sorceryTime(game, playerId) && !isInstant(game, card, face))
    return refuse(
      `${cardFace.types.at(-1)}s can only be cast in your main phase with nothing else happening.`,
    );
  if (!planMana(game, playerId, manaCostOf(game, playerId, card, face), x))
    return refuse(
      `Not enough mana, or not the right colors. It costs ${
        manaCostOf(game, playerId, card, face)
          .filter((symbol) => symbol !== '0')
          .map((symbol) => `{${symbol}}`)
          .join('') || '{0}'
      }.`,
    );
  if (
    cardFace.script.additionalCost &&
    !canPayExtras(game, playerId, cardFace.script.additionalCost, card, x)
  )
    return refuse("You can't pay its extra cost.");
  if (cardFace.script.enchant && !legalTargets(game, cardFace.script.enchant, playerId, id).length)
    return refuse("There's nothing it can enchant.");
  if (
    (cardFace.types.includes('Instant') || cardFace.types.includes('Sorcery')) &&
    !hasTargets(game, cardFace.script.spell, playerId, id)
  )
    return refuse('There are no legal targets for it.');
  return { ok: true };
}

/** Abilities that work from where the card is now. Cycling works from the hand, for example. */
export function abilitiesOf(game: Game, card: Card): { index: number; ability: Activated }[] {
  return faceOf(card)
    .script.activated.map((ability, index) => ({ ability, index }))
    .filter(({ ability }) => (ability.zone ?? 'battlefield') === card.zone);
}

export function canActivate(game: Game, playerId: number, id: number, i: number, x = 0): Verdict {
  const card = game.cards[id];
  const ability = faceOf(card).script.activated[i];
  if (!ability || card.controller !== playerId) return refuse("You don't control it.");
  if (!hasTiming(game, playerId)) return refuse('Finish the current step first.');
  if (ability.sorcerySpeed && !sorceryTime(game, playerId))
    return refuse('That ability works only in your main phase.');
  if (ability.yourTurnOnly && game.active !== playerId)
    return refuse('That works only during your own turn.');
  if (ability.onceEver && card.spentAbilities?.includes(i)) return refuse('This can only be used once.');
  if (
    ability.oncePerTurn &&
    (ability.cost.loyalty !== undefined
      ? card.usedAbilities.some((used) => faceOf(card).script.activated[used]?.cost.loyalty !== undefined)
      : card.usedAbilities.includes(i))
  )
    return refuse('Already used this turn.');
  if (!canPayExtras(game, playerId, ability.cost, card, x))
    return refuse(
      ability.cost.tap && card.summoningSick && isType(card, 'Creature')
        ? 'It just arrived. Creatures need a turn before using {T} abilities.'
        : "You can't pay the cost.",
    );
  if (
    !planMana(
      game,
      playerId,
      ability.cost.mana,
      x,
      ability.cost.tap || ability.cost.sacrificeSelf ? id : undefined,
    )
  )
    return refuse('Not enough mana.');
  if (ability.effects[0]?.op === 'crew' && crewFor(game, card, ability.effects[0].amount) === null)
    return refuse('Not enough untapped creature power to crew it.');
  if (!hasTargets(game, ability.effects, playerId, id)) return refuse('There are no legal targets.');
  return { ok: true };
}

export function instantsReady(game: Game, playerId: number): boolean {
  const ids = [...game.players[playerId].hand, ...usableElsewhere(game, playerId)];
  return ids.some((id) => {
    const card = game.cards[id];
    const face = faceOf(card);
    if (
      !isInstant(game, card) ||
      !wayToPlay(game, playerId, card) ||
      !planMana(game, playerId, manaCostOf(game, playerId, card), 0)
    )
      return false;
    return !(face.types.includes('Instant') && !hasTargets(game, face.script.spell, playerId, id));
  });
}
