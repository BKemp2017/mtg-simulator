// What clicking a card or a player does. It depends on what the game is asking you.
import type { MouseEvent } from 'react';
import { getDef } from '../../engine/cards.ts';
import type { Waiting } from '../../engine/game.ts';
import { abilitiesOf, activate, canCast, cast, manaCostOf, playLand } from '../../engine/game.ts';
import type { ManaUse } from '../../engine/mana.ts';
import { planMana } from '../../engine/mana.ts';
import { canAttack, canBlock, faceOf, isType, nameOf } from '../../engine/state.ts';
import type { Card, Game, Target } from '../../engine/types.ts';
import type { MenuRequest } from './TableContext.ts';
import type { Move } from './useGame.ts';
import { ME } from './useGame.ts';
import type { SelectionTools } from './useSelection.ts';

/** A spell or ability with X in its cost, waiting for you to say how big X is. */
export interface XChoice {
  card: number;
  most: number;
  inLife?: boolean;
  finish: (x: number) => Move;
}

interface Options {
  game: Game;
  phone: boolean;
  decision: Waiting;
  selection: SelectionTools;
  isOption: (target: Target) => boolean;
  toggleTarget: (target: Target) => void;
  act: (move: Move) => void;
  say: (message: string) => void;
  openMenu: (menu: MenuRequest) => void;
  chooseX: (choice: XChoice) => void;
}

export function useCardActions(options: Options) {
  const { game, phone, decision, selection, isOption, toggleTarget, act, say, openMenu, chooseX } = options;
  const name = (id: number) => nameOf(game, id);

  /** The largest X you have the mana for. */
  const largestX = (cost: string[], use: ManaUse) => {
    let x = 0;
    while (x < 50 && planMana(game, ME, cost, x + 1, undefined, use)) x++;
    return x;
  };

  const playCard = (id: number, face = 0, overload = false) => {
    const card = game.cards[id];
    const { types, script } = getDef(card.def).faces[face];
    const cost = manaCostOf(game, ME, card, face);
    if (types.includes('Land')) return act((game) => playLand(game, ME, id, face));
    const verdict = canCast(game, ME, id, face, 0, overload);
    if (!verdict.ok) return say(verdict.why);
    if (script.additionalCost?.life === 'X')
      return chooseX({
        card: id,
        most: game.players[ME].life - 1,
        inLife: true,
        finish: (x) => (game) => cast(game, ME, id, { face, x }),
      });
    if (!cost.includes('X')) return act((game) => cast(game, ME, id, { face, overload }));
    chooseX({
      card: id,
      most: largestX(cost, { cast: card }),
      finish: (x) => (game) => cast(game, ME, id, { face, x }),
    });
  };

  const activateAbility = (id: number, index: number) => {
    const { mana } = faceOf(game.cards[id]).script.activated[index].cost;
    if (!mana.includes('X')) return act((game) => activate(game, ME, id, index));
    chooseX({
      card: id,
      most: largestX(mana, { use: game.cards[id] }),
      finish: (x) => (game) => activate(game, ME, id, index, x),
    });
  };

  // Each of these returns true if the click meant something for the current decision.

  const clickWhileAttacking = (card: Card): boolean => {
    const { id, controller, zone } = card;
    if (controller !== ME) {
      const canBeAttacked =
        zone === 'battlefield' && isType(card, 'Planeswalker') && !game.players[controller].lost;
      if (canBeAttacked) selection.attackThis({ kind: 'card', id });
      return canBeAttacked;
    }
    if (selection.attacks[id] || canAttack(game, card)) selection.toggleAttacker(id);
    else if (isType(card, 'Creature')) say(whyNotAttack(card));
    else return false;
    return true;
  };
  const whyNotAttack = ({ id, tapped, summoningSick }: Card) => {
    if (tapped) return `${name(id)} is tapped.`;
    if (summoningSick)
      return `${name(id)} just arrived. Creatures can't attack until your next turn unless they have haste.`;
    return `${name(id)} can't attack.`;
  };

  const clickWhileBlocking = (card: Card): boolean => {
    const { id, controller, attacking, tapped } = card;
    const { blocks, holding, hold, removeBlocker, blockWithHeld } = selection;
    if (controller === ME && isType(card, 'Creature')) {
      if (blocks[id] !== undefined) removeBlocker(id);
      else if (tapped) say(`${name(id)} is tapped, so it can't block.`);
      else hold(id);
      return true;
    }
    if (!attacking || holding === null) return false;
    if (canBlock(game, game.cards[holding], card)) blockWithHeld(id);
    else say(`${name(holding)} can't block ${name(id)}.`);
    return true;
  };

  /** Cards with only one way to be used are played right away. The rest open a menu. */
  const playsOnClick = (card: Card) =>
    card.owner === ME &&
    getDef(card.def).layout !== 'modal_dfc' &&
    !canCast(game, ME, card.id, 0, 0, true).ok &&
    (card.zone === 'command' || (card.zone === 'hand' && !abilitiesOf(game, card).length));

  const clickCard = (id: number, event: MouseEvent) => {
    const card = game.cards[id];
    const target: Target = { kind: 'card', id };
    if (isOption(target)) return toggleTarget(target);
    if (decision?.kind === 'attack' && clickWhileAttacking(card)) return;
    if (decision?.kind === 'block' && clickWhileBlocking(card)) return;
    if (!phone && playsOnClick(card)) return playCard(id);
    openMenu({ card: id, x: event.clientX, y: event.clientY });
  };

  const clickPlayer = (id: number) => {
    const target: Target = { kind: 'player', id };
    if (isOption(target)) toggleTarget(target);
    else if (decision?.kind === 'attack' && id !== ME && !game.players[id].lost) selection.attackThis(target);
  };

  return { playCard, activateAbility, clickCard, clickPlayer };
}
