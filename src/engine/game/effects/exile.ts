// Exiling cards to play them later, casting things right away, and cards that come back by themselves.
import { planMana } from '../../mana.ts';
import { getDef } from '../../cards.ts';
import { faceOf, isType, nameOf } from '../../state.ts';
import type { Card } from '../../types.ts';
import { castSpell } from '../casting.ts';
import { canPayExtras, manaCostOf } from '../costs.ts';
import { say } from '../log.ts';
import { ask } from '../prompts.ts';
import { shuffleLibrary } from '../random.ts';
import { asTargets, hasTargets } from '../targets.ts';
import { move } from '../zones.ts';
import { insertEffects } from './insert.ts';
import type { EffectOf, EffectRun, Outcome } from './run.ts';
import { affectedCards, plural, resolveAmount } from './run.ts';

function exileCard({ game, item }: EffectRun, id: number, faceDown = false) {
  move(game, id, 'exile');
  if (game.cards[id].zone !== 'exile') return;
  game.cards[id].faceDown = faceDown;
  item.exiled = [...(item.exiled ?? []), id];
}

export function exileTop(run: EffectRun, effect: EffectOf<'exileTop'>) {
  const { game, player } = run;
  const ids = player.library
    .slice()
    .reverse()
    .slice(0, Math.max(0, resolveAmount(run, effect.amount)));
  if (!ids.length) return;
  for (const id of ids) exileCard(run, id, effect.faceDown);
  const what = effect.faceDown
    ? `${plural(ids.length, 'card')} face down`
    : ids.map((id) => nameOf(game, id)).join(', ');
  say(game, player.id, `exiles ${what} from the top of their library.`, effect.faceDown ? undefined : ids[0]);
}

/** "Exile that card from your graveyard": the one that set this off. */
export function exileCause(run: EffectRun) {
  const { game, item } = run;
  const card = game.cards[item.cause?.card ?? -1];
  if (card?.zone !== 'graveyard') return;
  say(game, item.controller, `exiles ${nameOf(game, card.id)} from the graveyard.`, card.id);
  exileCard(run, card.id);
  if (item.exiled?.includes(card.id)) card.exiledWith = item.card;
}

export function searchToExile(run: EffectRun): Outcome {
  const { game, item, player, reply, name } = run;
  if (!player.library.length) return;
  if (!reply) {
    const byName = [...player.library].sort((a, b) => nameOf(game, a).localeCompare(nameOf(game, b)));
    ask(game, {
      player: item.controller,
      kind: 'cards',
      title: `${name}: take a card from ${player.name}'s library`,
      text: item.text,
      source: item.card,
      options: asTargets(byName),
      min: 1,
      max: 1,
      intent: 'keep',
      op: 'search',
    });
    return 'waiting';
  }
  for (const target of reply.targets ?? []) exileCard(run, target.id, true);
  shuffleLibrary(game, player);
  say(game, item.controller, `exiles a card from ${player.name}'s library face down.`, item.card);
}

/** Gives permission to play the cards this just exiled. */
export function mayPlay({ game, item }: EffectRun, effect: EffectOf<'mayPlay'>) {
  const { until, castOnly, free, anyMana } = effect;
  if (until === 'replaced')
    for (const card of Object.values(game.cards))
      if (card.playable?.until === 'replaced' && card.playable.source === item.card)
        card.playable = undefined;
  for (const id of item.exiled ?? []) {
    const card = game.cards[id];
    if (card.zone !== 'exile') continue;
    const terms = { until, castOnly, free, anyMana, source: item.card };
    card.playable = { player: item.controller, since: game.turn, ...terms };
  }
}

/** Necropotence: the exiled cards come to your hand at your next end step. */
export function handAtEnd({ game, item }: EffectRun) {
  for (const id of item.exiled ?? []) game.cards[id].handAtEnd = item.controller;
}

export function restToHand({ game, item }: EffectRun) {
  const rest = (item.exiled ?? []).filter((id) => game.cards[id].zone === 'exile');
  for (const id of rest) move(game, id, 'hand');
  if (rest.length) say(game, item.controller, `puts ${plural(rest.length, 'card')} into their hand.`);
}

/** Could this be cast right now, during something else? Timing doesn't matter, but the rest does. */
function castable({ game, item }: EffectRun, card: Card, cost: string[]): boolean {
  const { script, types } = getDef(card.def).faces[0];
  const me = item.controller;
  if (types.includes('Land') || !planMana(game, me, cost, 0, undefined, { cast: card })) return false;
  if (script.additionalCost && !canPayExtras(game, me, script.additionalCost, card)) return false;
  const effects = script.enchant
    ? [{ op: 'attach' as const, to: { sel: 'target' as const, spec: script.enchant } }]
    : script.spell;
  return hasTargets(game, effects, me, card.id);
}

