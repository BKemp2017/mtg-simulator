// Explains answers to the game's questions: what to discard, what to target, whether to say yes.
import { describe, pickAnswer, rankActions } from '../ai.ts';
import { isFromHand } from '../ai/prompts.ts';
import { cardValue } from '../ai/values.ts';
import type { Discard, Reason } from '../ai/worth.ts';
import { isEvasive, manaPerTurn, rankDiscards, unlockedBy, worthOf } from '../ai/worth.ts';
import { costValue } from '../cards.ts';
import { manaAvailable } from '../mana.ts';
import { countLands, creatureTypesOf, faceOf, isType, manaValueOf, statsOf } from '../state.ts';
import type { Card, Game, Prompt, Target } from '../types.ts';
import type { Other } from './plays.ts';
import { bestVictim, introduce, threats } from './plays.ts';
import { capitalize, listed, nick, phrasesFor, plural, whatItDoes } from './summary.ts';

export interface ChoiceHint {
  nudge: string;
  answer: string;
  why: string;
  others?: Other[];
  ids?: number[];
}

const sentence = (text: string) => `${capitalize(text)}.`;
const best = (reasons: Reason[], most: number) =>
  reasons
    .filter(({ weight }) => weight > 0)
    .sort((a, b) => b.weight - a.weight)
    .slice(0, most)
    .map(({ text }) => text);

// ---- Giving something up ----

/** Why this is the one to let go. */
export function whyDiscard({ worth, gains }: Discard, count: number): string {
  const against = worth.reasons
    .filter(({ weight }) => weight < 0)
    .sort((a, b) => a.weight - b.weight)
    .map(({ text }) => text);
  const parts = [...gains.sort((a, b) => b.weight - a.weight).map(({ text }) => text), ...against];
  const [strongest] = best(worth.reasons, 1);
  if (!against.length && strongest)
    parts.push(
      count > 1
        ? `${strongest}, but the rest of your hand does more for you`
        : `${strongest}, but it's all you have`,
    );
  if (!strongest && !against.length) parts.push('it has the least going for it of the cards you hold');
  return parts.slice(0, 3).map(sentence).join(' ');
}

/** Why a card is worth holding on to. */
export const whyKeep = (game: Game, me: number, id: number): string =>
  best(worthOf(game, me, id).reasons, 2)
    .join('. ')
    .replace(/\. it/g, '. It') || 'it does more for you';

function discardHint(game: Game, me: number, prompt: Prompt): ChoiceHint {
  const ids = prompt.options!.map(({ id }) => id);
  const ranked = rankDiscards(game, me, ids, prompt.op === 'connive');
  const count = pickAnswer(game, prompt).targets?.length ?? 0;
  if (!count) return { nudge: 'Which card would you miss least?', answer: 'Choose nothing.', why: '' };
  const gone = ranked.slice(0, count);
  const kept = ranked
    .slice(count)
    .sort((a, b) => b.worth.value - a.worth.value)
    .slice(0, 3);
  const why =
    gone.length === 1
      ? whyDiscard(gone[0], ids.length)
      : gone
          .slice(0, 3)
          .map((discard) => `${nick(game, discard.id)}: ${whyDiscard(discard, ids.length)}`)
          .join(' ');
  const [top] = kept;
  return {
    nudge: top
      ? 'Ask two things about each card: when could I cast it, and how much would it change the game?'
      : 'Which card would you miss least?',
    answer: `${prompt.kind === 'bottom' ? 'Put back' : 'Discard'} ${listed(gone.map(({ id }) => nick(game, id)))}.`,
    why,
    others: kept.map(({ id }) => ({ label: `Keep ${nick(game, id)}`, why: whyKeep(game, me, id) })),
    ids: gone.map(({ id }) => id),
  };
}

