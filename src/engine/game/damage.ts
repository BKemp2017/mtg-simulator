// Damage and life totals.
import { faceOf, hasKeyword, isType, nameOf, statsOf } from '../state.ts';
import type { Card, Game, Player, Target } from '../types.ts';
import { say } from './log.ts';
import { crown } from './monarch.ts';
import { fireTriggers } from './triggers.ts';
import { mill } from './zones.ts';

export function damage(game: Game, source: Card, target: Target, amount: number, combat = false) {
  if (amount <= 0) return;
  // Read this first: dealing the damage could change it.
  const lifelink = hasKeyword(game, source, 'lifelink');
  game.version++;
  const dealt =
    target.kind === 'player'
      ? damagePlayer(game, source, game.players[target.id], amount, combat)
      : damagePermanent(game, source, game.cards[target.id], amount, combat);
  if (dealt && lifelink) gainLife(game, source.controller, amount);
}

/** Returns false if the damage did nothing. */
function damagePlayer(game: Game, source: Card, player: Player, amount: number, combat: boolean): boolean {
  if (player.lost) return false;
  const infect = hasKeyword(game, source, 'infect');
  const toxic = combat ? (faceOf(source).script.toxic ?? 0) : 0;
  givePoison(game, source, player, (infect ? amount : 0) + toxic);
  if (player.id !== source.controller) game.players[source.controller].damageDealt += amount;

  if (player.seat === 'horde') {
    // The horde loses cards instead of life. Combat gets one summary line of its own.
    if (!combat)
      say(game, source.controller, `${nameOf(game, source.id)} deals ${amount} to the horde.`, source.id);
    const wasQuiet = game.quiet;
    if (combat) game.quiet = true;
    mill(game, player, amount);
    game.quiet = wasQuiet;
  } else {
    if (!infect) player.life -= amount;
    if (!combat)
      say(
        game,
        source.controller,
        `${nameOf(game, source.id)} deals ${amount} to ${player.name} (${player.life} life).`,
        source.id,
      );
    if (combat && source.commander)
      player.commanderDamage[source.id] = (player.commanderDamage[source.id] ?? 0) + amount;
  }
  if (combat && game.monarch === player.id && isType(source, 'Creature'))
    crown(game, source.controller, source.id);
  fireTriggers(game, 'damagesPlayer', { card: source, player: player.id, combat });
  return true;
}

function givePoison(game: Game, source: Card, player: Player, count: number) {
  if (!count || player.seat === 'horde') return;
  const total = (player.counters.poison ?? 0) + count;
  player.counters.poison = total;
  say(
    game,
    player.id,
    `gets ${count} poison counter${count > 1 ? 's' : ''} (${total} of 10).`,
    source.id,
    'A player with ten poison counters loses, no matter how much life they have.',
  );
}

/** Returns false if the damage did nothing. */
function damagePermanent(game: Game, source: Card, card: Card, amount: number, combat: boolean): boolean {
  const { protection } = statsOf(game, card);
  if (card.zone !== 'battlefield' || faceOf(source).colors.some((color) => protection.has(color)))
    return false;
  // 122.1c: a shield counter takes the hit instead.
  if (card.counters.shield > 0) {
    card.counters.shield--;
    say(game, card.controller, `A shield counter protects ${nameOf(game, card.id)}.`, card.id);
    return false;
  }
  const { keywords } = statsOf(game, source);
  const addCounters = (kind: string, count: number) => {
    card.counters[kind] = (card.counters[kind] ?? 0) + count;
  };
  if (isType(card, 'Planeswalker') && !isType(card, 'Creature')) addCounters('loyalty', -amount);
  else {
    if (keywords.has('infect') || keywords.has('wither')) addCounters('-1/-1', amount);
    else card.damage += amount;
    if (keywords.has('deathtouch')) card.deathtouched = true;
  }
  if (!combat)
    say(
      game,
      source.controller,
      `${nameOf(game, source.id)} deals ${amount} to ${nameOf(game, card.id)}.`,
      source.id,
    );
  return true;
}

export function gainLife(game: Game, playerId: number, amount: number) {
  if (amount <= 0) return;
  const player = game.players[playerId];
  if (player.seat === 'horde') return;
  player.life += amount;
  say(game, playerId, `gains ${amount} life.`);
  fireTriggers(game, 'gainLife', { player: playerId });
}

/** A land that asked for life enters untapped after all. */
export function payShock(game: Game, card: Card, life: number) {
  game.players[card.controller].life -= life;
  card.tapped = false;
  game.version++;
  say(game, card.controller, `pays ${life} life, so ${nameOf(game, card.id)} is untapped.`, card.id);
}
