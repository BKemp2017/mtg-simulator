// Explains plays in your main phase: why this one, why now, and why not the others.
import type { Action, Ranked } from '../ai.ts';
import { describe, planAttack } from '../ai.ts';
import { cardValue } from '../ai/values.ts';
import { abilityStrength, manaPerTurn, unlockedBy, worthOf } from '../ai/worth.ts';
import { costValue, getDef } from '../cards.ts';
import { canCast, landsLeft, legalTargets, manaCostOf, move, targetSpecOf } from '../game.ts';
import { manaAvailable } from '../mana.ts';
import { cloneGame, countLands, faceOf, hasKeyword, isType, permanents, statsOf } from '../state.ts';
import type { Card, Effect, Game } from '../types.ts';
import { body, eitherOf, everyEffect, isGameChanger, listed, nick, whatItDoes } from './summary.ts';

/** Another option, and what speaks against it. */
export interface Other {
  label: string;
  why: string;
}

const REMOVES = ['destroy', 'exile', 'damage', 'steal', 'bounce', 'tuck', 'shuffleAway', 'fight'];

/** The best thing across the table that these effects could hit. */
export function bestVictim(game: Game, me: number, effects: Effect[], sourceId: number): Card | null {
  let best: Card | null = null;
  for (const effect of everyEffect(effects)) {
    const spec = REMOVES.includes(effect.op) ? targetSpecOf(effect) : null;
    if (!spec) continue;
    for (const { kind, id } of legalTargets(game, spec, me, sourceId)) {
      const card = game.cards[id];
      if (kind !== 'card' || card.controller === me) continue;
      if (effect.op === 'damage' && effect.amount.kind === 'number' && isType(card, 'Creature'))
        if (statsOf(game, card).toughness - card.damage > effect.amount.value) continue;
      if (!best || cardValue(game, card) > cardValue(game, best)) best = card;
    }
  }
  return best;
}

/** "Vorstclaw (a 7/7)" */
export const introduce = (game: Game, card: Card) =>
  isType(card, 'Creature') ? `${nick(game, card.id)} (${body(game, card)})` : nick(game, card.id);
const ownerOf = (game: Game, card: Card) => game.players[card.controller].name;

/** Cards in hand that this much more mana next turn would let you cast. */
function nextTurnPlays(game: Game, me: number, mana: number): string[] {
  const now = manaPerTurn(game, me);
  const { hand, command } = game.players[me];
  return [...hand, ...command]
    .filter((id) => {
      const card = game.cards[id];
      const price = costValue(manaCostOf(game, me, card));
      return !isType(card, 'Land') && price > now && price <= mana;
    })
    .map((id) => nick(game, id));
}

function explainLand(game: Game, me: number, id: number, faceIndex: number): string[] {
  const lands = countLands(game, me);
  const after = cloneGame(game);
  after.quiet = true;
  move(after, id, 'battlefield', { controller: me, face: faceIndex });
  const land = after.cards[id];
  land.entering = undefined;
  const { tapped, shock } = faceOf(land).script.enters;
  const entersReady = !land.tapped || !!shock;
  const now = unlockedBy(after, me, land).map((other) => nick(game, other));
  const next = nextTurnPlays(game, me, manaPerTurn(game, me) + 2).filter((name) => !now.includes(name));
  const reasons: string[] = [];
  if (entersReady && now.length) reasons.push(`It lets you cast ${eitherOf(now.slice(0, 2))} this turn.`);
  else if (tapped && !entersReady)
    reasons.push(
      now.length
        ? 'It enters tapped, but it fixes your colors for next turn.'
        : "It enters tapped, and there's nothing this turn you'd need the mana for, so it costs you nothing now.",
    );
  if (next.length)
    reasons.push(`With a land now and one next turn, you can cast ${eitherOf(next.slice(0, 2))} next turn.`);
  if (lands < 6)
    reasons.push(
      `This is land number ${lands + 1}. You only get one land a turn, so a skipped one never comes back.`,
    );
  else if (!reasons.length)
    reasons.push(`You already have ${lands} lands, so this mostly keeps your hand from filling up.`);
  return reasons;
}

