// Effects on things that are already on the battlefield, and the making of tokens.
import { faceOf, hasKeyword, livingPlayers, nameOf, permanents, statsOf } from '../../state.ts';
import type { Card, Reference, Selector, StackItem, Target } from '../../types.ts';
import { damage } from '../damage.ts';
import { say } from '../log.ts';
import { asTargets, playersFor, refTargets } from '../targets.ts';
import { fireTriggers } from '../triggers.ts';
import { changeControl, createCopy, createToken, move, putInGraveyard } from '../zones.ts';
import { insertEffects } from './insert.ts';
import type { EffectOf, EffectRun } from './run.ts';
import { attachToPlayer } from './special.ts';
import { affectedCards, plural, resolveAmount } from './run.ts';

/** Which card is dealing the damage. Usually the source, but "it deals damage" can mean another card. */
function damageSource(run: EffectRun, from: EffectOf<'damage'>['from']) {
  const { game, item, source } = run;
  const ids: Record<string, number | null | undefined> = {
    cause: item.cause?.card,
    attached: source.attached,
    first: item.firstTargets[0]?.id,
    target: item.lastTargets[0]?.id,
  };
  const id = from && from in ids ? ids[from] : item.card;
  return game.cards[id ?? item.card] ?? source;
}

export function dealDamage(run: EffectRun, effect: EffectOf<'damage'>) {
  const { game, item, index } = run;
  const source = damageSource(run, effect.from);
  const total = resolveAmount(run, effect.amount);
  if (effect.to.sel === 'who') {
    for (const id of playersFor(game, item, effect.to.who, index))
      damage(game, source, { kind: 'player', id }, total);
    return;
  }
  const targets = refTargets(game, item, effect.to, index);
  const wasQuiet = game.quiet;
  // One log line is easier to read than a dozen.
  if (targets.length > 4) {
    say(
      game,
      item.controller,
      `${nameOf(game, source.id)} deals ${total} to each of ${targets.length} targets.`,
      source.id,
    );
    game.quiet = true;
  }
  const share = Math.floor(total / targets.length);
  const leftover = total % targets.length;
  targets.forEach((target, i) =>
    damage(game, source, target, effect.divided ? share + (i < leftover ? 1 : 0) : total),
  );
  game.quiet = wasQuiet;
}

export function destroy(run: EffectRun, effect: EffectOf<'destroy'>) {
  const { game } = run;
  const doomed: number[] = [];
  for (const card of affectedCards(run, effect.to)) {
    if (hasKeyword(game, card, 'indestructible'))
      say(game, card.controller, `${nameOf(game, card.id)} is indestructible and survives.`, card.id);
    else if (card.counters.shield > 0) {
      card.counters.shield--;
      say(game, card.controller, `A shield counter saves ${nameOf(game, card.id)}.`, card.id);
    } else doomed.push(card.id);
  }
  run.item.previousAmount = doomed.length;
  putInGraveyard(game, doomed, 'is destroyed');
}

export function exile(run: EffectRun, effect: EffectOf<'exile'>) {
  for (const card of affectedCards(run, effect.to)) {
    say(run.game, card.controller, `${nameOf(run.game, card.id)} is exiled.`, card.id);
    move(run.game, card.id, 'exile');
  }
}

export function bounce(run: EffectRun, effect: EffectOf<'bounce'>) {
  for (const card of affectedCards(run, effect.to)) {
    say(run.game, card.controller, `${nameOf(run.game, card.id)} returns to its owner's hand.`, card.id);
    move(run.game, card.id, 'hand');
  }
}

/** Put it on top of its owner's library. */
export function tuck(run: EffectRun, effect: EffectOf<'tuck'>) {
  for (const card of affectedCards(run, effect.to)) move(run.game, card.id, 'library');
}

export function tap(run: EffectRun, effect: EffectOf<'tap'>) {
  for (const card of affectedCards(run, effect.to)) card.tapped = true;
}

export function untap(run: EffectRun, effect: EffectOf<'untap'>) {
  for (const card of affectedCards(run, effect.to)) card.tapped = false;
}

export function exert(run: EffectRun, effect: EffectOf<'exert'>) {
  for (const card of affectedCards(run, effect.to)) card.skipUntap = true;
}

