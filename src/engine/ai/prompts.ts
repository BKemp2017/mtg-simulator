// Answers the questions the game asks: targets, discards, mulligans, modes.
import { countLands, faceOf, isType, manaValueOf, nameOf, permanents, statsOf } from '../state.ts';
import type { Answer, Game, Prompt, Target } from '../types.ts';
import { boardThreat, cardValue, totalWorth, weakensCreature } from './values.ts';

export function pickAnswer(game: Game, prompt: Prompt): Answer {
  const options = prompt.options ?? [];
  const me = prompt.player;
  if (prompt.op === 'convoke') return { targets: [] }; // it taps as few creatures as it can
  if (prompt.op === 'discardOrLose') {
    const { life, hand } = game.players[me];
    const cantAffordIt = life - (prompt.amount ?? 0) < 12 || hand.length > 5;
    if (!cantAffordIt) return { targets: [] };
    return pickAnswer(game, { ...prompt, op: undefined, min: prompt.max });
  }
  switch (prompt.kind) {
    case 'mulligan':
      return { yes: isGoodHand(game, me) };
    case 'respond':
    case 'manual':
      return {};
    case 'yesno':
      return { yes: prompt.op !== 'shock' || game.players[me].life > 12 };
    case 'mode':
      return { mode: bestMode(game, prompt) };
    case 'scry':
      return { targets: options.filter((option) => isDeadDraw(game, me, option.id)) };
  }
  if (prompt.intent === 'lose') {
    const worth = (option: Target) => keepValue(game, me, option.id);
    return { targets: [...options].sort((a, b) => worth(a) - worth(b)).slice(0, prompt.min) };
  }
  if (prompt.intent === 'keep') {
    const worth = ({ id }: Target) => {
      const card = game.cards[id];
      return prompt.op === 'fromHand'
        ? cardValue(game, card) + manaValueOf(card)
        : keepValue(game, me, id) + cardValue(game, card) * 0.3;
    };
    return { targets: [...options].sort((a, b) => worth(b) - worth(a)).slice(0, prompt.max) };
  }
  return { targets: bestTargets(game, prompt, options) };
}

function bestTargets(game: Game, prompt: Prompt, options: Target[]): Target[] {
  const scored = options
    .map((target) => ({ target, score: scoreTarget(game, prompt, target) }))
    .sort((a, b) => b.score - a.score);
  const worthwhile = scored.filter(({ score }) => score > 0).length;
  // Damage that can be split up goes on one target, so it's sure to kill something.
  const splitsDamage = prompt.op === 'damage' && prompt.amount && prompt.max > 3;
  const count = splitsDamage ? 1 : Math.max(prompt.min, Math.min(prompt.max, worthwhile));
  return scored.slice(0, count).map(({ target }) => target);
}

function scoreTarget(game: Game, prompt: Prompt, target: Target): number {
  const me = prompt.player;
  switch (target.kind) {
    case 'stack': {
      const item = game.stack.find((entry) => entry.id === target.id)!;
      return (item.controller === me ? -10 : 5) + manaValueOf(game.cards[item.card]);
    }
    case 'player':
      return scorePlayer(game, prompt, target.id);
    case 'card':
      return scoreCard(game, prompt, target.id);
  }
}

function scorePlayer(game: Game, prompt: Prompt, playerId: number): number {
  const isMe = playerId === prompt.player;
  if (prompt.intent !== 'harm') return isMe ? 5 : -5;
  if (isMe) return -50;
  const player = game.players[playerId];
  const amount = prompt.amount ?? 0;
  if (amount >= player.life && player.seat !== 'horde') return 100;
  const soloBonus = player.seat === 'dummy' || player.seat === 'horde' ? 3 : 0;
  return 2.5 + amount * 0.35 + boardThreat(game, playerId) * 0.03 + soloBonus;
}

function scoreCard(game: Game, prompt: Prompt, id: number): number {
  const card = game.cards[id];
  const value = cardValue(game, card);
  const mine = card.controller === prompt.player;
  switch (prompt.op) {
    case 'returnFromGraveyard':
      return value;
    case 'pick':
      return isType(card, 'Creature') ? statsOf(game, card).power : 0;
    case 'attach': {
      if (!mine) return isHarmfulAura(game, prompt) ? value : -value;
      const alreadyEquipped = permanents(game).some((other) => other.attached === card.id);
      return (card.commander ? 6 : 0) + value + (card.attacking ? 1 : 0) - (alreadyEquipped ? 3 : 0);
    }
  }
  if (prompt.intent === 'harm') {
    if (mine) return -value - 5;
    if (prompt.op === 'damage' && isType(card, 'Creature')) {
      const kills = (prompt.amount ?? 0) >= statsOf(game, card).toughness - card.damage;
      return kills ? value + 3 : value * 0.15;
    }
    if (prompt.op === 'tap' && card.tapped) return -1;
    return value;
  }
  if (prompt.op === 'untap') return mine && card.tapped ? value : 0;
  return mine ? value + (card.attacking ? 3 : 0) : -value;
}

const isHarmfulAura = (game: Game, prompt: Prompt) =>
  prompt.source !== undefined && weakensCreature(faceOf(game.cards[prompt.source]).script.statics);

/** How much I'd like to hold on to a card, when something has to go. */
function keepValue(game: Game, me: number, id: number): number {
  const card = game.cards[id];
  const lands = countLands(game, me);
  if (isType(card, 'Land')) {
    const inHand = game.players[me].hand.filter((other) => isType(game.cards[other], 'Land')).length;
    return lands + inHand < 6 ? 9 - lands * 0.5 : 2;
  }
  const manaValue = manaValueOf(card);
  // Discarding it is how you get to cast it for less.
  if (card.zone === 'hand' && faceOf(card).script.mayhem) return 1;
  const tooExpensive = manaValue > lands + 4 ? 3 : 0;
  const inPlay = card.zone === 'battlefield' ? cardValue(game, card) : 0;
  return Math.min(manaValue, 7) * 0.8 + 2 - tooExpensive + inPlay;
}

/** While scrying: would drawing this do nothing for the next few turns? */
function isDeadDraw(game: Game, me: number, id: number): boolean {
  const card = game.cards[id];
  const lands = countLands(game, me);
  if (isType(card, 'Land')) return lands >= 6;
  const manaValue = manaValueOf(card);
  return manaValue > lands + 3 || (lands < 3 && manaValue > 4);
}

/** Two to five lands, and something cheap to cast. After two mulligans, anything will do. */
function isGoodHand(game: Game, playerId: number): boolean {
  const { hand, mulligans } = game.players[playerId];
  if (mulligans >= 2) return true;
  const cards = hand.map((id) => game.cards[id]);
  const lands = cards.filter((card) => isType(card, 'Land')).length;
  const hasEarlyPlay = cards.some((card) => !isType(card, 'Land') && manaValueOf(card) <= 4);
  return lands >= 2 && lands <= 5 && hasEarlyPlay;
}

function bestMode(game: Game, prompt: Prompt): number {
  if (prompt.op === 'creatureType') return 0; // the list starts with the best one
  const item = game.stack.at(-1);
  const modal = item?.effects.find((effect) => effect.op === 'modal');
  if (!item || !modal) return 0;
  const name = nameOf(game, item.card);
  const worth = (prompt.modes ?? []).map((text) => {
    const mode = modal.modes.find((option) => option.text.replace(/~/g, name) === text);
    return mode ? totalWorth(game, mode.effects, prompt.player, item.card) : 0;
  });
  return Math.max(0, worth.indexOf(Math.max(...worth)));
}
