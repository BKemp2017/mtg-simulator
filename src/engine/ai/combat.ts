// Decides who attacks whom, and who blocks what.
import {
  attackers,
  canAttack,
  canBlock,
  defenderPlayer,
  faceOf,
  hasKeyword,
  isType,
  matches,
  nameOf,
  opponents,
  permanents,
  statsOf,
} from '../state.ts';
import type { Card, Game, Target } from '../types.ts';
import { boardThreat, cardValue } from './values.ts';

export interface AttackPlan {
  id: number;
  def: Target;
  why: string;
}

export function planAttack(game: Game, playerId: number): AttackPlan[] {
  const mine = game.players[playerId].battlefield
    .map((id) => game.cards[id])
    .filter((card) => canAttack(game, card));
  const foes = opponents(game, playerId);
  if (!mine.length || !foes.length) return [];
  const all = permanents(game);
  const blockersOf = (q: number) =>
    all.filter((card) => card.controller === q && isType(card, 'Creature') && !card.tapped);
  // Could they kill us on the way back?
  const crack =
    foes.reduce(
      (a, player) =>
        a +
        (player.seat === 'dummy'
          ? 0
          : all
              .filter((card) => card.controller === player.id && isType(card, 'Creature'))
              .reduce((b, card) => b + Math.max(0, statsOf(game, card).power), 0)) *
          (foes.length > 1 ? 0.55 : 1),
      0,
    ) * (foes.some((player) => player.seat === 'horde') ? 1.35 : 1);
  const life = game.players[playerId].life;
  const out: AttackPlan[] = [];
  const target = foes
    .map((player) => {
      const cards = blockersOf(player.id);
      const open = mine
        .filter((a) => !cards.some((b) => canBlock(game, b, a)))
        .reduce((s, a) => s + statsOf(game, a).power, 0);
      return {
        f: player,
        bs: cards,
        open,
        s:
          open * 2 -
          player.life * 0.25 +
          boardThreat(game, player.id) * 0.25 -
          cards.length +
          (player.seat !== 'horde' && open >= player.life ? 200 : 0),
      };
    })
    .sort((a, b) => b.s - a.s);
  const lethal = target.find((t) => t.f.seat !== 'horde' && t.open >= t.f.life);
  if (lethal)
    return mine.map((a) => ({
      id: a.id,
      def: { kind: 'player', id: lethal.f.id },
      why: `This is lethal on ${lethal.f.name}.`,
    }));
  let guard = 0;
  const need = life - crack < 12;
  for (const a of mine.sort((card, other) => statsOf(game, other).power - statsOf(game, card).power)) {
    const stats = statsOf(game, a);
    const trig = faceOf(a).script.triggers.some((trigger) => trigger.on === 'attacks');
    if (stats.power <= 0 && !trig) continue;
    let best: { t: (typeof target)[number]; v: number; why: string } | null = null;
    for (const t of target) {
      const cards = t.bs.filter((b) => canBlock(game, b, a));
      let v = 0,
        why = '';
      if (!cards.length || (stats.keywords.has('menace') && cards.length < 2)) {
        v = stats.power + 2;
        why = `${t.f.name} has nothing that can block it.`;
      } else {
        const kills = (b: Card) =>
          (statsOf(game, b).power >= stats.toughness && !stats.keywords.has('indestructible')) ||
          hasKeyword(game, b, 'deathtouch');
        const dies = (b: Card) =>
          stats.power >= statsOf(game, b).toughness || stats.keywords.has('deathtouch');
        const worst = cards
          .map((b) => (kills(b) ? -cardValue(game, a) : 0) + (dies(b) ? cardValue(game, b) * 0.9 : 0))
          .reduce((x, y) => Math.min(x, y));
        v = worst + stats.power * 0.25;
        why = worst >= 0 ? 'Any block is bad for them.' : 'They could trade with it.';
      }
      if (trig) v += 2.5;
      v += t.s * 0.02;
      if (!best || v > best.v) best = { t, v, why };
    }
    if (
      faceOf(a).script.triggers.some(
        (trigger) =>
          trigger.on === 'attacks' &&
          trigger.effects.some(
            (effect) =>
              effect.op === 'may' &&
              effect.effects.some(
                (inner) =>
                  inner.op === 'fromHand' &&
                  game.players[playerId].hand.some((h) =>
                    matches(game, game.cards[h], inner.filter, playerId),
                  ),
              ),
          ),
      )
    ) {
      best!.v += 9;
      best!.why = 'Its attack trigger puts a big card into play for free.';
    }
    const mustStay = need && guard < Math.ceil(crack / 6) && !stats.keywords.has('vigilance') && best!.v < 8;
    if (mustStay) {
      guard++;
      continue;
    }
    if (best && best.v > 0.4 && !(a.commander && best.v < 2))
      out.push({ id: a.id, def: { kind: 'player', id: best.t.f.id }, why: best.why });
  }
  // A planeswalker that one unblocked attacker can finish is worth more than the same damage to a player.
  for (const player of foes)
    for (const id of game.players[player.id].battlefield) {
      const card = game.cards[id];
      if (!isType(card, 'Planeswalker') || isType(card, 'Creature')) continue;
      const hit = out
        .filter(
          (o) =>
            o.def.kind === 'player' &&
            o.def.id === player.id &&
            statsOf(game, game.cards[o.id]).power >= (card.counters.loyalty ?? 0) &&
            o.why.includes('nothing that can block'),
        )
        .sort((x, y) => statsOf(game, game.cards[x.id]).power - statsOf(game, game.cards[y.id]).power)[0];
      if (hit) {
        hit.def = { kind: 'card', id };
        hit.why = `It can take out ${nameOf(game, id)}.`;
      }
    }
  return out;
}