function sacrificeHint(game: Game, me: number, prompt: Prompt, ids: number[]): ChoiceHint {
  const others = prompt
    .options!.filter(({ id }) => !ids.includes(id))
    .sort((a, b) => cardValue(game, game.cards[b.id]) - cardValue(game, game.cards[a.id]))
    .slice(0, 2);
  const [first] = ids;
  return {
    nudge: 'Which one would you miss least?',
    answer: `Give up ${listed(ids.map((id) => nick(game, id)))}.`,
    why:
      first === undefined ? '' : `It's the least valuable of these. ${whatItDoes(game, game.cards[first])}`,
    others: others.map(({ id }) => ({
      label: `Keep ${nick(game, id)}`,
      why: whatItDoes(game, game.cards[id]).replace(/^It/, 'it').replace(/\.$/, '') || "it's worth more",
    })),
    ids,
  };
}

// ---- Picking something ----

/** What a card you could take or copy brings, compared with the next best. */
function keepHint(game: Game, me: number, prompt: Prompt, ids: number[]): ChoiceHint {
  if (!ids.length)
    return { nudge: 'Is any of these worth it?', answer: 'Choose nothing.', why: 'None of these helps you.' };
  const free = prompt.op === 'castNow' || prompt.op === 'fromHand';
  const reasonFor = (id: number) => {
    const card = game.cards[id];
    if (prompt.op === 'enterAs' || prompt.op === 'legend' || card.zone === 'battlefield')
      return whatItDoes(game, card);
    const worth = best(worthOf(game, me, id).reasons, 2)
      .map(sentence)
      .join(' ');
    return free ? `${whatItDoes(game, card)} You save its cost of ${manaValueOf(card)} mana.` : worth;
  };
  const value = (id: number) =>
    prompt.op === 'enterAs' ? cardValue(game, game.cards[id]) : worthOf(game, me, id).value;
  const others = prompt
    .options!.map(({ id }) => id)
    .filter((id) => !ids.includes(id))
    .sort((a, b) => value(b) - value(a))
    .slice(0, 2);
  const label = prompt.op === 'enterAs' ? 'Copy' : prompt.op === 'castNow' ? 'Cast' : 'Take';
  return {
    nudge: 'What is your plan missing right now: mana, cards, or a way to win?',
    answer: `${prompt.op === 'legend' ? 'Keep' : label} ${listed(ids.map((id) => nick(game, id)))}.`,
    why: ids.slice(0, 2).map(reasonFor).join(' '),
    others: others.map((id) => ({
      label: nick(game, id),
      why: reasonFor(id).replace(/^It/, 'it').replace(/\.$/, '') || 'it does less for you here',
    })),
    ids,
  };
}

const HARMS: Record<string, string> = {
  destroy: 'Destroy',
  exile: 'Exile',
  damage: 'Hit',
  steal: 'Take',
  tap: 'Tap',
  bounce: 'Send back',
  shuffleAway: 'Shuffle away',
  fight: 'Fight',
  goad: 'Goad',
};

function harmHint(game: Game, me: number, prompt: Prompt, targets: Target[]): ChoiceHint {
  const cards = targets.filter(({ kind }) => kind === 'card').map(({ id }) => game.cards[id]);
  const [card] = cards;
  const nudge = 'Look across the table: what would beat you if the game went on two more turns?';
  if (!card) {
    const [target] = targets;
    if (target?.kind !== 'player')
      return {
        nudge,
        answer: targets.length ? 'Choose that spell.' : 'Choose nothing.',
        why: 'There is nothing better to aim at.',
      };
    const player = game.players[target.id];
    const rivals = game.players.filter((other) => other.id !== me && !other.lost && other.id !== player.id);
    const amount = prompt.amount ?? 0;
    const why =
      amount && amount >= player.life
        ? `They have ${player.life} life left, so this knocks them out.`
        : `They're at ${player.life} life with ${plural(player.hand.length, 'card')} in hand${rivals.length ? ', and they have the board you most need to slow down' : ''}.`;
    return { nudge, answer: `Choose ${target.id === me ? 'yourself' : player.name}.`, why };
  }
  const options = prompt.options!.filter(
    ({ kind, id }) => kind === 'card' && !cards.some((other) => other.id === id),
  );
  const next = options
    .map(({ id }) => game.cards[id])
    .filter((other) => other.controller !== me)
    .sort((a, b) => cardValue(game, b) - cardValue(game, a))
    .slice(0, 2);
  const owner = game.players[card.controller];
  const reasons = [
    card.controller === me
      ? 'There is nothing of theirs it can reach, so give up the least valuable of yours.'
      : `It's the most dangerous thing on ${owner.name}'s side that this can reach.`,
    whatItDoes(game, card),
  ];
  if (card.commander) reasons.push(`It's their commander, so casting it again will cost them 2 more mana.`);
  if (prompt.op === 'damage' && isType(card, 'Creature') && prompt.amount) {
    const left = statsOf(game, card).toughness - card.damage;
    reasons.push(
      prompt.amount >= left
        ? `${prompt.amount} damage is enough to kill it.`
        : `It won't die to ${prompt.amount} damage, though.`,
    );
  }
  return {
    nudge,
    answer: `${HARMS[prompt.op ?? ''] ?? 'Choose'} ${listed(cards.map(({ id }) => nick(game, id)))}.`,
    why: reasons.filter(Boolean).join(' '),
    others: next.map((other) => ({
      label: nick(game, other.id),
      why: `less of a threat. ${whatItDoes(game, other, 1)}`.replace(/\.?\s*$/, ''),
    })),
    ids: cards.map(({ id }) => id),
  };
}

