// What you've picked but not confirmed yet: targets, attackers, blockers.
import { useState } from 'react';
import { opponents } from '../../engine/state.ts';
import type { Game, Target } from '../../engine/types.ts';
import { ME } from './useGame.ts';

/** Which player or planeswalker each attacker goes for, by card id. */
export type Attacks = Record<number, Target>;
/** Which attacker each of your blockers stops, by card id. */
export type Blocks = Record<number, number>;

interface Selection {
  picked: Target[];
  attacks: Attacks;
  blocks: Blocks;
  /** The blocker that's waiting to be given an attacker. */
  holding: number | null;
}
const NOTHING: Selection = { picked: [], attacks: {}, blocks: {}, holding: null };

const without = <T>(record: Record<number, T>, id: number) => {
  const { [id]: _removed, ...rest } = record;
  return rest;
};

export function useSelection(game: Game) {
  const [selection, setSelection] = useState(NOTHING);
  const [chosenDefender, setChosenDefender] = useState<Target | null>(null);
  const update = (changes: Partial<Selection>) => setSelection((now) => ({ ...now, ...changes }));

  const rivals = opponents(game, ME);
  const canStillBeAttacked = ({ kind, id }: Target) =>
    kind === 'player' ? rivals.some((rival) => rival.id === id) : game.cards[id]?.zone === 'battlefield';
  /** Who new attackers will go for. */
  const defender: Target =
    chosenDefender && canStillBeAttacked(chosenDefender)
      ? chosenDefender
      : { kind: 'player', id: rivals[0]?.id ?? 1 };

  const { attacks, blocks, holding } = selection;
  return {
    ...selection,
    defender,
    clear: () => setSelection(NOTHING),
    pick: (picked: Target[]) => update({ picked }),
    /** Also redirects creatures that are already attacking. */
    attackThis: (target: Target) => {
      setChosenDefender(target);
      update({ attacks: Object.fromEntries(Object.keys(attacks).map((id) => [id, target])) });
    },
    toggleAttacker: (id: number) =>
      update({ attacks: attacks[id] ? without(attacks, id) : { ...attacks, [id]: defender } }),
    attackWith: (ids: number[]) => update({ attacks: Object.fromEntries(ids.map((id) => [id, defender])) }),
    hold: (id: number | null) => update({ holding: holding === id ? null : id }),
    blockWithHeld: (attacker: number) =>
      update({ blocks: { ...blocks, [holding!]: attacker }, holding: null }),
    removeBlocker: (id: number) => update({ blocks: without(blocks, id) }),
  };
}
export type SelectionTools = ReturnType<typeof useSelection>;