/** What makes it a good moment to cast this. */
function explainCast(game: Game, me: number, action: Extract<Action, { type: 'cast' }>): string[] {
  const card = game.cards[action.id];
  const face = getDef(card.def).faces[action.face];
  const { script, types } = face;
  const mana = manaAvailable(game, me);
  const price = costValue(manaCostOf(game, me, card, action.face, action.overload)) + action.x;
  const reasons: string[] = [];
  const does = whatItDoes(game, card);
  if (card.commander) reasons.push('This is your commander, and your deck is built around it.');
  if (does) reasons.push(does);
  if (isGameChanger(card))
    reasons.push(
      "It's an official Game Changer: one of the strongest cards in the format, so get it going early.",
    );

  const effects = action.overload ? (script.overload?.effects ?? []) : script.spell;
  const victim = bestVictim(game, me, effects, card.id);
  if (victim) {
    const threat = whatItDoes(game, victim, 1);
    reasons.push(
      `The one to hit is ${ownerOf(game, victim)}'s ${nick(game, victim.id)}, the biggest threat it can reach. ${threat}`.trim(),
    );
  }
  if (script.mana.length && !types.includes('Land')) {
    const next = nextTurnPlays(game, me, manaPerTurn(game, me) + 2);
    reasons.push(
      next.length
        ? `The extra mana puts ${listed(next.slice(0, 2))} within reach next turn.`
        : 'The earlier it lands, the more turns of extra mana you get.',
    );
  } else if (types.includes('Creature')) {
    reasons.push(
      hasKeyword(game, card, 'haste') && game.phase === 'main1'
        ? 'It has haste, so it can attack this turn.'
        : "It can't attack until your next turn, so casting it now is what gets it into the fight by then.",
    );
  } else if (script.triggers.length || script.statics.length)
    reasons.push('It pays you back every turn it stays out, so each turn you wait costs you one.');
  if (price > 0)
    reasons.push(
      price >= mana
        ? `It uses all ${mana} of your mana. Unused mana is lost at the end of the turn.`
        : `It costs ${price} of your ${mana} mana, which leaves ${mana - price} for something else.`,
    );
  return reasons;
}

function explainUse(game: Game, me: number, { id, ability }: Extract<Action, { type: 'use' }>): string[] {
  const card = game.cards[id];
  const { cost, label, effects } = faceOf(card).script.activated[ability];
  const mana = manaAvailable(game, me);
  const price = costValue(cost.mana);
  const reasons: string[] = [];
  if (label === 'Equip') {
    const bestHolder = game.players[me].battlefield
      .map((other) => game.cards[other])
      .filter((other) => isType(other, 'Creature'))
      .sort((a, b) => cardValue(game, b) - cardValue(game, a))[0];
    if (bestHolder)
      reasons.push(`Put it on ${introduce(game, bestHolder)}, before combat so it counts this turn.`);
  }
  const [effect] = effects;
  if (effect?.op === 'levelUp')
    reasons.push(`Level ${effect.level} adds its next ability, and it stays that way.`);
  const does = whatItDoes(game, { ...card, zone: 'hand' } as Card, 2);
  if (does && label !== 'Equip') reasons.push(does);
  const victim = bestVictim(game, me, effects, id);
  if (victim) reasons.push(`The one to hit is ${introduce(game, victim)}.`);
  if (cost.life) reasons.push(`You have ${game.players[me].life} life, enough to spend some of it on this.`);
  if (price > 0) reasons.push(`It costs ${price} of your ${mana} mana, which would otherwise go unused.`);
  else if (cost.tap) reasons.push("It costs no mana, and it untaps next turn, so it's free value.");
  return reasons;
}