export function castNow(run: EffectRun, effect: EffectOf<'castNow'>): Outcome {
  const { game, item, index, name, reply } = run;
  const me = item.controller;
  const costOf = (card: Card) => (effect.free ? [] : manaCostOf(game, me, card));
  const from = effect.spec ? 'graveyard' : 'exile';
  const ids = effect.spec ? (run.targets ?? []).map((target) => target.id) : (item.exiled ?? []);
  const options = ids.filter((id) => {
    const card = game.cards[id];
    return card.zone === from && castable(run, card, costOf(card));
  });
  if (!options.length || effect.most <= 0) return;
  if (!reply) {
    const more = !effect.spec && options.length > 1 && effect.most > 1;
    ask(game, {
      player: me,
      kind: 'cards',
      title: `${name}: cast ${effect.free ? 'one for free' : 'it now'}?`,
      text: more
        ? "Pick one at a time. You'll be asked again for the next. The last one you pick happens first."
        : effect.free
          ? 'It costs nothing. Pick it to cast it, or choose nothing.'
          : 'You pay its mana cost. Pick it to cast it, or choose nothing.',
      source: item.card,
      options: asTargets(options),
      min: 0,
      max: 1,
      intent: 'keep',
      op: 'castNow',
    });
    return 'waiting';
  }
  const [picked] = reply.targets ?? [];
  if (!picked) return;
  const card = game.cards[picked.id];
  castSpell(game, me, card, { cost: costOf(card), exileAfter: effect.exileAfter, haste: effect.haste });
  const again = effect.spec ? [] : [{ ...effect, most: effect.most - 1 }];
  insertEffects(item, index, [{ op: 'noop' }, ...(effect.after ?? []), ...again]);
}

export function exileUntilNonland(run: EffectRun, effect: EffectOf<'exileUntilNonland'>) {
  const { game, item, player } = run;
  const ids: number[] = [];
  while (player.library.length) {
    const id = player.library.at(-1)!;
    exileCard(run, id);
    ids.push(id);
    if (!isType(game.cards[id], 'Land')) break;
  }
  if (!ids.length) return;
  if (!effect.all) item.exiled = ids.slice(-1).filter((id) => !isType(game.cards[id], 'Land'));
  const names = ids.map((id) => nameOf(game, id)).join(', ');
  say(game, player.id, `exiles ${names} from the top of their library.`, ids.at(-1));
}

/** 702.62: exile it with time counters. It ticks down on its owner's turns. */
export function suspend(run: EffectRun, effect: EffectOf<'suspend'>) {
  const { game, item, source } = run;
  const chosen = effect.spec ? run.targets?.[0]?.id : effect.self ? source.id : item.exiled?.at(-1);
  const card = game.cards[chosen ?? -1];
  if (!card) return;
  if (card.zone !== 'exile') move(game, card.id, 'exile');
  if (card.zone !== 'exile') return; // a token, or a commander on its way to the command zone
  card.suspended = true;
  card.counters.time = (card.counters.time ?? 0) + effect.amount;
  say(
    game,
    card.owner,
    `${nameOf(game, card.id)} is suspended with ${plural(effect.amount, 'time counter')}.`,
    card.id,
    'One comes off at the start of each of its owner’s turns. After the last one, they may cast it for free.',
  );
}

export function tickSuspend(run: EffectRun) {
  const { game, item, index, source, name } = run;
  if (source.zone !== 'exile' || !(source.counters.time > 0)) return;
  source.counters.time--;
  const { time } = source.counters;
  say(
    game,
    source.owner,
    `${name} has ${time ? plural(time, 'time counter') : 'no time counters'} left.`,
    source.id,
  );
  if (time) return;
  source.suspended = undefined;
  item.exiled = [source.id];
  insertEffects(item, index, [{ op: 'noop' }, { op: 'castNow', most: 1, free: true, haste: true }]);
}

/** "Return this card from your graveyard to the battlefield." */
export function returnSelf({ game, item, source }: EffectRun, effect: EffectOf<'returnSelf'>) {
  if (source.zone !== 'graveyard') return;
  const where = effect.destination === 'hand' ? 'their hand' : 'the battlefield';
  say(game, item.controller, `returns ${nameOf(game, source.id)} from the graveyard to ${where}.`, source.id);
  move(game, source.id, effect.destination, { tapped: effect.tapped, controller: item.controller });
  if (effect.destination === 'hand') return;
  if (effect.finality) source.counters.finality = 1;
  if (effect.unearth) {
    source.unearthed = true;
    source.atEnd = 'exile';
    source.tempKeywords.push('haste');
  }
}

/** Sagas that turn into a creature: it leaves, and comes back as its other side. */
export function returnTransformed({ game, item, source }: EffectRun) {
  if (source.zone !== 'battlefield' || source.token) return;
  const before = nameOf(game, source.id);
  move(game, source.id, 'exile');
  move(game, source.id, 'battlefield', { controller: item.controller, face: 1 });
  say(game, item.controller, `${before} returns as ${nameOf(game, source.id)}.`, source.id);
}

export function transform(run: EffectRun, effect: EffectOf<'transform'>) {
  const { game } = run;
  for (const card of affectedCards(run, effect.to)) {
    const { faces, layout } = getDef(card.def);
    if (faces.length < 2 || !['transform', 'modal_dfc'].includes(layout)) continue;
    const before = nameOf(game, card.id);
    card.face = card.face ? 0 : 1;
    game.version++;
    const { loyalty } = faceOf(card);
    if (isType(card, 'Planeswalker') && loyalty && !card.counters.loyalty) card.counters.loyalty = loyalty;
    say(game, card.controller, `${before} transforms into ${nameOf(game, card.id)}.`, card.id);
  }
}