const EVADES: Record<string, string> = {
  unblockable: "it can't be blocked",
  flying: 'it flies over most blockers',
  menace: 'it takes two creatures to block it',
  trample: 'extra damage tramples through',
  fear: 'few creatures can block it',
  intimidate: 'few creatures can block it',
};

/** Which of yours gets a bonus. */
function helpHint(game: Game, me: number, prompt: Prompt, targets: Target[]): ChoiceHint {
  const [target] = targets;
  const nudge = 'Which of your creatures is most likely to get through and make it count?';
  if (prompt.op === 'convoke')
    return {
      nudge: 'Do any of your creatures have something better to do this turn?',
      answer: 'Tap creatures that aren’t going to attack or block. Otherwise choose none.',
      why: 'A tapped creature can’t attack or block, but each one saves you a mana.',
    };
  if (!target) return { nudge, answer: 'Choose nothing.', why: 'Nothing here is worth choosing.' };
  if (target.kind === 'player' && target.id !== me) {
    const { name, life, library } = game.players[target.id];
    return {
      nudge: 'Which opponent do you want to slow down, or take something from?',
      answer: `Choose ${name}.`,
      why: `This takes something from the player you pick. ${name} has ${plural(library.length, 'card')} left in their library and ${life} life.`,
    };
  }
  if (target.kind !== 'card')
    return {
      nudge,
      answer: target.kind === 'player' ? 'Choose yourself.' : 'Choose that one.',
      why: 'It only helps the player who gets it, so it should be you.',
    };
  const card = game.cards[target.id];
  if (card.zone === 'graveyard') return { ...keepHint(game, me, prompt, [card.id]), nudge };
  const evasion = isEvasive(game, card);
  const reasons = [`${introduce(game, card)} makes the most of it.`];
  if (evasion && isType(card, 'Creature'))
    reasons.push(`${capitalize(EVADES[evasion])}, so any extra power turns into damage.`);
  else if (isType(card, 'Creature'))
    reasons.push("It's the strongest creature you have here, so it's the one that decides fights.");
  const alsoGrows = game.stack.at(-1)?.effects.some(({ op }) => op === 'connive' || op === 'counters');
  if (alsoGrows && isType(card, 'Creature'))
    reasons.push('+1/+1 counters stay, so build up a creature you expect to keep.');
  if (card.commander)
    reasons.push(
      'It’s your commander: 21 combat damage from it knocks a player out, whatever their life total.',
    );
  const others = prompt
    .options!.filter(({ kind, id }) => kind === 'card' && id !== card.id && game.cards[id].controller === me)
    .map(({ id }) => game.cards[id])
    .sort((a, b) => cardValue(game, b) - cardValue(game, a))
    .slice(0, 2)
    .map((other) => ({ label: nick(game, other.id), why: comparedTo(game, card, other) }));
  return {
    nudge,
    answer: `Choose ${listed(targets.map(({ id }) => nick(game, id)))}.`,
    why: reasons.join(' '),
    others,
    ids: targets.map(({ id }) => id),
  };
}

