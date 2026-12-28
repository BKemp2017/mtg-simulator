// What a player is allowed to do right now, and the reason when they are not.
import { getDef } from '../cards.ts';
import { planMana } from '../mana.ts';
import { creatureTypesOf, faceOf, isType, statics } from '../state.ts';
import type { Activated, Card, Game } from '../types.ts';
import { canPayExtras, crewFor, manaCostOf } from './costs.ts';
import { exiledWith } from './effects/special.ts';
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
  const { flashFor } = game.players[card.owner];
  const isNextWithFlash = !!flashFor && creatureTypesOf(card).includes(flashFor);
  return cardFace.types.includes('Instant') || cardFace.script.keywords.includes('flash') || isNextWithFlash;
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

export function canCast(
  game: Game,
  playerId: number,
  id: number,
  face = 0,
  x = 0,
  overload = false,
): Verdict {
  const card = game.cards[id];
  const cardFace = getDef(card.def).faces[face];
  if (!cardFace || cardFace.types.includes('Land')) return refuse('Lands are played, not cast.');
  if (!wayToPlay(game, playerId, card, face))
    return refuse(cantFromHere(card) ?? "You can't cast that from there.");
  if (cardFace.script.suspend && !cardFace.costText && card.zone === 'hand')
    return refuse('It has no mana cost, so you can only suspend it.');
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
  if (overload && !cardFace.script.overload) return refuse("It doesn't have overload.");
  const cost = manaCostOf(game, playerId, card, face, overload);
  if (!planMana(game, playerId, cost, x, undefined, { cast: card }))
    return refuse(
      `Not enough mana, or not the right colors. It costs ${
        cost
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
    !hasTargets(game, overload ? cardFace.script.overload!.effects : cardFace.script.spell, playerId, id)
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
  if ((ability.level ?? 1) > (card.level ?? 1)) return refuse(`It has to be level ${ability.level} first.`);
  const [effect] = ability.effects;
  if (effect?.op === 'levelUp' && (card.level ?? 1) >= effect.level)
    return refuse('It already has that level.');
  if (ability.ifAttacking && !card.attacking) return refuse("That works only while it's attacking.");
  if (effect?.op === 'cashIn' && !exiledWith(game, id).length)
    return refuse("It hasn't exiled a card yet. It can when you discard one.");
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
      { use: card },
    )
  )
    return refuse('Not enough mana.');
  if (ability.effects[0]?.op === 'crew' && crewFor(game, card, ability.effects[0].amount) === null)
    return refuse('Not enough untapped creature power to crew it.');
  if (!hasTargets(game, ability.effects, playerId, id)) return refuse('There are no legal targets.');
  return { ok: true };
}

/** Could you give a creature in your hand flash, and still pay for it? */
function canGiveFlash(game: Game, playerId: number): boolean {
  const { battlefield, hand } = game.players[playerId];
  return battlefield.some((id) => {
    const source = game.cards[id];
    const gives = faceOf(source).script.activated.some(({ effects }) => effects[0]?.op === 'flashForType');
    if (!gives || source.tapped || !source.chosenType) return false;
    return hand.some((other) => {
      const card = game.cards[other];
      if (!creatureTypesOf(card).includes(source.chosenType!)) return false;
      const cost = manaCostOf(game, playerId, card);
      return !!planMana(game, playerId, cost, 0, id, { cast: card });
    });
  });
}

/** Creatures attacking right now that you could use for something you can't do at any other time. */
export const attackAbilities = (game: Game, playerId: number): number[] =>
  game.players[playerId].battlefield.filter((id) => {
    const card = game.cards[id];
    if (!card.attacking || card.tapped === undefined) return false;
    return faceOf(card).script.activated.some(
      ({ ifAttacking, cost }) =>
        ifAttacking &&
        canPayExtras(game, playerId, cost, card) &&
        !!planMana(game, playerId, cost.mana, 0, undefined, { use: card }),
    );
  });

export function instantsReady(game: Game, playerId: number): boolean {
  const ids = [...game.players[playerId].hand, ...usableElsewhere(game, playerId)];
  // As a turn ends is the time to use something like Progenitor's Icon. Asking any more often is a nuisance.
  if (game.phase === 'end' && !game.stack.length && canGiveFlash(game, playerId)) return true;
  if (game.phase === 'tricks' && !game.stack.length && attackAbilities(game, playerId).length) return true;
  return ids.some((id) => {
    const card = game.cards[id];
    const face = faceOf(card);
    if (
      !isInstant(game, card) ||
      !wayToPlay(game, playerId, card) ||
      !planMana(game, playerId, manaCostOf(game, playerId, card), 0, undefined, { cast: card })
    )
      return false;
    return !(face.types.includes('Instant') && !hasTargets(game, face.script.spell, playerId, id));
  });
}