export function gainControl(run: EffectRun, effect: EffectOf<'steal'>) {
  const { game, item, index } = run;
  const cards = affectedCards(run, effect.to);
  // "Untap those creatures": once they're yours, "creatures your opponents control" wouldn't find them.
  item.targets[index] = asTargets(cards.map((card) => card.id));
  for (const card of cards) {
    // Borrowing something that's already borrowed doesn't change who gets it back.
    card.returnTo = effect.untilEndOfTurn ? (card.returnTo ?? card.controller) : undefined;
    if (card.controller === item.controller) continue;
    changeControl(game, card, item.controller);
    const howLong = effect.untilEndOfTurn ? ' until end of turn' : '';
    say(game, item.controller, `takes control of ${nameOf(game, card.id)}${howLong}.`, card.id);
  }
}

export function sacrificeIt(run: EffectRun, effect: EffectOf<'sacrificeIt'>) {
  const cards = affectedCards(run, effect.to);
  if (cards.length && effect.after) insertEffects(run.item, run.index, [{ op: 'noop' }, ...effect.after]);
  for (const card of cards) {
    fireTriggers(run.game, 'sacrificed', { card, player: card.controller });
    putInGraveyard(run.game, [card.id], 'is sacrificed');
  }
}

export function addCounters(run: EffectRun, effect: EffectOf<'counters'>) {
  const { game } = run;
  for (const card of affectedCards(run, effect.to)) {
    const count = resolveAmount(run, effect.amount);
    const before = card.counters[effect.kind] ?? 0;
    card.counters[effect.kind] = before + count;
    say(
      game,
      card.controller,
      `${nameOf(game, card.id)} gets ${plural(count, `${effect.kind} counter`)}.`,
      card.id,
    );
    const counters = { kind: effect.kind, before, after: before + count };
    fireTriggers(game, 'counterReached', { card, counters });
  }
}

/** Until end of turn: change power and toughness, and add keywords. */
export function pump(run: EffectRun, effect: EffectOf<'pump'>) {
  const power = resolveAmount(run, effect.power) * (effect.negative?.[0] ? -1 : 1);
  const toughness = resolveAmount(run, effect.toughness) * (effect.negative?.[1] ? -1 : 1);
  for (const card of affectedCards(run, effect.to)) {
    card.tempPower += power;
    card.tempToughness += toughness;
    card.tempKeywords.push(...effect.keywords);
    if (effect.types) card.tempTypes = [...(card.tempTypes ?? []), ...effect.types];
  }
}

export function makeTokens(run: EffectRun, effect: EffectOf<'token'>) {
  const { game, player, source } = run;
  const count = Math.min(resolveAmount(run, effect.amount), 60);
  if (!count) return;
  const attacking = effect.attacking && source.attacking ? source.attacking : null;
  for (let i = 0; i < count; i++) createToken(game, player.id, effect.token, !!effect.tapped, attacking);
  const { name, power, toughness } = effect.token;
  const size = power !== undefined ? `${power}/${toughness} ` : '';
  say(game, player.id, `creates ${count} ${size}${name} token${count > 1 ? 's' : ''}.`);
}

/** What to copy. A card that already left is copied as it last was. */
function cardsToCopy({ game, item, targets, source }: EffectRun, of: Selector): Card[] {
  if (of.sel === 'target') return (targets ?? []).map((target) => game.cards[target.id]);
  if (of.sel !== 'ref') return [];
  const ids: Record<Reference, number | null | undefined> = {
    self: source.id,
    attached: source.attached,
    cause: item.cause?.card,
    first: item.firstTargets[0]?.id,
    target: item.lastTargets[0]?.id,
    everyTarget: undefined,
  };
  const card = game.cards[ids[of.ref] ?? -1];
  return card ? [card] : [];
}

/** Who a token that enters attacking goes after: the same player as the card that made it. */
function sameAttack({ game, item, source }: EffectRun): Target | null {
  const target = source.attacking ?? item.cause?.def;
  const stillFighting = ['attackers', 'blockers', 'tricks', 'damage'].includes(game.phase);
  if (!target || !stillFighting || game.active !== item.controller) return null;
  if (target.kind === 'player') return game.players[target.id].lost ? null : target;
  return game.cards[target.id].zone === 'battlefield' ? target : null;
}

