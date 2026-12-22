// The engine's heartbeat: keep the game moving until somebody has a decision to make.
import { faceOf, permanents, sameTarget } from '../state.ts';
import type { Effect, Game, StackItem } from '../types.ts';
import { endCombat } from './combat.ts';
import { runEffect } from './effects.ts';
import { insertEffects } from './effects/insert.ts';
import { say } from './log.ts';
import { ask } from './prompts.ts';
import { checkStateBasedActions } from './stateChecks.ts';
import { chooseTargets, hasTargets, legalTargets, targetSpecOf } from './targets.ts';
import { advance, beginTurn, offerWindow } from './turns.ts';
import { move } from './zones.ts';

export function pump(game: Game) {
  for (let guard = 0; guard < 4000; guard++) {
    if (game.over || game.pending) return;
    const top = game.stack.at(-1);
    if (!top?.resolving) {
      let loops = 0;
      while (checkStateBasedActions(game) && loops++ < 50) if (game.over) return;
      if (game.over || game.pending) return;
      if (game.players[game.active].lost && game.phase !== 'setup' && !game.stack.length) {
        game.triggers = [];
        endCombat(game);
        for (const card of permanents(game)) {
          card.damage = 0;
          card.tempPower = card.tempToughness = 0;
          card.tempKeywords = [];
        }
        beginTurn(game);
        continue;
      }
      // Active player's triggers go on the stack first, so they resolve last.
      if (game.triggers.length && (!top || top.announced)) {
        const ord = (item: StackItem) =>
          (item.controller - game.active + game.players.length) % game.players.length;
        const ts = game.triggers.reverse().sort((a, b) => ord(a) - ord(b));
        game.triggers = [];
        game.stack.push(...ts);
        if (game.stack.length > 250) {
          say(game, game.active, 'Too many triggers at once, so the rest were skipped.');
          game.stack.length = 100;
        }
        continue;
      }
    }
    if (top) {
      step(game, top);
      continue;
    }
    if (!advance(game)) return;
  }
}

function step(game: Game, item: StackItem) {
  const card = game.cards[item.card];
  if (!item.announced) {
    // Costs like "sacrifice a creature" are paid up front.
    while (
      item.effects.length &&
      (item.effects[0].op === 'sacrifice' || item.effects[0].op === 'discard') &&
      item.effects[0].who === 'you' &&
      item.kind === 'spell' &&
      faceOf(card).script.additionalCost &&
      !item.asked.includes(-1)
    ) {
      const n = item.effects.length;
      if (!runEffect(game, item, 0)) return;
      item.effects.splice(0, 1);
      item.targets.splice(0, 1);
      if (item.effects.length < n) item.asked.push(-1);
    }
    for (let i = 0; i < item.effects.length; i++) {
      const effect = item.effects[i];
      if (effect.op === 'modal') {
        const ok = effect.modes
          .map((m, k) => ({ m, k }))
          .filter(({ m }) => hasTargets(game, m.effects, item.controller, item.card));
        if (!ok.length) {
          insertEffects(item, i, []);
          i--;
          continue;
        }
        if (!item.answer) {
          ask(game, {
            player: item.controller,
            kind: 'mode',
            title: `${faceOf(card).name}: choose ${effect.choose === 1 ? 'one' : effect.upTo ? `up to ${effect.choose}` : effect.choose}`,
            source: item.card,
            modes: ok.map(({ m }) => m.text.replace(/~/g, faceOf(card).name)),
            min: 1,
            max: 1,
          });
          return;
        }
        const pick = ok[item.answer.mode ?? 0];
        item.answer = null;
        const rest = effect.modes.filter((_, k) => k !== pick.k);
        const more =
          effect.choose > 1 && rest.length
            ? [
                {
                  ...effect,
                  choose: effect.choose - 1,
                  modes:
                    effect.upTo && !effect.modes.some((m) => m.text === 'No more')
                      ? [...rest, { text: 'No more', effects: [] }]
                      : rest,
                } as Effect,
              ]
            : [];
        insertEffects(item, i, [...pick.m.effects, ...(pick.m.text === 'No more' ? [] : more)]);
        i--;
        continue;
      }
      if (effect.op !== 'may' && !chooseTargets(game, item, i)) return;
    }
    item.announced = true;
    return;
  }
  if (!item.resolving) {
    if (
      item.kind === 'spell' &&
      offerWindow(
        game,
        `${game.players[item.controller].name} casts ${faceOf(card).name}`,
        'You can respond before it resolves. The last thing put on the stack happens first.',
        item.asked,
        item.controller,
      )
    )
      return;
    item.resolving = true;
    const targets = item.targets.flatMap((options) => options ?? []);
    // 608.2b: check every target again. Illegal ones are ignored; if they're all illegal, nothing happens.
    if (targets.length) {
      item.targets = item.targets.map((options, k) => {
        const wanted = options?.length ? targetSpecOf(item.effects[k]) : null;
        if (!options || !wanted) return options;
        const ok = legalTargets(game, wanted, item.controller, item.card);
        return options.filter((target) => ok.some((option) => sameTarget(option, target)));
      });
      if (!item.targets.some((options) => options?.length)) {
        say(
          game,
          item.controller,
          `${faceOf(card).name} does nothing: its target is no longer legal.`,
          card.id,
          'Targets are checked twice: when you choose them, and again when the spell or ability resolves.',
        );
        finish(game, item);
        return;
      }
    }
    const cardFace = faceOf(card);
    if (item.kind === 'spell' && !cardFace.types.includes('Instant') && !cardFace.types.includes('Sorcery')) {
      card.controller = item.controller;
      const face = card.face;
      move(game, card.id, 'battlefield', { controller: item.controller, face });
    }
  }
  while (item.step < item.effects.length) {
    if (!runEffect(game, item, item.step)) return;
    item.step++;
    if (game.over) return;
  }
  finish(game, item);
}

function finish(game: Game, item: StackItem) {
  game.stack = game.stack.filter((entry) => entry !== item);
  const card = game.cards[item.card];
  if (item.kind === 'spell' && card.zone === 'stack') move(game, card.id, 'graveyard');
}
