// Answers the questions the game asks: targets, discards, mulligans, modes.
import { faceOf, isType, manaValueOf, nameOf, permanents, statsOf } from '../state.ts';
import type { Answer, Effect, Game, Prompt, Target } from '../types.ts';
import { boardThreat, cardValue, effectWorth } from './values.ts';

function scoreTarget(game: Game, prompt: Prompt, target: Target): number {
  const me = prompt.player;
  if (target.kind === 'stack') {
    const item = game.stack.find((entry) => entry.id === target.id)!;
    return (item.controller === me ? -10 : 5) + manaValueOf(game.cards[item.card]);
  }
  if (target.kind === 'player') {
    const player = game.players[target.id];
    if (prompt.intent === 'harm') {
      if (target.id === me) return -50;
      const amt = prompt.amount ?? 0;
      return amt >= player.life && player.seat !== 'horde'
        ? 100
        : 2.5 +
            amt * 0.35 +
            boardThreat(game, target.id) * 0.03 +
            (player.seat === 'dummy' || player.seat === 'horde' ? 3 : 0);
    }
    return target.id === me ? 5 : -5;
  }
  const card = game.cards[target.id];
  const v = cardValue(game, card);
  const mine = card.controller === me;
  if (prompt.op === 'returnFromGraveyard') return v;
  if (prompt.op === 'pick') return isType(card, 'Creature') ? statsOf(game, card).power : 0;
  if (prompt.op === 'attach')
    return mine
      ? (card.commander ? 6 : 0) +
          v +
          (card.attacking ? 1 : 0) -
          (permanents(game).some((other) => other.attached === card.id) ? 3 : 0)
      : isHarmfulAura(game, prompt)
        ? v
        : -v;
  if (prompt.intent === 'harm') {
    if (mine) return -v - 5;
    if (prompt.op === 'damage' && isType(card, 'Creature')) {
      const left = statsOf(game, card).toughness - card.damage;
      return (prompt.amount ?? 0) >= left ? v + 3 : v * 0.15;
    }
    if (prompt.op === 'tap' && card.tapped) return -1;
    return v;
  }
  if (prompt.op === 'untap') return mine && card.tapped ? v : 0;
  return mine ? v + (card.attacking ? 3 : 0) : -v;
}

const isHarmfulAura = (game: Game, prompt: Prompt) =>
  prompt.source !== undefined &&
  faceOf(game.cards[prompt.source]).script.statics.some(
    (ability) =>
      ability.kind === 'anthem' && (ability.negative?.[1] || ability.keywords.includes('pacified')),
  );

const keepValue = (game: Game, me: number, id: number) => {
  const card = game.cards[id];
  const lands = game.players[me].battlefield.filter((x) => isType(game.cards[x], 'Land')).length;
  const inHand = game.players[me].hand.filter((x) => isType(game.cards[x], 'Land')).length;
  if (isType(card, 'Land')) return lands + inHand < 6 ? 9 - lands * 0.5 : 2;
  return (
    Math.min(manaValueOf(card), 7) * 0.8 +
    2 -
    (manaValueOf(card) > lands + 4 ? 3 : 0) +
    (card.zone === 'battlefield' ? cardValue(game, card) : 0)
  );
};

export function goodHand(game: Game, playerId: number): boolean {
  const h = game.players[playerId].hand;
  const l = h.filter((id) => isType(game.cards[id], 'Land')).length;
  return (
    (l >= 2 &&
      l <= 5 &&
      h.some((id) => !isType(game.cards[id], 'Land') && manaValueOf(game.cards[id]) <= 4)) ||
    game.players[playerId].mulligans >= 2
  );
}

export function pickAnswer(game: Game, prompt: Prompt): Answer {
  const targets = prompt.options ?? [];
  switch (prompt.kind) {
    case 'mulligan':
      return { yes: goodHand(game, prompt.player) };
    case 'respond':
      return {};
    case 'manual':
      return {};
    case 'yesno':
      return { yes: prompt.op !== 'shock' || game.players[prompt.player].life > 12 };
    case 'mode': {
      const item = game.stack.at(-1);
      const effect = item?.effects.find((inner) => inner.op === 'modal') as
        Extract<Effect, { op: 'modal' }> | undefined;
      let best = 0,
        bs = -1e9;
      (prompt.modes ?? []).forEach((t, i) => {
        const e = effect?.modes.find((x) => x.text.replace(/~/g, nameOf(game, item!.card)) === t);
        const s = e
          ? e.effects.reduce((a, inner) => a + effectWorth(game, inner, prompt.player, item!.card), 0)
          : 0;
        if (s > bs) {
          bs = s;
          best = i;
        }
      });
      return { mode: best };
    }
    case 'scry':
      return {
        targets: targets.filter((target) => {
          const card = game.cards[target.id];
          const lands = game.players[prompt.player].battlefield.filter((x) =>
            isType(game.cards[x], 'Land'),
          ).length;
          return isType(card, 'Land')
            ? lands >= 6
            : manaValueOf(card) > lands + 3 || (lands < 3 && manaValueOf(card) > 4);
        }),
      };
    default: {
      if (prompt.intent === 'lose')
        return {
          targets: targets
            .slice()
            .sort((a, b) => keepValue(game, prompt.player, a.id) - keepValue(game, prompt.player, b.id))
            .slice(0, prompt.min),
        };
      if (prompt.intent === 'keep') {
        const f =
          prompt.op === 'fromHand'
            ? (target: Target) => cardValue(game, game.cards[target.id]) + manaValueOf(game.cards[target.id])
            : (target: Target) =>
                keepValue(game, prompt.player, target.id) + cardValue(game, game.cards[target.id]) * 0.3;
        return {
          targets: targets
            .slice()
            .sort((a, b) => f(b) - f(a))
            .slice(0, prompt.max),
        };
      }
      const r = targets
        .map((target) => ({ t: target, s: scoreTarget(game, prompt, target) }))
        .sort((a, b) => b.s - a.s);
      const pos = r.filter((x) => x.s > 0);
      let k = Math.max(prompt.min, Math.min(prompt.max, pos.length));
      if (prompt.op === 'damage' && prompt.amount && prompt.max > 3) k = Math.max(1, Math.min(k, 1));
      return { targets: r.slice(0, k).map((x) => x.t) };
    }
  }
}