function comparedTo(game: Game, chosen: Card, other: Card): string {
  if (!isType(other, 'Creature')) return 'it isn’t a creature';
  const [mine, theirs] = [statsOf(game, chosen), statsOf(game, other)];
  if (isEvasive(game, chosen) && !isEvasive(game, other))
    return 'it’s easier to block, so the bonus could be wasted';
  if (other.tapped && !chosen.tapped) return "it's tapped, so it can't use the bonus now";
  if (theirs.power < mine.power)
    return `it's smaller, ${theirs.power}/${theirs.toughness} against ${mine.power}/${mine.toughness}`;
  return 'its abilities matter less right now';
}

// ---- Yes or no ----

function yesNoHint(game: Game, me: number, prompt: Prompt, yes: boolean): ChoiceHint {
  const source = game.cards[prompt.source ?? -1];
  const { life, hand } = game.players[me];
  const mana = manaAvailable(game, me);
  const nudge = 'What does saying yes cost you, and what do you get for it?';
  if (prompt.op === 'commandZone' && source) {
    const price = manaValueOf(source) + 2 * (game.players[me].timesCast[source.id] ?? 0);
    const make = manaPerTurn(game, me);
    return {
      nudge: 'Do you want to cast your commander again?',
      answer: 'Say yes.',
      why: `From the command zone you can cast it again for ${price} mana, and you make ${make} a turn${price <= make ? ', so as soon as your next turn' : ''}. In the graveyard or exile you'd need another card to get it back.`,
    };
  }
  if (prompt.op === 'shock' && source) {
    const unlocks = unlockedBy(game, me, source).map((id) => nick(game, id));
    const why = unlocks.length
      ? `Untapped, it lets you cast ${listed(unlocks.slice(0, 2))} right now.`
      : 'You have nothing to spend the extra mana on this turn, so let it untap by itself next turn.';
    return {
      nudge: 'Would you use this mana before your next turn?',
      answer: yes ? 'Pay the life.' : 'Let it enter tapped.',
      why: `${why} You're at ${life} life${yes ? ', so 2 is a small price' : ''}.`,
    };
  }
  const item = game.stack.at(-1);
  const effect = item?.effects[item.step];
  const effects = effect?.op === 'may' ? effect.effects : [];
  const does = phrasesFor(effects, 3);
  const reasons = does.length ? [`It ${listed(does)}.`] : [];
  if (effects[0]?.op === 'pay') {
    const price = costValue(effects[0].mana);
    reasons.push(`It costs ${price} of your ${mana} mana.`);
  } else if (effects[0]?.op === 'discard') {
    const [first] = rankDiscards(game, me, hand, false);
    if (first) reasons.push(`You'd trade in ${nick(game, first.id)}. ${whyDiscard(first, hand.length)}`);
  } else if (prompt.op === 'exileCause') {
    const cause = game.cards[item?.cause?.card ?? -1];
    const cashesIn =
      source && faceOf(source).script.activated.some(({ effects }) => effects[0]?.op === 'cashIn');
    if (cause && source && !cashesIn)
      reasons.push(
        `${nick(game, cause.id)} would only sit in your graveyard, and this gives you another chance to play it.`,
      );
    if (cause && cashesIn)
      reasons.push(
        `${nick(game, cause.id)} is already in your graveyard. Exiled, ${nick(game, source.id)} can turn it into ${isType(cause, 'Land') ? 'a Treasure' : 'a 2/2 Rogue'} later.`,
      );
  } else reasons.push('It costs you nothing.');
  return { nudge, answer: yes ? 'Say yes.' : 'Say no.', why: reasons.join(' ') };
}