export function copyToken(run: EffectRun, effect: EffectOf<'copyToken'>) {
  const { game, player } = run;
  const count = Math.min(resolveAmount(run, effect.amount), 60);
  const attacking = effect.attacking ? sameAttack(run) : null;
  for (const original of cardsToCopy(run, effect.of)) {
    const { name, types } = faceOf(original);
    if (!count || types.includes('Instant') || types.includes('Sorcery')) continue;
    for (let i = 0; i < count; i++) {
      const token = createCopy(game, player.id, original, effect.changes, {
        tapped: effect.tapped,
        attacking,
      });
      token.atEnd = effect.atEnd;
    }
    const what = `${count === 1 ? 'a token copy' : `${count} token copies`} of ${name}`;
    say(game, player.id, `creates ${what}${attacking ? ', tapped and attacking' : ''}.`, original.id);
  }
}

/** 701.15: until your next turn it has to attack, and somebody else if it can. */
export function goad(run: EffectRun, effect: EffectOf<'goad'>) {
  const { game, item } = run;
  for (const card of affectedCards(run, effect.to)) {
    card.goadedBy = [...new Set([...(card.goadedBy ?? []), item.controller])];
    say(
      game,
      item.controller,
      `goads ${nameOf(game, card.id)}.`,
      card.id,
      'A goaded creature has to attack each turn, and it has to attack somebody other than you if it can.',
    );
  }
}

/** "Until your next turn, those creatures can't block." */
export function noBlocks(run: EffectRun, effect: EffectOf<'noBlocks'>) {
  const { controller } = run.item;
  for (const card of affectedCards(run, effect.to)) card.noBlocks = [...(card.noBlocks ?? []), controller];
}

export function watch(run: EffectRun, effect: EffectOf<'watch'>) {
  const { game, item } = run;
  const cards = affectedCards(run, effect.to).map((card) => card.id);
  const { effects, text } = effect;
  const watching = { cards, player: item.controller, source: item.card, effects, text };
  if (cards.length) game.watching = [...(game.watching ?? []), watching];
}

function fighterOf(item: StackItem, run: EffectRun, fighter: EffectOf<'fight'>['fighter']) {
  if (fighter === 'self') return run.source;
  const id = fighter === 'cause' ? item.cause?.card : item.firstTargets[0]?.id;
  return run.game.cards[id ?? 0];
}

export function fight(run: EffectRun, effect: EffectOf<'fight'>) {
  const { game, item, index } = run;
  const fighter = fighterOf(item, run, effect.fighter);
  const target = refTargets(game, item, effect.to, index)[0];
  if (fighter?.zone !== 'battlefield' || !target) return;
  const other = game.cards[target.id];
  // Both strike at once, so read both before either is hurt.
  const power = statsOf(game, fighter).power;
  const otherPower = statsOf(game, other).power;
  damage(game, fighter, target, power);
  damage(game, other, { kind: 'card', id: fighter.id }, otherPower);
}

export function attach(run: EffectRun, effect: EffectOf<'attach'>) {
  const { game, item, source, name, targets } = run;
  const player = targets?.find((target) => target.kind === 'player');
  if (player) return attachToPlayer({ ...run, player: game.players[player.id] });
  for (const card of affectedCards(run, effect.to)) {
    source.attached = card.id;
    source.attachedPlayer = undefined;
    say(game, item.controller, `attaches ${name} to ${nameOf(game, card.id)}.`, item.card);
  }
}

export function crew(run: EffectRun) {
  if (run.source.zone === 'battlefield') run.source.crewed = true;
}

/** Add one more of each counter that helps you or hurts an opponent. */
export function proliferate(run: EffectRun) {
  const { game, item } = run;
  for (const card of permanents(game)) {
    const mine = card.controller === item.controller;
    for (const kind in card.counters) {
      const bad = kind.startsWith('-') || kind === 'stun';
      if (!(card.counters[kind] > 0) || mine === bad) continue;
      const before = card.counters[kind]++;
      fireTriggers(game, 'counterReached', { card, counters: { kind, before, after: before + 1 } });
    }
  }
  for (const player of livingPlayers(game)) {
    const me = player.id === item.controller;
    for (const kind in player.counters)
      if (player.counters[kind] > 0 && me !== (kind === 'poison')) player.counters[kind]++;
  }
}
