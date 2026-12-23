// Where a card can be played from. Usually your hand, but some cards reach into a graveyard or exile.
import { getDef } from '../cards.ts';
import { faceOf, statics } from '../state.ts';
import type { Card, Game } from '../types.ts';

export interface WayToPlay {
  /** What to pay instead of its mana cost. */
  cost?: string[];
  /** Mana of any color pays for it. */
  anyMana?: boolean;
  /** Flashback: it's exiled afterwards instead of going back to the graveyard. */
  exileAfter?: boolean;
}

/** How this player could play the card from where it is now, apart from timing and mana. Null if they can't. */
export function wayToPlay(game: Game, playerId: number, card: Card, face = 0): WayToPlay | null {
  const cardFace = getDef(card.def).faces[face];
  if (!cardFace || game.players[card.owner].lost) return null;
  const isLand = cardFace.types.includes('Land');
  const mine = card.owner === playerId;
  switch (card.zone) {
    case 'hand':
    case 'command':
      return mine ? {} : null;
    case 'exile': {
      const { playable } = card;
      if (playable?.player !== playerId || (isLand && playable.castOnly)) return null;
      return { cost: playable.free ? [] : undefined, anyMana: playable.anyMana };
    }
    case 'graveyard':
      return mine ? fromGraveyard(game, playerId, card, face) : null;
    default:
      return null;
  }
}

function fromGraveyard(game: Game, playerId: number, card: Card, face: number): WayToPlay | null {
  const { types, cost, script } = getDef(card.def).faces[face];
  const discardedNow = card.discardedOn === game.turn;
  const has = (kind: 'landsFromGraveyard' | 'mayhemForAll') =>
    statics(game).some(({ source, ability }) => ability.kind === kind && source.controller === playerId);
  if (types.includes('Land')) {
    if ((script.mayhem && discardedNow) || has('landsFromGraveyard')) return {};
    return null;
  }
  if (discardedNow && script.mayhem) return { cost: script.mayhem };
  if (discardedNow && has('mayhemForAll')) return { cost };
  return script.flashback ? { cost: script.flashback, exileAfter: true } : null;
}

/** Your cards outside your hand that you could use: in your graveyard, or in anybody's exile. */
export function usableElsewhere(game: Game, playerId: number): number[] {
  const hasAbility = (card: Card) =>
    faceOf(card).script.activated.some((ability) => ability.zone === 'graveyard');
  return [
    ...game.players[playerId].graveyard.filter(
      (id) => wayToPlay(game, playerId, game.cards[id]) || hasAbility(game.cards[id]),
    ),
    ...game.players.flatMap((player) =>
      player.exile.filter((id) => wayToPlay(game, playerId, game.cards[id])),
    ),
  ];
}

/** Permissions to play exiled cards run out as a turn ends. */
export function endPermissions(game: Game) {
  for (const { id } of game.players)
    for (const cardId of game.players[id].exile) {
      const card = game.cards[cardId];
      if (!card.playable) continue;
      const { until, since, player } = card.playable;
      const nextTurnIsOver = until === 'nextTurn' && player === game.active && since !== game.turn;
      if (until === 'turn' || nextTurnIsOver) card.playable = undefined;
    }
}