function modeHint(game: Game, me: number, prompt: Prompt, mode: number): ChoiceHint {
  const chosen = prompt.modes?.[mode] ?? '';
  if (prompt.op === 'creatureType') {
    const { library, hand, battlefield, command } = game.players[me];
    const count = (type: string) =>
      [...library, ...hand, ...battlefield, ...command].filter((id) =>
        creatureTypesOf(game.cards[id]).includes(type),
      ).length;
    const second = prompt.modes?.[1];
    return {
      nudge: 'Which creature type shows up most in your deck?',
      answer: `Choose ${chosen}.`,
      why: `Your deck has ${plural(count(chosen), `${chosen} card`)}${second ? `, and only ${count(second)} with the next type, ${second}` : ''}, so more of your cards will benefit.`,
    };
  }
  const item = game.stack.at(-1);
  const modal = item?.effects.find((effect) => effect.op === 'modal');
  const effectsOf = (text: string) =>
    modal?.modes.find((option) => option.text.replace(/~/g, faceOf(game.cards[item!.card]).name) === text)
      ?.effects ?? [];
  const reasonFor = (text: string) => {
    const effects = effectsOf(text);
    const victim = bestVictim(game, me, effects, item?.card ?? 0);
    const does = listed(phrasesFor(effects));
    if (victim) return `it ${does}, and the best target is ${introduce(game, victim)}`;
    return does ? `it ${does}` : 'it does the most as things stand';
  };
  return {
    nudge: 'Go through the options one at a time: what would each one actually change right now?',
    answer: `Choose “${chosen}”`,
    why: sentence(reasonFor(chosen)),
    others: prompt.modes
      ?.filter((text) => text !== chosen && text !== 'No more')
      .slice(0, 3)
      .map((text) => ({
        label: `“${text.replace(/\.$/, '')}”`,
        why: `${reasonFor(text)}, which matters less right now`,
      })),
  };
}

/** Somebody did something, and you have an instant. */
function respondHint(game: Game, me: number): ChoiceHint {
  const spell = game.stack.at(-1);
  const what = spell && game.cards[spell.card];
  const instants = rankActions(game, me).filter(
    ({ action }) => action.type === 'cast' || action.type === 'use',
  );
  const [play] = instants;
  const reasons: string[] = [];
  if (what) reasons.push(`They're casting ${nick(game, what.id)}. ${whatItDoes(game, what)}`.trim());
  const nudge = 'Is anything on the table scary enough to spend a card on right now?';
  if (play && play.score >= 6 && 'id' in play.action) {
    const card = game.cards[play.action.id];
    const victim = bestVictim(game, me, faceOf(card).script.spell, card.id);
    if (victim)
      reasons.push(
        `${nick(game, card.id)} can take out ${introduce(game, victim)}. ${whatItDoes(game, victim, 1)}`,
      );
    else reasons.push(whatItDoes(game, card));
    return { nudge, answer: `${describe(game, play.action)}.`, why: reasons.join(' '), ids: [card.id] };
  }
  const [worst] = threats(game, me);
  reasons.push(
    worst
      ? `The scariest thing you can see is ${introduce(game, worst)}, and that isn't worth your card yet. You draw removal rarely in a 100-card deck, so save it for something that would beat you.`
      : "There's nothing on the table worth answering yet, so save your cards.",
  );
  return { nudge, answer: 'Let it happen.', why: reasons.join(' ') };
}

