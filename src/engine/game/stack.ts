// The engine's heartbeat: keep the game moving until somebody has a decision to make.
import { faceOf, opponents, permanents, sameTarget } from '../state.ts';
import type { Effect, Game, StackItem } from '../types.ts';
import { endCombat } from './combat.ts';
import { runEffect } from './effects.ts';
import { insertEffects, oncePerOpponent } from './effects/insert.ts';
import type { EffectOf } from './effects/run.ts';
import { say } from './log.ts';
import { ask } from './prompts.ts';
import { random } from './random.ts';
import { checkStateBasedActions } from './stateChecks.ts';
import { chooseTargets, hasTargets, legalTargets, targetSpecOf } from './targets.ts';
import { advance, beginTurn, offerWindow } from './turns.ts';
import { move } from './zones.ts';

/** Far more steps than any real turn needs. It only stops a loop that would never end. */
const STEP_LIMIT = 4000;
const STACK_LIMIT = 250;

export function pump(game: Game) {
  for (let steps = 0; steps < STEP_LIMIT; steps++) {
    if (game.over || game.pending) return;
    const top = game.stack.at(-1);
    if (!top?.resolving) {
      let passes = 0;
      while (checkStateBasedActions(game) && passes++ < 50) if (game.over) return;
      if (game.over || game.pending) return;
      if (game.players[game.active].lost && game.phase !== 'setup' && !game.stack.length) {
        skipRestOfTurn(game);
        continue;
      }
      if (game.triggers.length && (!top || top.announced)) {
        putTriggersOnStack(game);
        continue;
      }
    }
    if (top) advanceItem(game, top);
    else if (!advance(game)) return;
  }
}

/** The active player just left the game, so the next player's turn begins. */
function skipRestOfTurn(game: Game) {
  game.triggers = [];
  endCombat(game);
  for (const card of permanents(game)) {
    card.damage = 0;
    card.tempPower = card.tempToughness = 0;
    card.tempKeywords = [];
  }
  beginTurn(game);
}

/** 603.3b: the active player's triggers go on the stack first, so they resolve last. */
function putTriggersOnStack(game: Game) {
  const seatsAway = (item: StackItem) =>
    (item.controller - game.active + game.players.length) % game.players.length;
  const waiting = game.triggers.reverse().sort((a, b) => seatsAway(a) - seatsAway(b));
  game.triggers = [];
  game.stack.push(...waiting);
  if (game.stack.length > STACK_LIMIT) {
    say(game, game.active, 'Too many triggers at once, so the rest were skipped.');
    game.stack.length = 100;
  }
}

/** Takes a spell or ability one stage further: announce it, let others respond, then resolve it. */
function advanceItem(game: Game, item: StackItem) {
  if (!item.announced) {
    if (paySpellCosts(game, item) && makeChoices(game, item)) item.announced = true;
    return;
  }
  if (!item.resolving && !startResolving(game, item)) return;
  while (item.step < item.effects.length) {
    if (!runEffect(game, item, item.step)) return;
    item.step++;
    if (game.over) return;
  }
  finish(game, item);
}

const COSTS_PAID = -1;

/** Costs like "sacrifice a creature" are paid up front. Returns false while waiting for an answer. */
function paySpellCosts(game: Game, item: StackItem): boolean {
  if (item.kind !== 'spell' || !faceOf(game.cards[item.card]).script.additionalCost) return true;
  while (item.effects.length && !item.asked.includes(COSTS_PAID)) {
    const cost = item.effects[0];
    if ((cost.op !== 'sacrifice' && cost.op !== 'discard') || cost.who !== 'you') break;
    if (!runEffect(game, item, 0)) return false;
    item.effects.splice(0, 1);
    item.targets.splice(0, 1);
    item.asked.push(COSTS_PAID);
  }
  return true;
}

/** Modes and targets are chosen as the spell is cast. Returns false while waiting for an answer. */
function makeChoices(game: Game, item: StackItem): boolean {
  for (let i = 0; i < item.effects.length; i++) {
    const effect = item.effects[i];
    if (effect.op === 'modal') {
      if (!chooseMode(game, item, i, effect)) return false;
      i--; // the chosen mode's effects now sit here, and may need targets of their own
    } else if (effect.op === 'forEachOpponent') {
      const rivals = opponents(game, item.controller).map((player) => player.id);
      insertEffects(item, i, oncePerOpponent(effect.effects, rivals));
      i--;
    } else if (effect.op !== 'may' && !chooseTargets(game, item, i)) return false;
  }
  return true;
}