/** Why something in your hand isn't the play right now. */
function whyNotNow(game: Game, me: number, id: number): string {
  const card = game.cards[id];
  if (isType(card, 'Land'))
    return landsLeft(game, me) > 0
      ? 'you can still play it, but it wouldn’t change much'
      : 'you already played a land this turn';
  const verdict = canCast(game, me, id);
  const price = costValue(manaCostOf(game, me, card));
  const mana = manaAvailable(game, me);
  if (price > mana) return `not enough mana, with ${mana} left`;
  if (!verdict.ok && /right colors/.test(verdict.why))
    return "you don't have the right colors of mana for it";
  if (!verdict.ok) return verdict.why.replace(/\.$/, '').replace(/^\w/, (letter) => letter.toLowerCase());
  const { script } = faceOf(card);
  if (script.spell.some(({ op }) => op === 'counter'))
    return 'hold it: it only works in answer to a spell somebody else casts';
  const removes = everyEffect(script.spell).some(({ op }) => REMOVES.includes(op));
  const victim = bestVictim(game, me, script.spell, id);
  if (removes)
    return victim
      ? `hold it: the best target right now is only ${introduce(game, victim)}, and something worse will come`
      : 'hold it: nothing on the table is worth it yet';
  if (script.entersAs) return 'wait until you have a better creature to copy';
  if (script.spell.some(({ op }) => op === 'pump')) return 'it does its work during combat';
  return `it wouldn't do much right now. ${whatItDoes(game, card, 1)}`.trim();
}

/** The same card on the table and in hand is one option. */
function otherPlays(game: Game, me: number, best: Ranked, ranked: Ranked[]): Other[] {
  const mana = manaAvailable(game, me);
  const priceOf = ({ action }: Ranked) => {
    if (action.type === 'cast')
      return costValue(manaCostOf(game, me, game.cards[action.id], action.face)) + action.x;
    if (action.type === 'use')
      return costValue(faceOf(game.cards[action.id]).script.activated[action.ability].cost.mana);
    return 0;
  };
  const seen = new Set([describe(game, best.action)]);
  const others: Other[] = [];
  for (const option of ranked) {
    const { action, score } = option;
    const label = describe(game, action);
    if (action.type === 'pass' || score < 1.5 || seen.has(label)) continue;
    seen.add(label);
    others.push({ label, why: comparedTo(game, me, best, option, mana - priceOf(best), priceOf(option)) });
    if (others.length === 3) break;
  }
  return others;
}

/** What a land would do differently from the one the hint picked. */
function compareLands(game: Game, chosen: Card, other: Card): string {
  const [mine, theirs] = [chosen, other].map((card) => {
    const { mana, enters } = faceOf(card).script;
    const colors = new Set(mana.flatMap(({ units }) => units.flat()).filter((color) => color !== 'C'));
    return { tapped: !!enters.tapped, colors: colors.has('ID') || colors.has('OPP') ? 5 : colors.size };
  });
  if (mine.tapped && !theirs.tapped) return 'save it for a turn when you need the mana right away';
  if (theirs.tapped && !mine.tapped) return 'it can enter tapped, so it’s slower';
  if (theirs.colors < mine.colors) return 'it makes fewer colors of mana';
  return 'about as good, so either is fine';
}

/** The concrete thing the hinted play has over this one. */
function comparedTo(
  game: Game,
  me: number,
  { action: first }: Ranked,
  { action }: Ranked,
  left: number,
  price: number,
): string {
  const other = game.cards[(action as { id: number }).id];
  if (first.type === 'land')
    return action.type === 'land'
      ? compareLands(game, game.cards[first.id], other)
      : 'good too, but play the land first, because it can only make this easier';
  if (action.type === 'land') return 'also good, right after this';
  const does = whatItDoes(game, other, 1).replace(/^It/, 'it').replace(/\.$/, '') || 'a fine play';
  if (price <= left) return `${does}. You have enough mana to do this too, afterwards`;
  return `${does}. You can't afford both this turn, and ${whatTips(game, me, first, other, price)}`;
}

