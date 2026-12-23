// "Choose a creature type": which ones are worth offering, and in what order.
import { creatureTypesOf, faceOf } from '../state.ts';
import type { Card, Effect, Game, Static } from '../types.ts';

const MOST_SHOWN = 20;

/** Does it make creatures of the chosen type smaller, like Engineered Plague? */
function shrinksThem(card: Card): boolean {
  const { statics, spell } = faceOf(card).script;
  return [...statics, ...spell].some((part: Static | Effect) => {
    if (!('negative' in part) || !part.negative?.[1]) return false;
    const filter = 'filter' in part ? part.filter : part.to.sel === 'all' ? part.to.filter : null;
    return typeof filter === 'object' && filter?.chosenType === 'is';
  });
}

/**
 * The creature types a player might name for this card, best guess first. That's what their deck has
 * the most of, above all on the table. If the card is bad news for that type, it's what opponents have.
 */
export function typesToOffer(game: Game, playerId: number, source: Card): string[] {
  const score = new Map<string, number>();
  const add = (card: Card, worth: number) => {
    for (const type of creatureTypesOf(card)) score.set(type, (score.get(type) ?? 0) + worth);
  };
  const theirsFirst = shrinksThem(source);
  for (const card of Object.values(game.cards))
    if (card.owner === playerId && !card.token && card.zone !== 'gone') add(card, theirsFirst ? 0 : 1);
  for (const player of game.players)
    for (const id of player.battlefield) {
      const mine = player.id === playerId;
      add(game.cards[id], mine !== theirsFirst ? 3 : theirsFirst ? -3 : 0);
    }
  const ranked = [...score].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return ranked.length ? ranked.slice(0, MOST_SHOWN).map(([type]) => type) : ['Human'];
}