const NO_MORE = 'No more';

function chooseMode(game: Game, item: StackItem, index: number, effect: EffectOf<'modal'>): boolean {
  const { name } = faceOf(game.cards[item.card]);
  const available = effect.modes.filter((mode) => hasTargets(game, mode.effects, item.controller, item.card));
  if (!available.length) {
    insertEffects(item, index, []);
    return true;
  }
  const { discarded = 0 } = game.players[item.controller];
  const byChance = effect.random === 'always' || (effect.random === 'unlessDiscarded' && !discarded);
  if (byChance) {
    const picked = available[Math.floor(random(game) * available.length)];
    const text = picked.text.replace(/~/g, name).replace(/\.$/, '');
    say(game, item.controller, `${name}, chosen at random: ${text}.`, item.card);
    insertEffects(item, index, picked.effects);
    return true;
  }
  if (!item.answer) {
    const count = effect.choose === 1 ? 'one' : effect.upTo ? `up to ${effect.choose}` : effect.choose;
    ask(game, {
      player: item.controller,
      kind: 'mode',
      title: `${name}: choose ${count}`,
      source: item.card,
      modes: available.map((mode) => mode.text.replace(/~/g, name)),
      min: 1,
      max: 1,
    });
    return false;
  }
  const chosen = available[item.answer.mode ?? 0];
  item.answer = null;
  const others = effect.modes.filter((mode) => mode !== chosen);
  const next: Effect[] = [];
  if (effect.choose > 1 && others.length && chosen.text !== NO_MORE) {
    const canStop = effect.upTo && !effect.modes.some((mode) => mode.text === NO_MORE);
    const modes = canStop ? [...others, { text: NO_MORE, effects: [] }] : others;
    next.push({ ...effect, choose: effect.choose - 1, modes });
  }
  insertEffects(item, index, [...chosen.effects, ...next]);
  return true;
}

/** Returns false if someone wants to respond first, or if the spell fizzles. */
function startResolving(game: Game, item: StackItem): boolean {
  const card = game.cards[item.card];
  const face = faceOf(card);
  const someoneCanRespond =
    item.kind === 'spell' &&
    offerWindow(
      game,
      `${game.players[item.controller].name} casts ${face.name}`,
      'You can respond before it resolves. The last thing put on the stack happens first.',
      item.asked,
      item.controller,
    );
  if (someoneCanRespond) return false;
  item.resolving = true;
  if (!recheckTargets(game, item)) {
    say(
      game,
      item.controller,
      `${face.name} does nothing: its target is no longer legal.`,
      card.id,
      'Targets are checked twice: when you choose them, and again when the spell or ability resolves.',
    );
    finish(game, item);
    return false;
  }
  const isPermanent = !face.types.includes('Instant') && !face.types.includes('Sorcery');
  if (item.kind === 'spell' && isPermanent) {
    card.controller = item.controller;
    move(game, card.id, 'battlefield', { controller: item.controller, face: card.face });
  }
  return true;
}

/** 608.2b: drop targets that became illegal. Returns false if there were targets and none are left. */
function recheckTargets(game: Game, item: StackItem): boolean {
  if (!item.targets.some((targets) => targets?.length)) return true;
  item.targets = item.targets.map((targets, i) => {
    const spec = targets?.length ? targetSpecOf(item.effects[i]) : null;
    if (!targets || !spec) return targets;
    const legal = legalTargets(game, spec, item.controller, item.card);
    return targets.filter((target) => legal.some((option) => sameTarget(option, target)));
  });
  return item.targets.some((targets) => targets?.length);
}

function finish(game: Game, item: StackItem) {
  game.stack = game.stack.filter((entry) => entry !== item);
  const card = game.cards[item.card];
  if (item.kind === 'spell' && card.zone === 'stack') move(game, card.id, 'graveyard');
}
