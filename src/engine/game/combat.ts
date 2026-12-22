// Attacking, blocking and combat damage.
import {
  attackers,
  canAttack,
  canBlock,
  defenderPlayer,
  hasKeyword,
  nameOf,
  opponents,
  permanents,
  statsOf,
} from '../state.ts';
import type { Card, Game, Target } from '../types.ts';
import { damage } from './damage.ts';
import { listNames, say } from './log.ts';
import { pump } from './stack.ts';
import { fireTriggers } from './triggers.ts';

export function declareAttack(game: Game, ds: { id: number; def: Target }[]) {
  if (game.phase !== 'attackers' || game.stage) return;
  game.stage = 1;
  const ok = ds.filter(
    (d) => canAttack(game, game.cards[d.id]) && game.cards[d.id].controller === game.active,
  );
  for (const id of game.players[game.active].battlefield) {
    const card = game.cards[id];
    const player = opponents(game, game.active)[0];
    if (
      player &&
      hasKeyword(game, card, 'mustattack') &&
      canAttack(game, card) &&
      !ok.some((d) => d.id === id)
    ) {
      ok.push({ id, def: { kind: 'player', id: player.id } });
      say(game, game.active, `has to attack with ${nameOf(game, id)}.`, id);
    }
  } // 508.1d
  for (const d of ok) {
    const card = game.cards[d.id];
    card.attacking = d.def;
    if (!hasKeyword(game, card, 'vigilance')) card.tapped = true;
  }
  game.version++;
  if (ok.length) {
    game.attacked = true;
    const by = new Map<string, string[]>();
    for (const d of ok) {
      const n = d.def.kind === 'player' ? game.players[d.def.id].name : nameOf(game, d.def.id);
      by.set(n, [...(by.get(n) ?? []), nameOf(game, d.id)]);
    }
    for (const [n, l] of by) say(game, game.active, `attacks ${n} with ${listNames(l)}.`, ok[0].id);
  }
  for (const d of ok)
    fireTriggers(game, 'attacks', {
      card: game.cards[d.id],
      player: defenderPlayer(game, d.def),
      def: d.def,
    });
  if (ok.length) fireTriggers(game, 'youAttack', { player: game.active });
  pump(game);
}

export function declareBlocks(game: Game, playerId: number, bs: { blocker: number; attacker: number }[]) {
  if (game.phase !== 'blockers' || game.blocksLeft[0] !== playerId) return;
  game.blocksLeft.shift();
  const per = new Map<number, number[]>();
  for (const b of bs) {
    const card = game.cards[b.blocker],
      other = game.cards[b.attacker];
    if (
      card.controller === playerId &&
      other.attacking &&
      defenderPlayer(game, other.attacking) === playerId &&
      canBlock(game, card, other)
    )
      per.set(other.id, [...(per.get(other.id) ?? []), card.id]);
  }
  for (const [a, l] of per) {
    const card = game.cards[a];
    if (hasKeyword(game, card, 'menace') && l.length < 2) continue;
    card.blocked = true;
    for (const b of l) {
      game.cards[b].blocking = a;
      fireTriggers(game, 'blocks', { card: game.cards[b] });
    }
    say(
      game,
      playerId,
      `blocks ${nameOf(game, a)} with ${l.map((x) => nameOf(game, x)).join(' and ')}.`,
      l[0],
    );
  }
  game.version++;
  pump(game);
}

export function combatDamage(game: Game) {
  const cards = attackers(game);
  const bl = (a: Card) => permanents(game).filter((b) => b.blocking === a.id);
  const firsts = [...cards, ...permanents(game).filter((card) => card.blocking !== null)].some(
    (card) => hasKeyword(game, card, 'first strike') || hasKeyword(game, card, 'double strike'),
  );
  const hits = (card: Card, first: boolean) => {
    const d = hasKeyword(game, card, 'double strike'),
      f = hasKeyword(game, card, 'first strike');
    return first ? f || d : !f || d;
  };
  if (game.stage === 0 && !firsts) game.stage = 1;
  const first = game.stage === 0;
  game.stage++;
  const todo: [Card, Target, number][] = [];
  for (const a of cards) {
    const group = bl(a);
    if (hits(a, first)) {
      let k = Math.max(0, statsOf(game, a).power);
      const dt = hasKeyword(game, a, 'deathtouch');
      if (!a.blocked) todo.push([a, a.attacking!, k]);
      else {
        group.sort(
          (card, other) =>
            statsOf(game, card).toughness - card.damage - (statsOf(game, other).toughness - other.damage),
        );
        const tr = hasKeyword(game, a, 'trample');
        group.forEach((b, i) => {
          const need = dt ? 1 : Math.max(1, statsOf(game, b).toughness - b.damage);
          const d = i === group.length - 1 && !tr ? k : Math.min(k, need);
          if (d > 0) todo.push([a, { kind: 'card', id: b.id }, d]);
          k -= d;
        });
        if (tr && k > 0) todo.push([a, a.attacking!, k]);
      }
    }
    for (const b of group)
      if (hits(b, first)) todo.push([b, { kind: 'card', id: a.id }, Math.max(0, statsOf(game, b).power)]);
  }
  for (const [card, target, k] of todo) damage(game, card, target, k, true);
  for (const player of game.players) {
    const h = todo.filter(([, target, k]) => target.kind === 'player' && target.id === player.id && k > 0);
    if (h.length)
      say(
        game,
        player.id,
        player.seat === 'horde'
          ? `takes ${h.reduce((a, x) => a + x[2], 0)} combat damage, so it loses that many cards (${player.library.length} left).`
          : `takes ${h.reduce((a, x) => a + x[2], 0)} combat damage from ${listNames(h.map((x) => nameOf(game, x[0].id)))} (${player.life} life).`,
        h[0][0].id,
      );
  }
}

export function endCombat(game: Game) {
  for (const card of permanents(game)) {
    card.attacking = null;
    card.blocking = null;
    card.blocked = false;
  }
  game.version++;
}
