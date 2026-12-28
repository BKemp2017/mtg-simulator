// Ranks everything a player could do in a main phase, with a reason for each.
import { costValue, getDef } from '../cards.ts';
import {
  abilitiesOf,
  activate,
  answer,
  canActivate,
  canCast,
  canPlayLand,
  cardToReveal,
  cast,
  declareAttack,
  declareBlocks,
  endMainPhase,
  manaCostOf,
  playLand,
  typesToOffer,
  usableElsewhere,
} from '../game.ts';
import type { Verdict } from '../game.ts';
import { manaAvailable, manaSources, planMana } from '../mana.ts';
import { countLands, countMatching, faceOf, hasKeyword, isType, matches, nameOf, sum } from '../state.ts';
import type { Activated, Card, Effect, Face, Game, Target } from '../types.ts';
import { KEYWORD_VALUE, bestOf, cardValue, totalWorth, weakensCreature } from './values.ts';

export type Action =
  | { type: 'land'; id: number; face: number }
  | { type: 'cast'; id: number; face: number; x: number; overload?: boolean }
  | { type: 'use'; id: number; ability: number; x: number }
  | { type: 'pass' }
  /** Answers a question from the game, such as what to discard. */
  | { type: 'answer'; label: string; targets: Target[] }
  | { type: 'attack'; label: string; attacks: { id: number; def: Target }[] }
  | { type: 'block'; label: string; blocks: { blocker: number; attacker: number }[] };

export interface Ranked {
  action: Action;
  score: number;
  why: string;
}

export function describe(game: Game, action: Action): string {
  switch (action.type) {
    case 'attack':
    case 'block':
    case 'answer':
      return action.label;
    case 'land':
      return `Play ${getDef(game.cards[action.id].def).faces[action.face].name}`;
    case 'cast': {
      const { name } = getDef(game.cards[action.id].def).faces[action.face];
      return `Cast ${name}${action.x ? ` with X = ${action.x}` : ''}${action.overload ? ' with overload' : ''}`;
    }
    case 'use': {
      const { label } = faceOf(game.cards[action.id]).script.activated[action.ability];
      return `Use ${nameOf(game, action.id)}${label ? ` (${label})` : "'s ability"}`;
    }
    case 'pass':
      return game.phase === 'main1' ? 'Go to combat' : 'End your turn';
  }
}

export function doAction(game: Game, playerId: number, action: Action): Verdict {
  switch (action.type) {
    case 'land':
      return playLand(game, playerId, action.id, action.face);
    case 'cast':
      return cast(game, playerId, action.id, {
        face: action.face,
        x: action.x,
        overload: action.overload,
      });
    case 'use':
      return activate(game, playerId, action.id, action.ability, action.x);
    case 'attack':
      declareAttack(game, action.attacks);
      break;
    case 'block':
      declareBlocks(game, playerId, action.blocks);
      break;
    case 'pass':
      endMainPhase(game);
      break;
    case 'answer':
      answer(game, { targets: action.targets });
      break;
  }
  return { ok: true };
}

/** Double-faced cards that let you choose a side count as two options. */
const facesOf = (card: Card) => (getDef(card.def).layout === 'modal_dfc' ? [0, 1] : [0]);

/** What the player has to work with. It's the same for every option, so it's worked out once. */
interface Situation {
  game: Game;
  playerId: number;
  mana: number;
  lands: number;
}

export function rankActions(game: Game, playerId: number): Ranked[] {
  const player = game.players[playerId];
  const situation: Situation = {
    game,
    playerId,
    mana: manaAvailable(game, playerId),
    lands: countLands(game, playerId),
  };
  const ranked: Ranked[] = [
    { action: { type: 'pass' }, score: 1, why: 'Nothing else here is worth the mana right now.' },
  ];
  const elsewhere = usableElsewhere(game, playerId);
  for (const id of [...player.hand, ...elsewhere])
    for (const face of facesOf(game.cards[id]))
      if (canPlayLand(game, playerId, id, face).ok) ranked.push(rateLand(situation, id, face));

  for (const id of [...player.hand, ...player.command, ...elsewhere])
    for (const face of facesOf(game.cards[id])) {
      const choice = rateCast(situation, id, face);
      if (choice) ranked.push(choice);
      const overloaded = rateOverload(situation, id, face);
      if (overloaded) ranked.push(overloaded);
    }

  for (const id of [...player.battlefield, ...player.hand, ...elsewhere]) {
    const card = game.cards[id];
    for (const { ability, index } of abilitiesOf(game, card)) {
      if (!canActivate(game, playerId, id, index).ok) continue;
      const { score, why } = rateUse(situation, card, ability);
      if (score > 0) ranked.push({ action: { type: 'use', id, ability: index, x: 0 }, score, why });
    }
  }
  return ranked.sort((a, b) => b.score - a.score);
}

