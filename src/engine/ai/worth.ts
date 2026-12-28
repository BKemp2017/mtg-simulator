// How much a card in hand is worth holding on to, and why. The computer uses the number to choose what to
// discard, and the coach uses the reasons to explain it, so the two can't disagree.
import { getDef } from '../cards.ts';
import { manaCostOf } from '../game.ts';
import { planMana } from '../mana.ts';
import { countLands, faceOf, hasKeyword, isType, matches, nameOf, sum } from '../state.ts';
import type { Card, Face, Game } from '../types.ts';
import {
  abilitiesInWords,
  everyEffect,
  isGameChanger,
  phrasesFor,
  plural,
  shortName,
} from '../coach/summary.ts';

/** `text` is a sentence about the card, starting with "it". Reasons to let it go have a negative weight. */
export interface Reason {
  weight: number;
  text: string;
}
export interface Worth {
  value: number;
  reasons: Reason[];
}

const REPEATS = [
  'upkeep',
  'draw',
  'end',
  'combat',
  'main',
  'attacks',
  'youAttack',
  'cast',
  'discards',
  'draws',
];
const REMOVAL = ['destroy', 'exile', 'steal', 'shuffleAway', 'tuck'];

/** How strong a card's abilities are, whatever the board looks like. Its size isn't counted. */
export function abilityStrength(face: Face, lands: number): number {
  const { script } = face;
  let value = 0;
  if (script.mana.length) value += lands < 5 ? 8 : 3;
  const rate = (op: string, repeats: boolean) => {
    if (['draw', 'drawUpTo', 'becomeMonarch'].includes(op)) return repeats ? 5 : 1.6;
    if (op === 'handAtEnd') return 12; // as many cards as you like, every turn
    if (op === 'connive') return repeats ? 3 : 1.5;
    if (REMOVAL.includes(op)) return 3.5;
    if (op === 'search') return 3.5;
    if (op === 'extraTurn') return 4;
    if (['copyToken', 'castNow', 'mayPlay', 'searchToExile', 'fromHand', 'damage'].includes(op)) return 2.5;
    return phraseWorth;
  };
  const phraseWorth = 0.8;
  for (const effect of everyEffect(script.spell)) value += rate(effect.op, false);
  for (const trigger of script.triggers)
    for (const effect of everyEffect(trigger.effects))
      if (!('who' in effect) || effect.who !== 'you' || effect.op !== 'discard')
        value += rate(effect.op, REPEATS.includes(trigger.on));
  for (const { effects } of script.activated)
    for (const effect of everyEffect(effects)) value += rate(effect.op, true) * 0.6;
  value += script.statics.length * 1.5;
  if (script.entersAs) value += 3;
  return Math.min(value, 9);
}

const strength = (face: Face, lands: number) =>
  Math.min(9, abilityStrength(face, lands) + ((face.power ?? 0) + (face.toughness ?? 0)) * 0.3);

/** All the mana you make in a turn, whether it's tapped right now or not. */
export const manaPerTurn = (game: Game, me: number) =>
  sum(game.players[me].battlefield, (id) => {
    const abilities = faceOf(game.cards[id]).script.mana.filter(
      ({ cost }) => cost.tap && !cost.sacrificeSelf,
    );
    return Math.max(0, ...abilities.map(({ units, cost }) => units.length - cost.mana.length));
  });

const COLOR_NAMES: Record<string, string> = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green' };

/** Colors this needs more of than your lands and rocks make. */
function missingColors(game: Game, me: number, cost: string[]): string[] {
  const { battlefield, identity } = game.players[me];
  return Object.keys(COLOR_NAMES).filter((color) => {
    const needed = cost.filter((symbol) => symbol === color).length;
    const sources = battlefield.filter((id) =>
      faceOf(game.cards[id]).script.mana.some(({ units }) =>
        units.some(
          (unit) => unit.includes(color) || (/^(?:ID|OPP)$/.test(unit[0]) && identity.includes(color)),
        ),
      ),
    ).length;
    return needed > sources;
  });
}

/** The value of a card in your hand (or library), with everything that went into it. */
export function worthOf(game: Game, me: number, id: number): Worth {
  const card = game.cards[id];
  return isType(card, 'Land') ? landWorth(game, me, card) : spellWorth(game, me, card);
}

function landWorth(game: Game, me: number, card: Card): Worth {
  const { hand } = game.players[me];
  const lands = countLands(game, me);
  const others = hand.filter((id) => id !== card.id && isType(game.cards[id], 'Land')).length;
  const colors = new Set(faceOf(card).script.mana.flatMap(({ units }) => units.flat()));
  const { identity } = game.players[me];
  const stuck = hand.some((id) => {
    const missing = missingColors(game, me, faceOf(game.cards[id]).cost);
    return missing.some((color) => colors.has(color) || (colors.has('ID') && identity.includes(color)));
  });
  const reasons: Reason[] = [];
  if (lands + others < 6) {
    const text = others
      ? `it's one of your next land drops, and with ${plural(lands, 'land')} you still need them`
      : `it's the only land in your hand, and with ${plural(lands, 'land')} you can't afford to miss a drop`;
    reasons.push({ weight: Math.max(2, 9 - lands * 0.7 - others * 1.2), text });
  } else {
    const more = others ? ` and ${others} more in hand` : '';
    const text = `you already have ${plural(lands, 'land')}${more}, so one more changes very little`;
    reasons.push({ weight: -2, text });
  }
  if (stuck) reasons.push({ weight: 4, text: "it makes a color you're short of for cards in your hand" });
  return { value: 3 + sum(reasons, ({ weight }) => weight), reasons };
}

