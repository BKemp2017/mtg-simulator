// What every piece of the table can see and do, so it doesn't have to be passed down by hand.
import type { MouseEvent } from 'react';
import { createContext, useContext } from 'react';
import type { Action } from '../../engine/ai.ts';
import type { HandChange, Waiting } from '../../engine/game.ts';
import type { Game, Prompt, Target } from '../../engine/types.ts';
import type { Coaching } from '../prefs.ts';
import type { Effects } from './effects.ts';
import type { Move } from './useGame.ts';
import type { HintTools } from './useHints.ts';
import type { SelectionTools } from './useSelection.ts';

export type BrowsableZone = 'graveyard' | 'exile' | 'library' | 'battlefield';

/** A menu for a card or for a player, and where on the screen to open it. */
export type MenuRequest = { x: number; y: number } & ({ card: number } | { player: number });

export interface TableTools {
  game: Game;
  phone: boolean;
  coaching: Coaching;
  effects: Effects;

  /** What the game is asking you, or null while it's someone else's move. */
  decision: Waiting;
  /** The player everyone is waiting for. */
  thinking: number;
  /** The question, when `decision` is one. */
  prompt: Prompt | null;
  /** The question is answered by clicking permanents and players instead of in a window. */
  answerOnTable: boolean;
  /** The question goes in the small box. False if it needs a window of its own. */
  answerInBox: boolean;
  selection: SelectionTools;
  /** Who new attackers will go for. Null unless you're choosing attackers. */
  defender: Target | null;
  hints: HintTools;
  /** Cards the hint is pointing at. */
  highlighted: Set<number>;

  /** Can this be clicked on the table to answer the question? */
  isOption: (target: Target) => boolean;
  isPlayable: (id: number) => boolean;
  /** Gets the "you can play this" outline. */
  isOutlined: (id: number) => boolean;

  /** Makes a move, or tells you why it can't be made. */
  act: (move: Move, combat?: Action) => void;
  changeByHand: (change: HandChange) => void;
  toggleTarget: (target: Target) => void;
  playCard: (id: number, face?: number, overload?: boolean) => void;
  activateAbility: (id: number, index: number) => void;
  clickCard: (id: number, event: MouseEvent) => void;
  clickPlayer: (id: number) => void;

  /** Leaves the table. The game is saved, and Continue returns to it. */
  goBack: () => void;
  goHome: () => void;

  say: (message: string) => void;
  openMenu: (menu: MenuRequest) => void;
  /** Shows a big version of the card next to the pointer. */
  showCard: (id: number, event: MouseEvent) => void;
  /** Shows a big version on the left. Works on a phone too. */
  enlarge: (id: number) => void;
  hideCard: () => void;
  browse: (player: number, zone: BrowsableZone) => void;
  makeTokens: (player: number) => void;
}

const TableContext = createContext<TableTools | null>(null);
export const TableProvider = TableContext.Provider;

export function useTable(): TableTools {
  const tools = useContext(TableContext);
  if (!tools) throw new Error('useTable only works inside the table');
  return tools;
}

/** Hovering, clicking and right-clicking, the same way for every card on the table. */
export function useCardEvents() {
  const { clickCard, openMenu, showCard, hideCard } = useTable();
  return (id: number) => ({
    onClick: (event: MouseEvent) => {
      event.stopPropagation();
      clickCard(id, event);
    },
    onContextMenu: (event: MouseEvent) => {
      event.preventDefault();
      openMenu({ card: id, x: event.clientX, y: event.clientY });
    },
    onMouseEnter: (event: MouseEvent) => showCard(id, event),
    onMouseLeave: hideCard,
  });
}

/** Joins class names, leaving out the ones that don't apply. */
export const classes = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ');