const COLOR_NAMES: Record<string, string> = {
  W: 'white',
  U: 'blue',
  B: 'black',
  R: 'red',
  G: 'green',
  C: 'colorless',
};
const colorName = (color: string) => COLOR_NAMES[color] ?? color;

function rateLand({ game, playerId, mana }: Situation, id: number, faceIndex: number): Ranked {
  const player = game.players[playerId];
  const { script, supertypes } = getDef(game.cards[id].def).faces[faceIndex];
  const have = new Set(manaSources(game, playerId, undefined, 'any').flatMap((source) => source.colors));
  const makes = new Set(
    script.mana
      .flatMap((ability) => ability.units.flat())
      .flatMap((color) => (color === 'ID' || color === 'OPP' ? player.identity : [color])),
  );
  const newColors = [...makes].filter((color) => color !== 'C' && !have.has(color));
  const { tapped, unless } = script.enters;
  const conditionMet =
    typeof unless === 'object' &&
    ('reveal' in unless
      ? cardToReveal(game, playerId, unless.reveal, id) !== undefined
      : countMatching(game, unless.count, playerId) >= (unless.min ?? 0));
  const entersTapped = !!tapped && !conditionMet;
  // One more mana this turn would let me cast something I can't cast yet.
  const wantNow = [...player.hand, ...player.command].some((other) => {
    const card = game.cards[other];
    return !isType(card, 'Land') && costValue(manaCostOf(game, playerId, card)) === mana + 1;
  });
  const canFetch = script.activated.some((ability) =>
    ability.effects.some((effect) => effect.op === 'search'),
  );
  const score =
    60 +
    newColors.length * 3 +
    makes.size * 0.6 +
    (entersTapped ? (wantNow ? -5 : 2.5) : wantNow ? 2 : 0) +
    (canFetch ? 1.5 : 0) +
    (supertypes.includes('Basic') ? -0.4 : 0) -
    (faceIndex ? 4 : 0);

  const reasons: string[] = [];
  if (newColors.length)
    reasons.push(
      `You don't have ${newColors.map(colorName).join(' or ')} mana yet, and this gives it to you.`,
    );
  if (entersTapped && !wantNow)
    reasons.push("It enters tapped, so play it on a turn when you don't need the mana.");
  else if (wantNow && !entersTapped) reasons.push('It gives you mana right away for something in your hand.');
  reasons.push('Playing a land every turn matters more than almost anything early on.');
  return { action: { type: 'land', id, face: faceIndex }, score, why: reasons.join(' ') };
}

interface Rating {
  score: number;
  why: string;
}

/** Null if the card can't be cast right now. */
function rateCast(situation: Situation, id: number, faceIndex: number): Ranked | null {
  const { game, playerId, mana } = situation;
  const card = game.cards[id];
  const face = getDef(card.def).faces[faceIndex];
  if (face.types.includes('Land')) return null;
  const cost = manaCostOf(game, playerId, card, faceIndex);
  let x = 0;
  if (cost.includes('X')) {
    while (x < 20 && planMana(game, playerId, cost, x + 1, undefined, { cast: card })) x++;
    if (!x) return null;
  } else if (face.script.additionalCost?.life === 'X') x = bestLifeToPay(situation, card, face);
  if (!canCast(game, playerId, id, faceIndex, x).ok) return null;

  const price = costValue(cost) + x;
  const spell: SpellOption = { ...situation, card, face, price, x };
  let { score, why } = rateSpell(spell);
  if (score > 0 && (card.zone === 'exile' || card.zone === 'graveyard')) {
    score += 1.5; // it's an extra card, and it may not be there later
    why = `You can cast it from ${card.zone === 'exile' ? 'exile' : 'your graveyard'}, so it's like having an extra card. ${why}`;
  }
  if (score > 0) {
    score += price * 0.8;
    if (price >= mana - 1 && price > 1)
      why += ` It uses ${price >= mana ? 'all' : 'nearly all'} of your mana, so nothing goes to waste.`;
  }
  return { action: { type: 'cast', id, face: faceIndex, x }, score, why };
}

/** Paying more to hit everything. Null if it can't. */
function rateOverload({ game, playerId }: Situation, id: number, face: number): Ranked | null {
  const { overload } = getDef(game.cards[id].def).faces[face].script;
  if (!overload || !canCast(game, playerId, id, face, 0, true).ok) return null;
  const score = totalWorth(game, overload.effects, playerId, id) - 1;
  return {
    action: { type: 'cast', id, face, x: 0, overload: true },
    score,
    why: 'With overload it hits everything at once, and none of it is yours.',
  };
}

