// Effects that move cards between zones: drawing, discarding, searching, returning.
import { hasKeyword, isType, lastKnownOf, matches, nameOf, statics, statsOf } from '../../state.ts';
import type { Card, Game } from '../../types.ts';
import { payMana } from '../costs.ts';
import { say } from '../log.ts';
import { ask } from '../prompts.ts';
import { random, shuffleLibrary } from '../random.ts';
import { asTargets } from '../targets.ts';
import { fireTriggers } from '../triggers.ts';
import { discard, drawCards, mill, move, putInGraveyard } from '../zones.ts';
import type { EffectOf, EffectRun, Outcome } from './run.ts';
import { affectedCards, plural, resolveAmount } from './run.ts';

export function draw(run: EffectRun, effect: EffectOf<'draw'>) {
  drawCards(run.game, run.player.id, resolveAmount(run, effect.amount));
}

export function millCards(run: EffectRun, effect: EffectOf<'mill'>) {
  mill(run.game, run.player, resolveAmount(run, effect.amount));
}

/** Scry and surveil: look at the top cards and send some away. */
export function lookAtTop(run: EffectRun, effect: EffectOf<'scry' | 'surveil'>): Outcome {
  const { game, item, player, reply } = run;
  const scrying = effect.op === 'scry';
  const count = Math.min(resolveAmount(run, effect.amount), player.library.length);
  if (!count) return;
  if (!reply) {
    ask(game, {
      player: player.id,
      kind: 'scry',
      title: scrying
        ? `Scry ${count}: which cards go to the bottom?`
        : `Surveil ${count}: which cards go to the graveyard?`,
      text: "Pick the cards you don't want to draw. The rest stay on top.",
      source: item.card,
      options: asTargets(player.library.slice(-count).reverse()),
      min: 0,
      max: count,
      surveil: !scrying,
      intent: 'lose',
    });
    return 'waiting';
  }
  for (const target of reply.targets ?? [])
    move(game, target.id, scrying ? 'library' : 'graveyard', { bottom: true });
  say(game, player.id, `${scrying ? 'scries' : 'surveils'} ${count}.`);
}

export function discardCards(run: EffectRun, effect: EffectOf<'discard'>): Outcome {
  const { game, item, player, reply } = run;
  const { filter } = effect;
  const choices = filter
    ? player.hand.filter((id) => matches(game, game.cards[id], filter, player.id))
    : player.hand.slice();
  const count = Math.min(resolveAmount(run, effect.amount), choices.length);
  if (!count) return;
  if (effect.hand || count === choices.length) {
    for (const id of choices) discard(game, player.id, id);
  } else if (effect.random) {
    for (let i = 0; i < count; i++)
      discard(game, player.id, player.hand[Math.floor(random(game) * player.hand.length)]);
  } else if (!reply) {
    ask(game, {
      player: player.id,
      kind: 'cards',
      title: `Discard ${count} card${count > 1 ? 's' : ''}`,
      text: item.text,
      source: item.card,
      options: asTargets(choices),
      min: count,
      max: count,
      intent: 'lose',
      op: 'discard',
    });
    return 'waiting';
  } else {
    for (const target of reply.targets ?? []) discard(game, player.id, target.id);
  }
  item.previousAmount += count;
}

/** 701.50a: draw, then discard. The creature gets a +1/+1 counter for each nonland card discarded. */
export function connive(run: EffectRun, effect: EffectOf<'connive'>): Outcome {
  const { game, item, reply } = run;
  const creature = conniver(run, effect);
  if (!creature) return;
  const player = game.players[creature.controller];
  if (player.seat === 'dummy' || player.seat === 'horde') return;
  const amount = resolveAmount(run, effect.amount);
  if (amount <= 0) return;
  if (!reply) {
    // Leader, Super-Genius: "instead you draw a card, then that creature connives".
    const extra = statics(game).filter(
      ({ source, ability }) => ability.kind === 'drawBeforeConnive' && source.controller === player.id,
    );
    drawCards(game, player.id, amount + extra.length);
  }
  const count = Math.min(amount, player.hand.length);
  if (!reply && player.hand.length > count) {
    const name = nameOf(game, creature.id);
    ask(game, {
      player: player.id,
      kind: 'cards',
      title: `${name} connives: discard ${count === 1 ? 'a card' : `${count} cards`}`,
      text: `You drew first. For each card you discard that isn't a land, ${name} gets a +1/+1 counter.`,
      source: creature.id,
      options: asTargets(player.hand),
      min: count,
      max: count,
      intent: 'lose',
      op: 'connive',
    });
    return 'waiting';
  }
  const discarded = reply?.targets?.map((target) => target.id) ?? player.hand.slice();
  const nonlands = discarded.filter((id) => !isType(game.cards[id], 'Land')).length;
  for (const id of discarded) discard(game, player.id, id);
  if (nonlands && creature.zone === 'battlefield') {
    creature.counters['+1/+1'] = (creature.counters['+1/+1'] ?? 0) + nonlands;
    say(
      game,
      player.id,
      `${nameOf(game, creature.id)} connives and gets ${plural(nonlands, '+1/+1 counter')}.`,
      creature.id,
    );
  }
  item.previousAmount = nonlands;
  fireTriggers(game, 'connives', { player: player.id, card: creature });
}

/** 701.50b: a creature that already left still connives, but a target that left is no longer legal. */
function conniver(run: EffectRun, { to }: EffectOf<'connive'>): Card | undefined {
  const [here] = affectedCards(run, to);
  if (here || to.sel !== 'ref') return here;
  if (to.ref === 'self') return run.source;
  return to.ref === 'cause' ? run.game.cards[run.item.cause?.card ?? -1] : undefined;
}

