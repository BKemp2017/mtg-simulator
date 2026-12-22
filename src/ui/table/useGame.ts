// Holds the game being played: making moves, undoing them, saving, and letting the computer take its turns.
import { useEffect, useRef, useState } from 'react';
import { allRaw } from '../../engine/cards.ts';
import type { Verdict } from '../../engine/game.ts';
import { newGame, waiting } from '../../engine/game.ts';
import { needsThought, smartAct } from '../../engine/sim.ts';
import type { Game } from '../../engine/types.ts';
import { cloneGame } from '../../engine/state.ts';
import { clearGame, saveGame } from '../resume.ts';
import type { Setup } from '../start.ts';
import type { Effects, Snapshot } from './effects.ts';
import { NO_EFFECTS, nextEffects, snapshot } from './effects.ts';

/** You always sit in the first seat. */
export const ME = 0;
const MOST_UNDOS = 60;

/** Milliseconds between the computer's moves. */
export const SPEEDS = { slow: 1500, normal: 750, fast: 180 } as const;
export type Speed = keyof typeof SPEEDS;

/** A move either works, or comes back with the reason it doesn't. */
export type Move = (game: Game) => Verdict | void;

/** What a hard opponent decided. Null lets the simpler opponents pick for themselves. */
type ComputerAction = Parameters<typeof smartAct>[1];

interface GameState {
  /** The engine changes this in place, so `tick` goes up to tell React something happened. */
  game: Game;
  tick: number;
  history: Game[];
  effects: Effects;
}

interface Options {
  setup: Setup;
  saved?: Game;
  speed: Speed;
  /** Called after every change, including undo and the computer's moves. */
  onChange: () => void;
}

export function useGame({ setup, saved, speed, onChange }: Options) {
  const [state, setState] = useState<GameState>(() => ({
    game: saved ?? newGame(setup),
    tick: 0,
    history: [],
    effects: NO_EFFECTS,
  }));
  const { game, tick, history, effects } = state;

  /** Redraws the table after the game changed. `undoTo` is a copy from before the change. */
  const commit = (before: Snapshot, undoTo?: Game) => {
    const after = snapshot(game);
    setState((state) => ({
      game,
      tick: state.tick + 1,
      history: undoTo ? [...state.history, undoTo].slice(-MOST_UNDOS) : state.history,
      effects: nextEffects(state.effects, before, after, state.tick + 1),
    }));
    onChange();
  };

  const makeMove = (move: Move): Verdict => {
    const copy = cloneGame(game);
    const verdict = move(game) ?? { ok: true };
    if (verdict.ok) commit(snapshot(copy), copy);
    return verdict;
  };

  const undo = () => {
    const last = history.at(-1);
    if (!last) return;
    setState({ game: last, tick: tick + 1, history: history.slice(0, -1), effects: NO_EFFECTS });
    onChange();
  };

  const makeComputerMove = (action: ComputerAction) => {
    const before = snapshot(game);
    smartAct(game, action);
    commit(before);
  };
  useComputerPlayers(game, tick, speed, makeComputerMove);

  // `tick` stands in for the game, which is the same object from one move to the next.
  useEffect(() => {
    const yourMove = waiting(game)?.player === ME;
    if (game.over) clearGame();
    else if (yourMove || game.turn === 0) saveGame(setup, game);
  }, [tick]);

  return { game, tick, effects, makeMove, undo, canUndo: history.length > 0 };
}

/** Everyone except you is played by the computer, one decision at a time. */
function useComputerPlayers(
  game: Game,
  tick: number,
  speed: Speed,
  makeMove: (action: ComputerAction) => void,
) {
  const worker = useRef<Worker | null>(null);
  /** The worker remembers cards, so it only needs the new ones. */
  const cardsSent = useRef(0);
  useEffect(
    () => () => {
      worker.current?.terminate();
      worker.current = null;
      cardsSent.current = 0;
    },
    [],
  );

  useEffect(() => {
    const decision = waiting(game);
    if (!decision || game.players[decision.player].seat === 'human') return;
    let cancelled = false;
    const act = (action: ComputerAction = null) => {
      if (!cancelled) makeMove(action);
    };
    // Hard opponents think in the background, so the table never freezes.
    const thinkFirst = () => {
      worker.current ??= new Worker(new URL('../sim.worker.ts', import.meta.url), { type: 'module' });
      worker.current.onmessage = ({ data }) => {
        if (data.think === tick) act(data.action);
      };
      worker.current.onerror = () => act();
      const cards = allRaw();
      const newCards = cards.slice(cardsSent.current);
      worker.current.postMessage({ think: tick, raws: newCards, game: { ...game, log: [] } });
      cardsSent.current = cards.length;
    };
    const delay = game.phase === 'setup' ? 0 : SPEEDS[speed];
    const timer = setTimeout(() => (needsThought(game) ? thinkFirst() : act()), delay);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [tick, speed]);
}