const LIFE_TO_KEEP = 8;
/** "Pay X life": the X that does the most for what it costs. */
function bestLifeToPay({ game, playerId }: Situation, card: Card, face: Face): number {
  const most = Math.min(15, game.players[playerId].life - LIFE_TO_KEEP);
  let best = { x: 0, worth: 0 };
  for (let x = 1; x <= most; x++) {
    const worth = totalWorth(game, face.script.spell, playerId, card.id, x) - x * 0.35;
    if (worth > best.worth) best = { x, worth };
  }
  return best.x;
}

interface SpellOption extends Situation {
  card: Card;
  face: Face;
  price: number;
  x: number;
}

function rateSpell(spell: SpellOption): Rating {
  const { types, subtypes, script } = spell.face;
  if (types.includes('Creature')) return rateCreature(spell);
  if (script.mana.length)
    return {
      score: spell.lands < 6 ? 11 - spell.price : 4,
      why: 'Mana first: it pays you back every turn after this one.',
    };
  if (types.includes('Instant') || types.includes('Sorcery')) return rateInstantOrSorcery(spell);
  if (subtypes.includes('Equipment')) {
    const { game, playerId } = spell;
    const hasCreature = game.players[playerId].battlefield.some((id) => isType(game.cards[id], 'Creature'));
    return { score: hasCreature ? 4.5 : 1.5, why: 'You have a creature that can use it.' };
  }
  return ratePermanent(spell);
}

/** What happens the moment it arrives. */
const arrivalWorth = ({ game, playerId, card, face, x }: SpellOption) =>
  sum(
    face.script.triggers.filter((trigger) => trigger.on === 'enters' && trigger.subject === 'self'),
    (trigger) => totalWorth(game, trigger.effects, playerId, card.id, x),
  );

function rateCreature(spell: SpellOption): Rating {
  const { game, playerId, card, face, lands } = spell;
  const { script } = face;
  const arrival = arrivalWorth(spell);
  if (script.entersAs) return rateCopy(spell);
  let score =
    (face.power ?? 0) * 1.1 +
    (face.toughness ?? 0) * 0.7 +
    sum(script.keywords, (keyword) => KEYWORD_VALUE[keyword] ?? 0) +
    arrival +
    (script.triggers.length + script.statics.length) * 1.3 +
    2;
  let why =
    arrival > 2
      ? 'You get its enters effect right away, and a body on the board.'
      : `A ${face.powerToughness} body puts pressure on the table.`;
  if (card.commander) {
    score += 4;
    const tax = 2 * (game.players[playerId].timesCast[card.id] ?? 0);
    why = tax
      ? `Your commander is your engine, even with ${tax} extra tax.`
      : 'Your deck is built around your commander, so get it out when you can.';
  }
  if (script.mana.length) {
    score += lands < 5 ? 5 : 0;
    why = 'It makes mana, so your bigger cards arrive sooner.';
  }
  return { score, why };
}

/** It's as good as the best thing it could copy. */
function rateCopy({ game, playerId, card, face }: SpellOption): Rating {
  const { filter } = face.script.entersAs!;
  const worths = game.players.flatMap((player) =>
    player.battlefield
      .map((id) => game.cards[id])
      .filter((other) => matches(game, other, filter, playerId, card.id))
      .map((other) => cardValue(game, other)),
  );
  if (!worths.length && !face.toughness) return { score: -1, why: '' };
  return { score: Math.max(2, ...worths), why: 'It copies the best creature you have.' };
}

const REMOVAL = ['destroy', 'exile', 'damage', 'steal'];

function rateInstantOrSorcery({ game, playerId, card, face, x }: SpellOption): Rating {
  const effects = face.script.spell;
  const every = (op: Effect['op']) => effects.every((effect) => effect.op === op);
  const isRemoval = effects.some((effect) => REMOVAL.includes(effect.op));
  const worthSpending = face.types.includes('Instant') ? 6 : 4.5;

  // To weigh up "choose a creature type", pretend the best one is already chosen.
  if (effects[0]?.op === 'chooseType') card.chosenType = typesToOffer(game, playerId, card)[0];
  const worth = totalWorth(game, effects, playerId, card.id, x);
  if (card.zone !== 'battlefield') card.chosenType = undefined;
  let score = worth - (face.script.additionalCost ? 2 : 0);
  if (isRemoval && score < worthSpending) score = -1; // save it for a better target
  if (every('counter')) score = -1; // there's nothing to counter in your own main phase
  if (every('pump')) score -= 1.5;
  if (every('manual')) score = 3;
  return { score, why: whyThisSpell(effects, isRemoval) };
}