function mulliganHint(game: Game, me: number, yes: boolean): ChoiceHint {
  const { hand } = game.players[me];
  const cards = hand.map((id) => game.cards[id]);
  const lands = cards.filter((card) => isType(card, 'Land'));
  const early = cards
    .filter((card) => !isType(card, 'Land') && manaValueOf(card) <= 3)
    .sort((a, b) => manaValueOf(a) - manaValueOf(b));
  const strongest = hand
    .filter((id) => !isType(game.cards[id], 'Land'))
    .sort((a, b) => worthOf(game, me, b).value - worthOf(game, me, a).value)[0];
  const reasons = [
    lands.length < 2
      ? `It has only ${plural(lands.length, 'land')}, so you'd need luck just to play your cards.`
      : lands.length > 5
        ? `It has ${lands.length} lands and almost nothing to spend them on.`
        : `It has ${lands.length} lands. Three or four is ideal, because you want one to play every turn at the start.`,
    early.length && lands.length < 2
      ? `Even your cheapest cards (${listed(early.slice(0, 3).map((card) => nick(game, card.id)))}) would sit in your hand while you wait for lands.`
      : early.length
        ? `You can cast ${listed(early.slice(0, 3).map((card) => `${nick(game, card.id)} (${manaValueOf(card)})`))} in the first turns.`
        : 'Nothing in it can be cast in the first three turns.',
  ];
  if (strongest !== undefined && yes)
    reasons.push(`${nick(game, strongest)} is the card to build toward: ${whyKeep(game, me, strongest)}.`);
  return {
    nudge: 'Count your lands, then ask: what do I cast on turns 2 and 3?',
    answer: yes ? 'Keep it.' : 'Take a mulligan.',
    why: reasons.join(' '),
  };
}

function scryHint(game: Game, me: number, prompt: Prompt, ids: number[]): ChoiceHint {
  const lands = countLands(game, me);
  const about = (id: number) => {
    const { reasons } = worthOf(game, me, id);
    const [first] = [...reasons].sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight));
    return first?.text ?? 'it does little here';
  };
  const kept = prompt.options!.map(({ id }) => id).filter((id) => !ids.includes(id));
  return {
    nudge: `You have ${plural(lands, 'land')}. Do you need more, or something to cast?`,
    answer: ids.length ? `Send away ${listed(ids.map((id) => nick(game, id)))}.` : 'Keep them all.',
    why: (ids.length ? ids : kept)
      .slice(0, 2)
      .map((id) => `${nick(game, id)}: ${about(id)}.`)
      .join(' '),
    others: ids.length
      ? kept.slice(0, 2).map((id) => ({ label: `Keep ${nick(game, id)}`, why: about(id) }))
      : [],
    ids,
  };
}

/** Court of Ambition and the like: cards or life? */
function discardOrLoseHint(game: Game, me: number, prompt: Prompt, ids: number[]): ChoiceHint {
  const { life } = game.players[me];
  const price = prompt.amount ?? 0;
  const nudge = 'What is worth more to you right now: the life, or the cards?';
  if (!ids.length)
    return {
      nudge,
      answer: `Take the ${price} damage.`,
      why: `You'd still have ${life - price} life, and a card can win you the game while a few points of life rarely do.`,
    };
  return {
    nudge,
    answer: `Discard ${listed(ids.map((id) => nick(game, id)))}.`,
    why: `You're at ${life} life, so ${price} more is a lot to lose. ${whyDiscard(rankDiscards(game, me, ids, false)[0], 2)}`,
    ids,
  };
}

export function choiceHint(game: Game, me: number, prompt: Prompt): ChoiceHint {
  const { yes, mode = 0, targets = [] } = pickAnswer(game, prompt);
  const ids = targets.filter(({ kind }) => kind === 'card').map(({ id }) => id);
  switch (prompt.kind) {
    case 'mulligan':
      return mulliganHint(game, me, !!yes);
    case 'yesno':
      return yesNoHint(game, me, prompt, !!yes);
    case 'mode':
      return modeHint(game, me, prompt, mode);
    case 'respond':
      return respondHint(game, me);
    case 'manual':
      return {
        nudge: 'Read the text slowly, one sentence at a time.',
        answer:
          'Right-click any card, or use the player menus, to move cards, change life or make tokens. Then press Done.',
        why: "This card does something the game doesn't automate.",
      };
    case 'scry':
      return scryHint(game, me, prompt, ids);
  }
  if (prompt.op === 'discardOrLose') return discardOrLoseHint(game, me, prompt, ids);
  if (prompt.intent === 'lose')
    return isFromHand(game, prompt) ? discardHint(game, me, prompt) : sacrificeHint(game, me, prompt, ids);
  if (prompt.intent === 'keep') return keepHint(game, me, prompt, ids);
  if (prompt.intent === 'harm') return harmHint(game, me, prompt, targets);
  return helpHint(game, me, prompt, targets);
}
