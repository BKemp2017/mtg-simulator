// Explains attacks and blocks with the numbers on the table.
import type { AttackPlan, BlockPlan } from '../ai/combat.ts';
import {
  attackers,
  canAttack,
  canBlock,
  defenderPlayer,
  faceOf,
  hasKeyword,
  isType,
  permanents,
  statsOf,
  sum,
} from '../state.ts';
import type { Card, Game } from '../types.ts';
import type { Explained, Other } from './plays.ts';
import { boardThreat } from '../ai/values.ts';
import { body, nick, phrasesFor } from './summary.ts';

const powerOf = (game: Game, card: Card) => Math.max(0, statsOf(game, card).power);
const intro = (game: Game, card: Card) => `${nick(game, card.id)} (${body(game, card)})`;
const untapped = (game: Game, player: number) =>
  permanents(game).filter((card) => card.controller === player && isType(card, 'Creature') && !card.tapped);

/** What happens if this blocker steps in front of this attacker. */
function clash(game: Game, attacker: Card, blocker: Card) {
  const [a, b] = [statsOf(game, attacker), statsOf(game, blocker)];
  const kills = (mine: typeof a, theirs: typeof a, damage: number) =>
    (mine.power >= theirs.toughness - damage || mine.keywords.has('deathtouch')) &&
    mine.power > 0 &&
    !theirs.keywords.has('indestructible');
  return { attackerDies: kills(b, a, attacker.damage), blockerDies: kills(a, b, blocker.damage) };
}

/** Why nothing on their side can stop it. */
function whyFree(game: Game, attacker: Card, defenders: Card[], name: string): string {
  if (!defenders.length) return `${name} has no untapped creatures to block with`;
  const word = ['flying', 'menace', 'fear', 'intimidate'].find((each) => hasKeyword(game, attacker, each));
  if (hasKeyword(game, attacker, 'unblockable')) return "it can't be blocked";
  if (word === 'menace') return `it has menace, and ${name} doesn't have two creatures to block it together`;
  return word
    ? `it has ${word}, and none of ${name}'s untapped creatures can block that`
    : `none of ${name}'s creatures can block it`;
}

function explainAttacker(game: Game, attacker: Card, defender: number): string {
  const { name } = game.players[defender];
  const theirs = untapped(game, defender);
  const blockers = theirs.filter((card) => canBlock(game, card, attacker));
  const who = intro(game, attacker);
  if (!blockers.length || (hasKeyword(game, attacker, 'menace') && blockers.length < 2))
    return `${who} is safe to send: ${whyFree(game, attacker, theirs, name)}.`;
  const deadly = blockers.filter((card) => clash(game, attacker, card).attackerDies);
  if (!deadly.length)
    return `${who} survives any block ${name} can make${blockers.some((card) => clash(game, attacker, card).blockerDies) ? ', and would kill the blocker' : ''}.`;
  const worst = deadly.sort((a, b) => powerOf(game, b) - powerOf(game, a))[0];
  if (clash(game, attacker, worst).blockerDies)
    return `${who} could be blocked by ${intro(game, worst)}, but then both die, and that's a fair trade for you.`;
  const trigger = faceOf(attacker).script.triggers.find(({ on }) => on === 'attacks' || on === 'youAttack');
  const [gets] = trigger ? phrasesFor(trigger.effects, 1) : [];
  return `${who} could die to a block by ${intro(game, worst)}. ${
    gets
      ? `But as soon as it attacks, it ${gets}, and that's worth the risk`
      : 'It’s a risk, but the damage is worth it'
  }.`;
}

/** What could hit you next turn if everything that attacks is tapped. */
function returnFire(game: Game, me: number, attacking: number[]) {
  const theirs = permanents(game).filter(
    (card) =>
      card.controller !== me && isType(card, 'Creature') && game.players[card.controller].seat !== 'dummy',
  );
  const home = untapped(game, me).filter(
    (card) => !attacking.includes(card.id) || hasKeyword(game, card, 'vigilance'),
  );
  return { damage: sum(theirs, (card) => powerOf(game, card)), home };
}

function whyHome(game: Game, me: number, card: Card, defender: number): string {
  const blockers = untapped(game, defender).filter((other) => canBlock(game, other, card));
  const deadly = blockers.filter((other) => clash(game, card, other).attackerDies);
  if (powerOf(game, card) === 0) return 'it has no power, so it would deal no damage';
  if (deadly.length) {
    const [worst] = deadly;
    const trade = clash(game, card, worst).blockerDies;
    return `${intro(game, worst)} could block it${trade ? ' and trade with it' : ' and kill it for free'}`;
  }
  return `it's more useful at home as a blocker while you're at ${game.players[me].life} life`;
}

export function explainAttack(game: Game, me: number, plan: AttackPlan[]): Explained {
  const mine = game.players[me].battlefield
    .map((id) => game.cards[id])
    .filter((card) => canAttack(game, card));
  const rivals = game.players.filter((player) => player.id !== me && !player.lost);
  const main = plan[0] ? defenderPlayer(game, plan[0].def) : (rivals[0]?.id ?? 0);
  const home: Other[] = mine
    .filter(({ id }) => !plan.some((attack) => nick(game, attack.id) === nick(game, id)))
    .slice(0, 3)
    .map((card) => ({ label: `${nick(game, card.id)} stays home`, why: whyHome(game, me, card, main) }));
  const { damage } = returnFire(
    game,
    me,
    plan.map(({ id }) => id),
  );
  const { life } = game.players[me];
  if (!plan.length)
    return {
      why: `None of your attacks is worth it. ${damage ? `Opponents could hit back for up to ${damage}, and you're at ${life} life.` : ''}`.trim(),
      others: home,
    };

  const reasons = plan
    .slice(0, 2)
    .map((attack) => explainAttacker(game, game.cards[attack.id], defenderPlayer(game, attack.def)));
  const target = game.players[main];
  const total = sum(
    plan.filter(({ def }) => def.kind === 'player' && def.id === main),
    ({ id }) => powerOf(game, game.cards[id]),
  );
  if (target.seat === 'horde')
    reasons.push(`Up to ${total} damage is up to ${total} fewer cards for the horde.`);
  else if (total >= target.life)
    reasons.push(
      `Together that's ${total} damage, and ${target.name} has only ${target.life} life left, so this can win.`,
    );
  else
    reasons.push(
      `If nothing is blocked, that's ${total} damage: ${target.name} goes from ${target.life} to ${target.life - total}.`,
    );
  if (damage)
    reasons.push(
      life - damage > 10
        ? `Even if everything came back at you next turn, that's ${damage} damage and you're at ${life}, so you can afford to attack.`
        : `Careful: ${rivals.length > 1 ? 'between them, your opponents' : 'they'} could hit back for up to ${damage}, and you're at ${life}.`,
    );
  if (rivals.length > 1 && target.seat !== 'horde') {
    const weakest = [...rivals].sort((a, b) => a.life - b.life)[0];
    const sent = plan.map(({ id }) => game.cards[id]);
    const wall = (player: number) =>
      untapped(game, player).filter((card) => sent.some((attacker) => canBlock(game, card, attacker))).length;
    if (weakest.id === main) reasons.push(`${target.name} is also the closest to being knocked out.`);
    else if (wall(main) < wall(weakest.id))
      reasons.push(
        `${weakest.name} has less life, but ${wall(weakest.id)} creatures that could block, against ${wall(main)} for ${target.name}.`,
      );
    else if (boardThreat(game, main) > boardThreat(game, weakest.id))
      reasons.push(`${target.name} has a stronger board than ${weakest.name}, so slow them down first.`);
  }
  return { why: [...new Set(reasons)].join(' '), others: home };
}

