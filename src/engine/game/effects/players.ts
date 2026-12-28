// Effects on players: life, counters, mana, and extra lands, combats and turns.
import { abilityColors } from '../../mana.ts';
import { opponents } from '../../state.ts';
import { gainLife } from '../damage.ts';
import { say } from '../log.ts';
import { loseGame } from '../stateChecks.ts';
import { mill } from '../zones.ts';
import type { EffectOf, EffectRun } from './run.ts';
import { resolveAmount } from './run.ts';

export function gain(run: EffectRun, effect: EffectOf<'gain'>) {
  gainLife(run.game, run.player.id, resolveAmount(run, effect.amount));
}

export function loseLife(run: EffectRun, effect: EffectOf<'lose'>) {
  const { game, player } = run;
  const amount = resolveAmount(run, effect.amount);
  player.life -= amount;
  // The horde has no life total. Its library is its life.
  if (player.seat === 'horde') mill(game, player, amount);
  say(game, player.id, `loses ${amount} life.`);
}

/** Poison, energy, experience and other counters a player holds. */
export function addPlayerCounters(run: EffectRun, effect: EffectOf<'playerCounter'>) {
  const { game, item, player } = run;
  const count = resolveAmount(run, effect.amount);
  if (player.seat === 'horde' || !count) return;
  const total = (player.counters[effect.kind] ?? 0) + count;
  player.counters[effect.kind] = total;
  say(
    game,
    player.id,
    `gets ${count} ${effect.kind} counter${count > 1 ? 's' : ''} (${total} now).`,
    item.card,
  );
}

export function addMana(run: EffectRun, effect: EffectOf<'mana'>) {
  const { game, item } = run;
  for (const unit of effect.units) {
    const color = abilityColors(game, item.controller, unit)[0] ?? 'C';
    game.players[item.controller].manaPool[color as 'C']++;
  }
}

export function extraLand(run: EffectRun) {
  run.game.players[run.item.controller].extraLands++;
}

export function extraCombat(run: EffectRun) {
  run.game.extraCombats++;
  say(run.game, run.item.controller, 'gets an additional combat phase.');
}

export function extraTurn({ game, player }: EffectRun, { count }: EffectOf<'extraTurn'>) {
  if (player.seat === 'dummy' || player.seat === 'horde') return;
  game.extraTurnsFor = [...(game.extraTurnsFor ?? []), ...Array<number>(count).fill(player.id)];
  say(game, player.id, `will take ${count === 1 ? 'an extra turn' : `${count} extra turns`} after this one.`);
}

export function winGame(run: EffectRun) {
  const { game, item, name } = run;
  for (const rival of opponents(game, item.controller))
    loseGame(game, rival, `${game.players[item.controller].name} won with ${name}`);
}