export function sacrifice(run: EffectRun, effect: EffectOf<'sacrifice'>): Outcome {
  const { game, item, player, reply } = run;
  let choices = player.battlefield
    .map((id) => game.cards[id])
    .filter((card) => matches(game, card, effect.filter, player.id, item.card));
  if (effect.greatest && choices.length) {
    const most = Math.max(...choices.map((card) => statsOf(game, card).power));
    choices = choices.filter((card) => statsOf(game, card).power === most);
  }
  const count = Math.min(resolveAmount(run, effect.amount), choices.length);
  if (!count) return;
  if (!reply && choices.length > count) {
    ask(game, {
      player: player.id,
      kind: 'cards',
      title: `Sacrifice ${count === 1 ? 'one' : count}`,
      text: item.text,
      source: item.card,
      options: asTargets(choices.map((card) => card.id)),
      min: count,
      max: count,
      intent: 'lose',
      op: 'sacrifice',
    });
    return 'waiting';
  }
  const ids = reply?.targets?.map((target) => target.id) ?? choices.map((card) => card.id);
  for (const id of ids) fireTriggers(game, 'sacrificed', { card: game.cards[id], player: player.id });
  item.lastKnown = lastKnownOf(game, game.cards[ids[0]]);
  putInGraveyard(game, ids, 'is sacrificed');
}

/** With many copies of one card in the library, show no more of them than could be taken. */
function withoutRepeats(game: Game, ids: number[], most: number) {
  const shown = new Map<string, number>();
  return ids
    .filter((id) => {
      const definition = game.cards[id].def;
      const already = shown.get(definition) ?? 0;
      shown.set(definition, already + 1);
      return already < most;
    })
    .sort((a, b) => nameOf(game, a).localeCompare(nameOf(game, b)));
}

export function searchLibrary(run: EffectRun, effect: EffectOf<'search'>): Outcome {
  const { game, item, player, reply } = run;
  const matching = player.library.filter((id) => matches(game, game.cards[id], effect.filter, player.id));
  if (!reply && matching.length) {
    ask(game, {
      player: player.id,
      kind: 'cards',
      title: `Search your library: choose ${effect.amount > 1 ? `up to ${effect.amount}` : 'a card'}`,
      text: item.text,
      source: item.card,
      options: asTargets(withoutRepeats(game, matching, effect.amount)),
      min: 0,
      max: Math.min(effect.amount, matching.length),
      intent: 'keep',
      op: 'search',
    });
    return 'waiting';
  }
  const found = reply?.targets ?? [];
  // A card that goes on top has to wait until after the shuffle.
  if (effect.destination !== 'top')
    for (const target of found)
      move(game, target.id, effect.destination, { tapped: effect.tapped, controller: player.id });
  shuffleLibrary(game, player);
  if (effect.destination === 'top') for (const target of found) move(game, target.id, 'library');
  say(
    game,
    player.id,
    found.length && effect.destination === 'battlefield'
      ? `searches for ${found.map((target) => nameOf(game, target.id)).join(', ')} and shuffles.`
      : 'searches their library and shuffles.',
  );
}

export function putFromHand(run: EffectRun, effect: EffectOf<'fromHand'>): Outcome {
  const { game, item, player, reply } = run;
  const choices = player.hand.filter((id) => matches(game, game.cards[id], effect.filter, player.id));
  if (!choices.length) return;
  if (!reply) {
    ask(game, {
      player: player.id,
      kind: 'cards',
      title: 'Put a card from your hand onto the battlefield',
      text: item.text,
      source: item.card,
      options: asTargets(choices),
      min: 0,
      max: 1,
      intent: 'keep',
      op: 'fromHand',
    });
    return 'waiting';
  }
  for (const target of reply.targets ?? []) {
    move(game, target.id, 'battlefield', { tapped: effect.tapped, controller: player.id });
    if (effect.attacking && item.cause?.def) game.cards[target.id].attacking = item.cause.def;
    say(
      game,
      player.id,
      `puts ${nameOf(game, target.id)} onto the battlefield${effect.attacking ? ', attacking' : ''} for free.`,
      target.id,
    );
  }
}

export function returnFromGraveyard(run: EffectRun, effect: EffectOf<'returnFromGraveyard'>) {
  const { game, item } = run;
  for (const target of run.targets ?? []) {
    if (game.cards[target.id].zone !== 'graveyard') continue;
    say(game, item.controller, `returns ${nameOf(game, target.id)} from the graveyard.`, target.id);
    if (effect.destination === 'battlefield')
      move(game, target.id, 'battlefield', { tapped: effect.tapped, controller: item.controller });
    else move(game, target.id, effect.destination === 'hand' ? 'hand' : 'library');
  }
}

export function exileGraveyard(run: EffectRun) {
  for (const id of run.player.graveyard.slice()) move(run.game, id, 'exile');
}

export function counterSpell(run: EffectRun, effect: EffectOf<'counter'>) {
  const { game, item } = run;
  for (const target of run.targets ?? []) {
    const spell = game.stack.find((entry) => entry.id === target.id);
    if (!spell) continue;
    const card = game.cards[spell.card];
    if (hasKeyword(game, card, 'uncounterable')) {
      say(game, spell.controller, `${nameOf(game, card.id)} can't be countered.`);
      continue;
    }
    if (effect.unless && payMana(game, spell.controller, [String(effect.unless)])) {
      say(game, spell.controller, `pays {${effect.unless}} to save ${nameOf(game, card.id)}.`);
      continue;
    }
    game.stack = game.stack.filter((entry) => entry !== spell);
    say(game, item.controller, `counters ${nameOf(game, card.id)}.`, card.id);
    move(game, card.id, 'graveyard');
  }
}
