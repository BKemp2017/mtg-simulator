// Damage and life totals.
import { faceOf, isType, nameOf, statsOf } from '../state.ts';
import type { Card, Game, Target } from '../types.ts';
import { say } from './log.ts';
import { fireTriggers } from './triggers.ts';
import { mill } from './zones.ts';

export function damage(game: Game, source: Card, target: Target, k: number, combat = false) {
  if (k <= 0) return;
  const kw = statsOf(game, source).keywords;
  game.version++;
  if (target.kind === 'player') {
    const player = game.players[target.id];
    if (player.lost) return;
    const poison = (kw.has('infect') ? k : 0) + (combat ? (faceOf(source).script.toxic ?? 0) : 0);
    if (poison && player.seat !== 'horde') {
      player.counters.poison = (player.counters.poison ?? 0) + poison;
      say(
        game,
        player.id,
        `gets ${poison} poison counter${poison > 1 ? 's' : ''} (${player.counters.poison} of 10).`,
        source.id,
        'A player with ten poison counters loses, no matter how much life they have.',
      );
    }
    game.players[source.controller].damageDealt += player.id !== source.controller ? k : 0;
    if (player.seat === 'horde') {
      if (!combat)
        say(game, source.controller, `${nameOf(game, source.id)} deals ${k} to the horde.`, source.id);
      const q = game.quiet;
      if (combat) game.quiet = true;
      mill(game, player, k);
      game.quiet = q;
    } else {
      if (!kw.has('infect')) player.life -= k;
      if (!combat)
        say(
          game,
          source.controller,
          `${nameOf(game, source.id)} deals ${k} to ${player.name} (${player.life} life).`,
          source.id,
        );
      if (combat && source.commander) {
        player.commanderDamage[source.id] = (player.commanderDamage[source.id] ?? 0) + k;
      }
    }
    fireTriggers(game, 'damagesPlayer', { card: source, player: target.id, combat });
  } else if (target.kind === 'card') {
    const card = game.cards[target.id];
    if (
      card.zone !== 'battlefield' ||
      faceOf(source).colors.some((x) => statsOf(game, card).protection.has(x))
    )
      return;
    if (card.counters.shield > 0) {
      card.counters.shield--;
      say(game, card.controller, `A shield counter protects ${nameOf(game, card.id)}.`, card.id);
      return;
    } // 122.1c
    if (isType(card, 'Planeswalker') && !isType(card, 'Creature'))
      card.counters.loyalty = (card.counters.loyalty ?? 0) - k;
    else {
      if (kw.has('infect') || kw.has('wither')) card.counters['-1/-1'] = (card.counters['-1/-1'] ?? 0) + k;
      else card.damage += k;
      if (kw.has('deathtouch')) card.deathtouched = true;
    }
    if (!combat)
      say(
        game,
        source.controller,
        `${nameOf(game, source.id)} deals ${k} to ${nameOf(game, card.id)}.`,
        source.id,
      );
  }
  if (kw.has('lifelink')) gainLife(game, source.controller, k);
}

export function gainLife(game: Game, playerId: number, k: number) {
  if (k <= 0) return;
  const player = game.players[playerId];
  if (player.seat === 'horde') return;
  player.life += k;
  say(game, playerId, `gains ${k} life.`);
  fireTriggers(game, 'gainLife', { player: playerId });
}

export function payShock(game: Game, card: Card, n: number) {
  game.players[card.controller].life -= n;
  card.tapped = false;
  game.version++;
  say(game, card.controller, `pays ${n} life, so ${nameOf(game, card.id)} is untapped.`, card.id);
}