export interface BlockPlan {
  blocker: number;
  attacker: number;
  why: string;
}

export function planBlocks(game: Game, playerId: number): BlockPlan[] {
  const cards = attackers(game)
    .filter((a) => a.attacking && defenderPlayer(game, a.attacking) === playerId)
    .sort((a, b) => statsOf(game, b).power - statsOf(game, a).power);
  const free = game.players[playerId].battlefield
    .map((id) => game.cards[id])
    .filter((card) => isType(card, 'Creature') && !card.tapped);
  const out: BlockPlan[] = [];
  let incoming = cards
    .filter((a) => a.attacking!.kind === 'player')
    .reduce((s, a) => s + statsOf(game, a).power * (hasKeyword(game, a, 'double strike') ? 2 : 1), 0);
  const life = game.players[playerId].life;
  const used = new Set<number>();
  const cmdDanger = (a: Card) =>
    a.commander && (game.players[playerId].commanderDamage[a.id] ?? 0) + statsOf(game, a).power >= 21;
  for (const a of cards) {
    if (hasKeyword(game, a, 'menace')) continue;
    const stats = statsOf(game, a);
    const o = free
      .filter((b) => !used.has(b.id) && canBlock(game, b, a))
      .map((b) => {
        const size = statsOf(game, b);
        const first = stats.keywords.has('first strike') || stats.keywords.has('double strike');
        const dies =
          (stats.power >= size.toughness - b.damage || stats.keywords.has('deathtouch')) &&
          !size.keywords.has('indestructible');
        const kills =
          (size.power >= stats.toughness - a.damage || size.keywords.has('deathtouch')) &&
          !stats.keywords.has('indestructible') &&
          !(first && dies && !size.keywords.has('first strike'));
        return {
          b,
          dies,
          kills,
          v: (kills ? cardValue(game, a) : 0) - (dies ? cardValue(game, b) : 0) + (dies ? 0 : 0.5),
        };
      })
      .sort((x, y) => y.v - x.v);
    if (!o.length) continue;
    const danger = incoming >= life - 3 || cmdDanger(a);
    const good =
      o[0].v > 0.4
        ? o[0]
        : danger
          ? o.slice().sort((x, y) => cardValue(game, x.b) - cardValue(game, y.b))[0]
          : null;
    if (!good) continue;
    used.add(good.b.id);
    incoming -= stats.power;
    out.push({
      blocker: good.b.id,
      attacker: a.id,
      why:
        good.kills && !good.dies
          ? 'It kills the attacker and survives.'
          : good.kills
            ? 'They trade, and you come out ahead.'
            : good.dies
              ? 'A chump block: you lose the creature, but you stay alive.'
              : 'It stops the damage and survives.',
    });
  }
  return out;
}
