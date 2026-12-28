// Who and what a spell can point at.
import {
  amountOf,
  faceOf,
  livingPlayers,
  manaValueOf,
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
  if (effect.op === 'castNow' || effect.op === 'suspend') return effect.spec ?? null;
  if (effect.op === 'copyToken') return effect.of.sel === 'target' ? effect.of.spec : null;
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
  const sourceColors = sourceId !== undefined ? faceOf(game.cards[sourceId]).colors : [];
  if (spec.players)
    for (const player of livingPlayers(game))
      if (spec.players === 'any' || player.id !== you) out.push({ kind: 'player', id: player.id });
  if (spec.filter)
    for (const card of permanents(game)) {
      if (!matches(game, card, spec.filter, you, sourceId)) continue;
      const stats = statsOf(game, card);
      if (
        stats.keywords.has('shroud') ||
        (stats.keywords.has('hexproof') && card.controller !== you) ||
        sourceColors.some((color) => stats.protection.has(color))
      )
        continue;
      out.push({ kind: 'card', id: card.id });
    }
  const most =
    spec.maxManaValue && sourceId !== undefined
      ? amountOf(game, spec.maxManaValue, you, game.cards[sourceId])
      : Infinity;
  if (spec.graveyard)
    for (const player of game.players)
      if (spec.graveyard.whose === 'any' || player.id === you)
        for (const id of player.graveyard)
          if (
            manaValueOf(game.cards[id]) <= most &&
            matches(game, game.cards[id], spec.graveyard.filter, you)
          )
            out.push({ kind: 'card', id });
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
  'goad',
  'noBlocks',
  'shuffleAway',
  'loseUnlessDiscard',
]);

export const isHarmful = (effect: Effect): boolean =>
  HARM.has(effect.op) ||
  (effect.op === 'forEachOpponent' && effect.effects.some(isHarmful)) ||
  (effect.op === 'suspend' && !!effect.spec?.filter) ||
  (effect.op === 'attach' && effect.to.sel === 'target' && !!effect.to.spec.players) ||
  (effect.op === 'pump' &&
    (!!effect.negative?.[1] ||
      effect.keywords.includes('cantblock') ||
      effect.keywords.includes('pacified'))) ||
  (effect.op === 'counters' && effect.kind.startsWith('-'));

export function hasTargets(game: Game, effects: Effect[], playerId: number, sourceId: number): boolean {
  return effects.every((effect) => {
    if (effect.op === 'modal')
      return effect.modes.some((mode) => hasTargets(game, mode.effects, playerId, sourceId));
    const spec = targetSpecOf(effect);
    return !spec || spec.min === 0 || legalTargets(game, spec, playerId, sourceId).length >= spec.min;
  });
}

/** Chooses targets for one effect. Returns false while waiting for the player to choose. */
export function chooseTargets(game: Game, item: StackItem, index: number): boolean {
  const effect = item.effects[index];
  const spec = targetSpecOf(effect);
  if (!spec || item.targets[index]) return true;

  // "Target player draws a card and loses 1 life" has one target, not two.
  if (targetsPlayer(effect)) {
    const earlier = item.effects.findIndex(
      (other, i) => i < index && targetsPlayer(other) && item.targets[i],
    );
    if (earlier >= 0) {
      item.targets[index] = item.targets[earlier];
      return true;
    }
  }
  if (item.answer?.targets) {
    const chosen = item.answer.targets;
    item.answer = null;
    item.targets[index] = payForWard(game, item, chosen) ? chosen : [];
    return true;
  }
  let options = legalTargets(game, spec, item.controller, item.card);
  if (item.effects[index - 1]?.op === 'pick' || effect.op === 'damage')
    options = options.filter((option) => !alreadyTargeted(item, index, option));
  if (!options.length) {
    item.targets[index] = [];
    return true;
  }

  const source = game.cards[item.card];
  const { name } = faceOf(source);
  const damage =
    effect.op === 'damage' ? amountOf(game, effect.amount, item.controller, source, item) : undefined;
  const most = effect.op === 'damage' && effect.divided ? damage! : spec.max;
  ask(game, {
    player: item.controller,
    kind: 'target',
    title:
      spec.max > 1
        ? `${name}: choose up to ${Math.min(spec.max, options.length)} targets`
        : `${name}: choose a target`,
    text: item.text,
    source: item.card,
    options,
    min: Math.min(spec.min, options.length),
    max: Math.min(most, options.length),
    intent: isHarmful(effect) ? 'harm' : 'help',
    op: effect.op,
    amount: damage,
  });
  return false;
}

const alreadyTargeted = (item: StackItem, index: number, option: Target) =>
  item.targets.some(
    (targets, i) =>
      i < index &&
      targets?.some((target) => sameTarget(target, option)) &&
      targetSpecOf(item.effects[i]) !== null,
  );

/** 702.21: ward. Pays automatically when possible. Returns false if any of it couldn't be paid. */
function payForWard(game: Game, item: StackItem, targets: Target[]): boolean {
  let paid = true;
  for (const target of targets) {
    if (target.kind !== 'card') continue;
    const card = game.cards[target.id];
    const { ward } = faceOf(card).script;
    if (!ward || card.controller === item.controller || card.zone !== 'battlefield') continue;
    if (payMana(game, item.controller, [String(ward)]))
      say(game, item.controller, `Paid {${ward}} for ward on ${nameOf(game, card.id)}.`, card.id);
    else {
      say(
        game,
        item.controller,
        `Ward: couldn't pay {${ward}}, so targeting ${nameOf(game, card.id)} is countered.`,
        card.id,
      );
      paid = false;
    }
  }
  return paid;
}

export const asTargets = (ids: number[]): Target[] => ids.map((id) => ({ kind: 'card', id }));

/** Turns "target creature", "all creatures" or "that creature" into actual things on the table. */
export function refTargets(game: Game, item: StackItem, selector: Selector, index: number): Target[] {
  const stillHere = (target: Target) =>
    target.kind !== 'card' || game.cards[target.id].zone === 'battlefield';
  if (selector.sel === 'target') return (item.targets[index] ?? []).filter(stillHere);
  if (selector.sel === 'these') return asTargets(selector.ids).filter(stillHere);
  if (selector.sel === 'all')
    return asTargets(
      permanents(game)
        .filter((card) => matches(game, card, selector.filter, item.controller, item.card))
        .map((card) => card.id),
    );
  const ids: Record<'self' | 'attached' | 'cause', number | null | undefined> = {
    self: item.card,
    attached: game.cards[item.card].attached,
    cause: item.cause?.card,
  };
  switch (selector.ref) {
    case 'target':
      return item.lastTargets.filter(stillHere);
    case 'first':
      return item.firstTargets.filter(stillHere);
    case 'everyTarget':
      return item.targets.flatMap((targets) => targets ?? []).filter(stillHere);
    default: {
      const id = ids[selector.ref];
      return id != null ? asTargets([id]).filter(stillHere) : [];
    }
  }
}

/** Turns "each opponent" or "that player" into actual players. */
export function playersFor(game: Game, item: StackItem, who: Who, index: number): number[] {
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
      return (item.targets[index] ?? [])
        .filter((target) => target.kind === 'player')
        .map((target) => target.id);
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