function whyThisSpell(effects: Effect[], isRemoval: boolean): string {
  if (isRemoval) {
    const hitsEverything = effects.some((effect) => 'to' in effect && effect.to.sel === 'all');
    return hitsEverything
      ? 'They have more to lose than you do, so clearing the board helps you.'
      : "There's a real threat worth removing.";
  }
  const first = effects[0];
  if (first?.op === 'draw' || first?.op === 'scry')
    return 'More cards means more options, and your mana would go unused otherwise.';
  if (first?.op === 'search')
    return first.destination === 'battlefield'
      ? 'Extra land puts you ahead of everyone else.'
      : 'You get to pick the exact card you need.';
  return 'Good value at this point in the game.';
}

/** Artifacts, enchantments and planeswalkers. */
function ratePermanent(spell: SpellOption): Rating {
  const { game, playerId, card, face } = spell;
  const { script, loyalty = 0 } = face;
  if (script.enchant?.players)
    return { score: 5, why: 'It pays you back every time you attack that player.' };
  if (script.enchant) {
    if (!weakensCreature(script.statics))
      return { score: 3, why: 'It makes one of your creatures a real threat.' };
    const bestCreature = bestOf(game, playerId, (other) => isType(other, 'Creature'));
    return { score: bestCreature, why: 'It shuts down their best creature.' };
  }
  const triggers = sum(
    script.triggers,
    (trigger) => Math.max(0, totalWorth(game, trigger.effects, playerId, card.id)) * 0.6,
  );
  const score = 3.5 + arrivalWorth(spell) + triggers + script.statics.length * 1.5 + loyalty * 0.7;
  return { score, why: 'It keeps giving you value every turn, so earlier is better.' };
}

const NOT_NOW: Rating = { score: -1, why: '' };
/** Tokens that exist to be cashed in, so giving one up costs nothing extra. */
const MEANT_TO_BE_SACRIFICED = ['Clue', 'Food', 'Blood'];

/** Rates using an ability of something already on the table (or cycling a card in hand). */
function rateUse(situation: Situation, card: Card, ability: Activated): Rating {
  const { game, playerId } = situation;
  const { cost, effects } = ability;
  const price = costValue(cost.mana);
  const every = (op: Effect['op']) => effects.every((effect) => effect.op === op);
  const some = (op: Effect['op']) => effects.some((effect) => effect.op === op);

  if (ability.label === 'Equip') return rateEquip(situation, card, price);
  if (ability.label === 'Cycle') {
    const spareLand = isType(card, 'Land') && situation.lands >= 5 && game.phase === 'main2';
    return spareLand
      ? { score: 2, why: 'You have enough lands, so trade this one for a fresh card.' }
      : NOT_NOW;
  }
  if (effects[0]?.op === 'crew') return NOT_NOW;
  const { script, subtypes } = faceOf(card);
  const usedAlready = card.usedAbilities.some((used) => script.activated[used] === ability);
  if (usedAlready && !some('handAtEnd')) return NOT_NOW;

  const worth = totalWorth(game, effects, playerId, card.id);
  if (cost.loyalty !== undefined)
    return {
      score: 12 + worth + cost.loyalty * 0.5,
      why: 'Planeswalker abilities cost no mana, so use one every turn.',
    };
  if (some('search') && cost.sacrificeSelf)
    return {
      score: 50,
      why: 'Crack it now: you get the land you need, and your deck gets one land thinner.',
    };
  const losesItself = cost.sacrificeSelf && !subtypes.some((type) => MEANT_TO_BE_SACRIFICED.includes(type));
  if (cost.sacrifice || losesItself)
    return worth > 9 ? { score: worth - 5, why: 'The effect is worth more than what you give up.' } : NOT_NOW;
  if (every('pump')) {
    if (game.phase !== 'main1' || worth - price * 0.3 <= 1) return NOT_NOW;
    return { score: 2 + worth * 0.3, why: 'You have spare mana, so make the attack hit harder.' };
  }
  const score =
    worth -
    (cost.life === 'X' ? 0 : (cost.life ?? 0)) * 0.5 +
    (price === 0 ? 2 : 0) -
    (cost.tap && isType(card, 'Creature') ? 1 : 0);
  if (score <= 1.2 || some('manual')) return NOT_NOW;
  return { score: 2 + score * 0.7, why: "It's extra value from mana you'd otherwise leave unused." };
}

function rateEquip({ game, playerId }: Situation, card: Card, price: number): Rating {
  if (game.phase !== 'main1') return NOT_NOW;
  const holder = card.attached !== null ? game.cards[card.attached] : null;
  if (holder?.controller === playerId) return NOT_NOW;
  const hasSomeoneToEquip = game.players[playerId].battlefield
    .map((id) => game.cards[id])
    .some((other) => isType(other, 'Creature') && !hasKeyword(game, other, 'shroud'));
  if (!hasSomeoneToEquip) return NOT_NOW;
  return { score: 7 - price * 0.5, why: 'Equip before combat so the bonus counts this turn.' };
}