function whatTips(game: Game, me: number, first: Action, other: Card, price: number): string {
  const mana = manaAvailable(game, me);
  if (!('id' in first)) return 'moving on is better';
  const chosen = game.cards[first.id];
  const name = nick(game, chosen.id);
  const [mine, theirs] = [faceOf(chosen), faceOf(other)];
  if (chosen.commander) return 'your commander comes first';
  const victim = bestVictim(game, me, mine.script.spell, chosen.id);
  if (victim) return `stopping ${nick(game, victim.id)} can't wait`;
  if (mine.script.mana.length) return 'the extra mana now means you can do both sooner';
  if (isGameChanger(chosen) && !isGameChanger(other))
    return `${name} is one of the strongest cards in the format`;
  const wasted = mana - price;
  const chosenPrice = first.type === 'cast' ? costValue(manaCostOf(game, me, chosen, first.face)) : 0;
  if (wasted >= 2 && chosenPrice > price) return `this would leave ${wasted} mana unused`;
  const lands = countLands(game, me);
  const [ours, its] = [abilityStrength(mine, lands), abilityStrength(theirs, lands)];
  if (ours > its + 1) return `${name}'s abilities bring you more`;
  const size = ({ power = 0, toughness = 0 }: typeof mine) => power + toughness;
  const isBody = isType(chosen, 'Creature') && size(mine) >= 4;
  if (isBody && !isType(other, 'Creature'))
    return `${name} also gives you a ${mine.powerToughness} that can attack and block`;
  if (isBody && size(mine) > size(theirs)) return `${name} is bigger, a ${mine.powerToughness}`;
  return "it's close between them, so go with the one that fits your plan";
}

/** The reasons behind one play, most important first. */
export function explainPlay(game: Game, me: number, action: Action): string[] {
  switch (action.type) {
    case 'land':
      return explainLand(game, me, action.id, action.face);
    case 'cast':
      return explainCast(game, me, action);
    case 'use':
      return explainUse(game, me, action);
    default:
      return [];
  }
}

export interface Explained {
  why: string;
  others: Other[];
}

export function explainBest(game: Game, me: number, best: Ranked, ranked: Ranked[]): Explained {
  if (best.action.type === 'pass') return explainPass(game, me);
  const reasons = explainPlay(game, me, best.action);
  return { why: reasons.slice(0, 4).join(' ') || best.why, others: otherPlays(game, me, best, ranked) };
}

const either = (names: string[]) => names.join(' or ');

/** Moving on is a play too. This goes through what's left in your hand. */
function explainPass(game: Game, me: number): Explained {
  const { hand, command } = game.players[me];
  const mana = manaAvailable(game, me);
  const reasons = [
    mana
      ? `You have ${mana} mana left, but nothing it buys would help you enough right now.`
      : "You've used all your mana.",
  ];
  if (game.phase === 'main1') {
    const attack = planAttack(game, me);
    const names = [...new Set(attack.map(({ id }) => nick(game, id)))];
    reasons.push(
      names.length
        ? `Combat is next, and ${listed(names.slice(0, 3))} should attack.`
        : 'There may be no good attack, but it costs nothing to look.',
    );
  } else if (mana) reasons.push('It’s fine to end a turn with some mana unused.');
  const cards = [...new Map([...command, ...hand].map((id) => [nick(game, id), id])).values()].filter(
    (id) => !isType(game.cards[id], 'Land'),
  );
  if (!mana && game.active === me) {
    // Going through the hand would only say "you have no mana" over and over.
    const next = manaPerTurn(game, me) + 1;
    const plans = cards
      .filter((id) => costValue(manaCostOf(game, me, game.cards[id])) <= next)
      .sort((a, b) => worthOf(game, me, b).value - worthOf(game, me, a).value)
      .map((id) => nick(game, id));
    if (plans.length)
      reasons.push(
        `With a land next turn you'd have about ${next} mana, enough for ${either(plans.slice(0, 2))}.`,
      );
    return { why: reasons.join(' '), others: [] };
  }
  const others = cards
    .sort((a, b) => cardValue(game, game.cards[b]) - cardValue(game, game.cards[a]))
    .slice(0, 4)
    .map((id) => {
      const why = whyNotNow(game, me, id);
      const price = why.startsWith('not enough')
        ? ` (${costValue(manaCostOf(game, me, game.cards[id]))})`
        : '';
      return { label: nick(game, id) + price, why };
    });
  return { why: reasons.join(' '), others };
}

/** The strongest thing each opponent has, for judging when to spend an answer. */
export const threats = (game: Game, me: number): Card[] =>
  permanents(game)
    .filter((card) => card.controller !== me && !isType(card, 'Land'))
    .sort((a, b) => cardValue(game, b) - cardValue(game, a));
