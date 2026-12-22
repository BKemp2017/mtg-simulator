// Who and what a spell can point at.
import { planMana } from '../mana.ts';
import {
  amountOf,
  faceOf,
  livingPlayers,
  matches,
  nameOf,
  opponents,
  permanents,
  sameTarget,
  statsOf,
} from '../state.ts';
import type { Effect, Game, Selector, StackItem, Target, TargetSpec, Who } from '../types.ts';
import { payMana } from './costs.ts';
import { say } from './log.ts';
import { ask } from './prompts.ts';

export function targetSpecOf(effect: Effect): TargetSpec | null {
  if ('to' in effect && effect.to && (effect.to as Selector).sel === 'target')
    return (effect.to as Extract<Selector, { sel: 'target' }>).spec;
  if (effect.op === 'returnFromGraveyard' || effect.op === 'counter') return effect.spec;
  const who =
    'who' in effect ? effect.who : effect.op === 'damage' && effect.to.sel === 'who' ? effect.to.who : null;
  if (who === 'target') return { players: 'any', min: 1, max: 1 };
  if (who === 'targetOpponent') return { players: 'opponent', min: 1, max: 1 };
  return null;
}

const targetsPlayer = (effect: Effect) =>
  ('who' in effect && (effect.who === 'target' || effect.who === 'targetOpponent')) ||
  (effect.op === 'damage' &&
    effect.to.sel === 'who' &&
    (effect.to.who === 'target' || effect.to.who === 'targetOpponent'));

export function legalTargets(game: Game, spec: TargetSpec, you: number, sourceId?: number): Target[] {
  const out: Target[] = [];
  const card = sourceId !== undefined ? game.cards[sourceId] : undefined;
  const col = card ? faceOf(card).colors : [];
  if (spec.players)
    for (const player of livingPlayers(game))
      if (spec.players === 'any' || player.id !== you) out.push({ kind: 'player', id: player.id });
  if (spec.filter)
    for (const other of permanents(game)) {
      if (!matches(game, other, spec.filter, you, sourceId)) continue;
      const stats = statsOf(game, other);
      if (
        stats.keywords.has('shroud') ||
        (stats.keywords.has('hexproof') && other.controller !== you) ||
        col.some((x) => stats.protection.has(x))
      )
        continue;
      out.push({ kind: 'card', id: other.id });
    }
  if (spec.graveyard)
    for (const player of game.players)
      if (spec.graveyard.whose === 'any' || player.id === you)
        for (const id of player.graveyard)
          if (matches(game, game.cards[id], spec.graveyard.filter, you)) out.push({ kind: 'card', id });
  if (spec.spell)
    for (const item of game.stack)
      if (
        item.kind === 'spell' &&
        item.card !== sourceId &&
        matches(game, game.cards[item.card], spec.spell, you)
      )
        out.push({ kind: 'stack', id: item.id });
  return out;
}

const HARM = new Set([
  'damage',
  'destroy',
  'exile',
  'bounce',
  'tap',
  'steal',
  'tuck',
  'lose',
  'discard',
  'mill',
  'sacrifice',
  'exileGraveyard',
  'fight',
  'counter',
]);

export const isHarmful = (effect: Effect): boolean =>
  HARM.has(effect.op) ||
  (effect.op === 'pump' &&
    (!!effect.negative?.[1] ||
      effect.keywords.includes('cantblock') ||
      effect.keywords.includes('pacified'))) ||
  (effect.op === 'counters' && effect.kind.startsWith('-'));

export function hasTargets(game: Game, effects: Effect[], playerId: number, sourceId: number): boolean {
  return effects.every((effect) => {
    if (effect.op === 'modal')
      return effect.modes.some((m) => hasTargets(game, m.effects, playerId, sourceId));
    const spec = targetSpecOf(effect);
    return !spec || spec.min === 0 || legalTargets(game, spec, playerId, sourceId).length >= spec.min;
  });
}