function spellWorth(game: Game, me: number, card: Card): Worth {
  const face = getDef(card.def).faces[0];
  const { manaValue } = getDef(card.def);
  const lands = countLands(game, me);
  const reasons: Reason[] = [];
  const does = abilitiesInWords(face);
  const power = strength(face, lands);
  if (does.length) reasons.push({ weight: power, text: `it ${does[0]}` });
  else if (face.powerToughness)
    reasons.push({ weight: power, text: `it's only a plain ${face.powerToughness}` });
  if (isGameChanger(card))
    reasons.push({
      weight: 5,
      text: "it's on Commander's Game Changers list, the cards strong enough to swing a game alone",
    });

  const cost = manaCostOf(game, me, card);
  const mana = manaPerTurn(game, me);
  const short = manaValue - mana;
  if (short >= 2) {
    const text = `it costs ${manaValue} and you make ${mana} mana, so it's at least ${short} turns away`;
    reasons.push({ weight: -Math.min(6, 1.3 * (short - 1)), text });
  }
  const missing = missingColors(game, me, cost).map((color) => COLOR_NAMES[color]);
  if (missing.length && lands)
    reasons.push({ weight: -2, text: `you don't have enough ${missing.join(' or ')} mana for it yet` });

  const { name, supertypes } = face;
  const twin = (other: number) => other !== card.id && nameOf(game, other) === name;
  if (supertypes.includes('Legendary') && game.players[me].battlefield.some(twin))
    reasons.push({ weight: -6, text: 'you already control one, and only one can stay (the legend rule)' });
  return { value: 2 + Math.min(manaValue, 7) * 0.4 + sum(reasons, ({ weight }) => weight), reasons };
}

/** What you'd get out of discarding this particular card, on top of whatever made you discard. */
export function discardGains(game: Game, me: number, id: number, conniving: boolean): Reason[] {
  const card = game.cards[id];
  const { mayhem } = faceOf(card).script;
  const isLand = isType(card, 'Land');
  const gains: Reason[] = [];
  if (mayhem && !isLand && game.active === me && planMana(game, me, mayhem, 0, undefined, { cast: card })) {
    const price = mayhem.map((symbol) => `{${symbol}}`).join('');
    gains.push({
      weight: 20,
      text: `you can still cast it this turn from the graveyard for ${price}, with mayhem`,
    });
  }
  for (const other of game.players[me].battlefield) {
    const source = game.cards[other];
    for (const { on, subject, turn, effects } of faceOf(source).script.triggers) {
      // Triggers that don't care which card it is say nothing about which one to pick.
      if (on !== 'discards' || turn === 'opponent' || typeof subject !== 'object') continue;
      if (!Object.keys(subject).length || !matches(game, card, subject, me, source.id)) continue;
      const [does] = phrasesFor(effects, 1);
      if (does) gains.push({ weight: 1.5, text: `thanks to ${shortName(nameOf(game, other))}, it ${does}` });
    }
  }
  if (conniving && !isLand)
    gains.push({ weight: 1.6, text: 'discarding a nonland gives the creature a +1/+1 counter' });
  return gains;
}

export interface Discard {
  id: number;
  worth: Worth;
  gains: Reason[];
  /** What you'd really give up. */
  loss: number;
}

/** Every option, the best one to discard first. */
export function rankDiscards(game: Game, me: number, ids: number[], conniving: boolean): Discard[] {
  return ids
    .map((id) => {
      const worth = worthOf(game, me, id);
      const gains = discardGains(game, me, id, conniving);
      return { id, worth, gains, loss: worth.value - sum(gains, ({ weight }) => weight) };
    })
    .sort((a, b) => a.loss - b.loss);
}

/** Would another untapped land right now let you cast something you can't? Gives its name. */
export function unlockedBy(game: Game, me: number, land: Card): number[] {
  const { hand, command } = game.players[me];
  const wasTapped = land.tapped;
  const castable = () =>
    [...hand, ...command].filter((id) => {
      const card = game.cards[id];
      return (
        !isType(card, 'Land') && planMana(game, me, manaCostOf(game, me, card), 0, undefined, { cast: card })
      );
    });
  land.tapped = true;
  const before = castable();
  land.tapped = false;
  const after = castable();
  land.tapped = wasTapped;
  return after.filter((id) => !before.includes(id));
}

export const isEvasive = (game: Game, card: Card) =>
  ['unblockable', 'flying', 'menace', 'fear', 'intimidate', 'trample'].find((word) =>
    hasKeyword(game, card, word),
  );
