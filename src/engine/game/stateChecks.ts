// State-based actions (rule 704): what the game tidies up before anyone gets to act.
import { defenderPlayer, faceOf, isType, livingPlayers, nameOf, permanents, statsOf } from '../state.ts';
import type { Game, Player } from '../types.ts';
import { payShock } from './damage.ts';
import { say } from './log.ts';
import { ask } from './prompts.ts';
import { asTargets } from './targets.ts';
import { leaveZone, move, putInGraveyard } from './zones.ts';

export function loseGame(game: Game, player: Player, why: string) {
  if (player.lost) return;
  player.lost = true;
  player.lostBecause = why;
  say(game, player.id, `is out of the game: ${why}.`);
  // 800.4a: everything they own leaves, and anything they had borrowed goes back.
  for (const id of player.battlefield.slice()) {
    const card = game.cards[id];
    if (card.owner !== player.id && !game.players[card.owner].lost) {
      leaveZone(game, card);
      card.controller = card.owner;
      card.attacking = null;
      card.blocking = null;
      card.summoningSick = true;
      game.players[card.owner].battlefield.push(id);
    }
  }
  for (const card of permanents(game))
    if (card.owner === player.id || card.controller === player.id) {
      leaveZone(game, card);
      card.zone = 'gone';
    }
  for (const card of permanents(game)) {
    if (card.attached !== null && game.cards[card.attached].zone !== 'battlefield') {
      card.attached = null;
      card.lostHost = true;
    }
    if (card.blocking !== null && game.cards[card.blocking].zone !== 'battlefield') card.blocking = null;
  }
  game.stack = game.stack.filter((item) => item.controller !== player.id);
  game.triggers = game.triggers.filter((item) => item.controller !== player.id);
  game.blocksLeft = game.blocksLeft.filter((x) => x !== player.id);
  for (const card of permanents(game))
    if (card.attacking && defenderPlayer(game, card.attacking) === player.id) card.attacking = null;
  if (game.pending?.player === player.id) game.pending = null;
  game.version++;
}

export function checkStateBasedActions(game: Game): boolean {
  let did = false;
  for (const player of game.players) {
    if (player.lost || player.seat === 'horde') continue;
    const cmd = Object.entries(player.commanderDamage).find(([, d]) => d >= 21);
    const why =
      player.life <= 0
        ? 'no life left'
        : player.drewFromEmpty
          ? 'had to draw from an empty library'
          : (player.counters.poison ?? 0) >= 10
            ? 'ten poison counters'
            : cmd
              ? `21 commander damage from ${nameOf(game, +cmd[0])}`
              : '';
    if (why) {
      loseGame(game, player, why);
      did = true;
    }
  }
  const dead: number[] = [],
    zero: number[] = [];
  for (const card of permanents(game)) {
    const both = Math.min(card.counters['+1/+1'] ?? 0, card.counters['-1/-1'] ?? 0);
    if (both > 0) {
      card.counters['+1/+1'] -= both;
      card.counters['-1/-1'] -= both;
      game.version++;
    } // 704.5q
    if (isType(card, 'Creature')) {
      const stats = statsOf(game, card);
      if (stats.toughness <= 0) zero.push(card.id);
      else if ((card.damage >= stats.toughness || card.deathtouched) && !stats.keywords.has('indestructible'))
        dead.push(card.id);
    } else if (isType(card, 'Planeswalker') && (card.counters.loyalty ?? 0) <= 0) zero.push(card.id);
    if (
      faceOf(card).subtypes.includes('Aura') &&
      card.attached === null &&
      card.lostHost &&
      !game.stack.some((item) => item.card === card.id)
    )
      zero.push(card.id);
  }
  if (dead.length || zero.length) {
    putInGraveyard(game, [...zero, ...dead]);
    did = true;
  }
  for (const player of game.players) {
    const seen = new Map<string, number>();
    for (const id of player.battlefield) {
      const face = faceOf(game.cards[id]);
      if (!face.supertypes.includes('Legendary')) continue;
      const old = seen.get(face.name);
      if (old === undefined) {
        seen.set(face.name, id);
        continue;
      }
      const same = player.battlefield.filter(
        (x) =>
          faceOf(game.cards[x]).name === face.name && faceOf(game.cards[x]).supertypes.includes('Legendary'),
      );
      did = true; // 704.5j
      if (player.seat === 'human') {
        ask(game, {
          player: player.id,
          kind: 'cards',
          title: `Legend rule: which ${face.name} do you keep?`,
          text: 'You can control only one legendary permanent with the same name. The others go to the graveyard.',
          options: asTargets(same),
          min: 1,
          max: 1,
          intent: 'keep',
          op: 'legend',
        });
        return true;
      }
      say(game, player.id, `Legend rule: only one ${face.name} can stay.`, id);
      putInGraveyard(
        game,
        same.filter((x) => x !== id),
        'is put into the graveyard',
      );
      break;
    }
  }
  for (const player of game.players) {
    if (player.lost) continue;
    for (const id of player.battlefield) {
      const card = game.cards[id];
      if (!card.shockLife) continue;
      const n = card.shockLife;
      card.shockLife = 0;
      if (player.seat === 'human') {
        ask(game, {
          player: player.id,
          kind: 'yesno',
          title: `${nameOf(game, id)}: pay ${n} life?`,
          text: `If you do, it enters untapped and you can use it now. You have ${player.life} life.`,
          source: id,
          min: 0,
          max: 0,
          intent: 'help',
          op: 'shock',
          amount: n,
        });
        return true;
      }
      if (player.life > 12) payShock(game, card, n);
      did = true;
    }
    for (const key in player.timesCast) {
      const id = +key,
        card = game.cards[id];
      if (!card.askCommandZone) continue;
      card.askCommandZone = false;
      const zone = card.zone;
      if (zone === 'gone' || zone === 'command' || zone === 'stack' || zone === 'battlefield') continue;
      if (player.seat === 'human') {
        ask(game, {
          player: player.id,
          kind: 'yesno',
          title: `Put ${nameOf(game, id)} in the command zone?`,
          text: `Otherwise it goes to your ${zone}. From the command zone, you can cast it again for {2} more each time.`,
          source: id,
          min: 0,
          max: 0,
          intent: 'help',
          op: 'commandZone',
        });
        return true;
      }
      const nm = nameOf(game, id);
      move(game, id, 'command');
      say(game, player.id, `${nm} goes back to the command zone.`, id);
      did = true;
    }
  }
  // Results
  const left = livingPlayers(game);
  const human = game.players.find((player) => player.seat === 'human');
  const horde = game.players.find((player) => player.seat === 'horde');
  if (
    horde &&
    !horde.lost &&
    !horde.library.length &&
    !horde.battlefield.some((id) => isType(game.cards[id], 'Creature')) &&
    game.phase !== 'setup'
  ) {
    loseGame(game, horde, 'the horde has run out');
    return true;
  }
  if (!game.over && (left.length <= 1 || (human?.lost && !game.quiet))) {
    game.over = true;
    game.winner = left.length === 1 ? left[0].id : (left.sort((a, b) => b.life - a.life)[0]?.id ?? null);
    game.pending = null;
    game.stack = [];
    game.triggers = [];
    if (left.length === 1) say(game, game.winner!, 'wins the game!');
  }
  return did;
}