/** Returns false while waiting for the player to choose. */
export function chooseTargets(game: Game, item: StackItem, i: number): boolean {
  const effect = item.effects[i];
  const wanted = targetSpecOf(effect);
  if (!wanted || item.targets[i]) return true;
  if (targetsPlayer(effect)) {
    const j = item.effects.findIndex((inner, k) => k < i && targetsPlayer(inner) && item.targets[k]);
    if (j >= 0) {
      item.targets[i] = item.targets[j];
      return true;
    }
  }
  if (item.answer?.targets) {
    let options = item.answer.targets;
    item.answer = null;
    item.targets[i] = options;
    for (const target of options)
      if (
        target.kind === 'card' &&
        game.cards[target.id].controller !== item.controller &&
        game.cards[target.id].zone === 'battlefield'
      ) {
        const w = faceOf(game.cards[target.id]).script.ward;
        if (!w) continue;
        const pl = planMana(game, item.controller, [String(w)]);
        if (pl) {
          payMana(game, item.controller, [String(w)]);
          say(game, item.controller, `Paid {${w}} for ward on ${nameOf(game, target.id)}.`, target.id);
        } else {
          say(
            game,
            item.controller,
            `Ward: couldn't pay {${w}}, so targeting ${nameOf(game, target.id)} is countered.`,
            target.id,
          );
          options = [];
          item.targets[i] = [];
        }
      }
    return true;
  }
  let targets = legalTargets(game, wanted, item.controller, item.card);
  if (item.effects[i - 1]?.op === 'pick' || effect.op === 'damage')
    targets = targets.filter(
      (target) =>
        !item.targets.some(
          (options, k) =>
            k < i &&
            options?.some((option) => sameTarget(option, target)) &&
            targetSpecOf(item.effects[k]) !== null,
        ),
    );
  if (!targets.length) {
    item.targets[i] = [];
    return true;
  }
  const src = faceOf(game.cards[item.card]).name;
  const harm = isHarmful(effect);
  const div = effect.op === 'damage' && effect.divided;
  ask(game, {
    player: item.controller,
    kind: 'target',
    title:
      wanted.max > 1
        ? `${src}: choose up to ${Math.min(wanted.max, targets.length)} targets`
        : `${src}: choose a target`,
    text: item.text,
    source: item.card,
    options: targets,
    min: Math.min(wanted.min, targets.length),
    max: Math.min(
      div ? amountOf(game, effect.amount, item.controller, game.cards[item.card], item) : wanted.max,
      targets.length,
    ),
    intent: harm ? 'harm' : 'help',
    op: effect.op,
    amount:
      effect.op === 'damage'
        ? amountOf(game, effect.amount, item.controller, game.cards[item.card], item)
        : undefined,
  });
  return false;
}

export const asTargets = (ids: number[]): Target[] => ids.map((id) => ({ kind: 'card', id }));

export function refTargets(game: Game, item: StackItem, selector: Selector, i: number): Target[] {
  if (selector.sel === 'target')
    return (item.targets[i] ?? []).filter(
      (target) => target.kind !== 'card' || game.cards[target.id].zone === 'battlefield',
    );
  if (selector.sel === 'all')
    return permanents(game)
      .filter((card) => matches(game, card, selector.filter, item.controller, item.card))
      .map((card) => ({ kind: 'card', id: card.id }));
  const id =
    selector.ref === 'self'
      ? item.card
      : selector.ref === 'attached'
        ? game.cards[item.card].attached
        : selector.ref === 'cause'
          ? item.cause?.card
          : null;
  if (selector.ref === 'target' || selector.ref === 'first')
    return (selector.ref === 'target' ? item.lastTargets : item.firstTargets).filter(
      (target) => target.kind !== 'card' || game.cards[target.id].zone === 'battlefield',
    );
  return id != null && game.cards[id].zone === 'battlefield' ? [{ kind: 'card', id }] : [];
}

export function playersFor(game: Game, item: StackItem, who: Who, i: number): number[] {
  if (typeof who === 'object') return [who.player];
  switch (who) {
    case 'you':
      return [item.controller];
    case 'eachOpponent':
      return opponents(game, item.controller).map((player) => player.id);
    case 'each':
      return livingPlayers(game).map((player) => player.id);
    case 'target':
    case 'targetOpponent':
      return (item.targets[i] ?? []).filter((target) => target.kind === 'player').map((target) => target.id);
    case 'controller':
      return item.lastKnown ? [item.lastKnown.controller] : [];
    case 'that': {
      const target = item.lastTargets.find((option) => option.kind === 'player');
      return target
        ? [target.id]
        : item.cause?.player !== undefined
          ? [item.cause.player]
          : item.lastKnown
            ? [item.lastKnown.controller]
            : [];
    }
  }
}