export function explainBlocks(game: Game, me: number, plan: BlockPlan[]): Explained {
  const incoming = attackers(game).filter((card) => defenderPlayer(game, card.attacking!) === me);
  const { life } = game.players[me];
  const total = sum(incoming, (card) => powerOf(game, card));
  const stopped = plan.map(({ attacker }) => attacker);
  const taken = sum(
    incoming.filter(({ id }) => !stopped.includes(id)),
    (card) => powerOf(game, card),
  );
  const reasons = plan.map(({ blocker, attacker }) => {
    const [us, them] = [game.cards[blocker], game.cards[attacker]];
    const { attackerDies, blockerDies } = clash(game, them, us);
    const pair = `${intro(game, us)} against ${intro(game, them)}`;
    if (attackerDies && !blockerDies) return `${pair}: yours kills it and lives.`;
    if (attackerDies) return `${pair}: both die, and theirs is worth more.`;
    if (blockerDies) return `${pair}: yours dies, but you'd be in real danger without this block.`;
    return `${pair}: neither dies, and the damage is stopped.`;
  });
  reasons.push(
    plan.length
      ? `You take ${taken} instead of ${total}, which leaves you at ${life - taken} life.`
      : `You take ${total} and go from ${life} to ${life - total} life, which you can afford.`,
  );
  const others = incoming
    .filter(({ id }) => !stopped.includes(id))
    .slice(0, 3)
    .flatMap((attacker): Other[] => {
      const able = untapped(game, me).filter(
        (card) => canBlock(game, card, attacker) && !plan.some(({ blocker }) => blocker === card.id),
      );
      const label = `Let ${nick(game, attacker.id)} through`;
      if (!able.length) return [{ label, why: 'none of your untapped creatures can block it' }];
      const best = able.sort((a, b) => powerOf(game, b) - powerOf(game, a))[0];
      const { attackerDies, blockerDies } = clash(game, attacker, best);
      if (blockerDies && !attackerDies)
        return [{ label, why: `your ${intro(game, best)} would die and not kill it` }];
      if (blockerDies)
        return [{ label, why: `your ${intro(game, best)} would trade with it, and yours is worth more` }];
      return [{ label, why: 'the damage is small enough to take' }];
    });
  return { why: reasons.join(' '), others };
}
