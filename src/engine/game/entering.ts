// "You may have this enter as a copy of a creature you control."
import { defineCopy } from '../cards.ts';
import { faceOf, isType, matches, nameOf, permanents } from '../state.ts';
import type { Card, Game } from '../types.ts';
import { say } from './log.ts';
import { ask } from './prompts.ts';
import { asTargets } from './targets.ts';
import { finishEntering } from './zones.ts';

const copyable = (game: Game, card: Card) => {
  const { entersAs } = faceOf(card).script;
  if (!entersAs) return [];
  return permanents(game).filter(
    (other) =>
      other.id !== card.id && !other.entering && matches(game, other, entersAs.filter, card.controller),
  );
};

/** Asks about, or settles, whatever is waiting to enter as a copy. Nothing else may look at it first. */
export function checkCopies(game: Game): 'nothing' | 'changed' | 'asked' {
  const card = permanents(game).find((each) => each.entering);
  if (!card) return 'nothing';
  const options = copyable(game, card);
  if (!options.length) {
    finishEntering(game, card);
    return 'changed';
  }
  const { toughness } = faceOf(card);
  const otherwise = toughness ? 'it enters as itself' : "it's a 0/0 and dies";
  ask(game, {
    player: card.controller,
    kind: 'cards',
    title: `${nameOf(game, card.id)}: copy which one?`,
    text: `It enters as a copy of what you pick. If you choose none, ${otherwise}.`,
    source: card.id,
    options: asTargets(options.map((other) => other.id)),
    min: 0,
    max: 1,
    intent: 'keep',
    op: 'enterAs',
  });
  return 'asked';
}

export function enterAs(game: Game, card: Card, chosen?: number) {
  const original = game.cards[chosen ?? -1];
  const { entersAs } = faceOf(card).script;
  if (original && entersAs) {
    const { name } = faceOf(card);
    say(game, card.controller, `${name} enters as a copy of ${nameOf(game, original.id)}.`, original.id);
    card.printed = card.def;
    card.def = defineCopy(original.def, {
      ...(entersAs.keepsName && { name }),
      notLegendary: entersAs.notLegendary,
    }).id;
    card.face = original.face;
    if (entersAs.extraCounter) {
      if (isType(card, 'Creature')) card.counters['+1/+1'] = 1;
      if (isType(card, 'Planeswalker')) card.counters.loyalty = 1;
    }
  }
  finishEntering(game, card);
}
