// "Test it": plays out many quick games in the background and reports how each option does.
import { useCallback, useEffect, useRef, useState } from 'react';
import { allRaw } from '../../engine/cards.ts';
import type { SimResult } from '../../engine/sim.ts';
import { cloneGame } from '../../engine/state.ts';
import type { Game } from '../../engine/types.ts';
import { ME } from './useGame.ts';

export interface LookAhead {
  /** Null until the first games are in. */
  result: SimResult | null;
  done: boolean;
}

export function useLookAhead(onError: (message: string) => void) {
  const [lookAhead, setLookAhead] = useState<LookAhead | null>(null);
  const worker = useRef<Worker | null>(null);
  const stop = useCallback(() => {
    worker.current?.terminate();
    worker.current = null;
  }, []);
  useEffect(() => stop, [stop]);

  const clear = () => {
    stop();
    setLookAhead(null);
  };
  const run = (game: Game) => {
    stop();
    setLookAhead({ result: null, done: false });
    worker.current = new Worker(new URL('../sim.worker.ts', import.meta.url), { type: 'module' });
    worker.current.onmessage = ({ data }) => {
      setLookAhead(data);
      if (data.done) stop();
    };
    worker.current.onerror = () => {
      clear();
      onError("The look-ahead didn't run. Try again.");
    };
    const copy = { ...cloneGame(game), log: [] };
    // Rounds take longer with four players, so look fewer turns ahead.
    const turns = game.mode === 'pod' ? 2 : 3;
    worker.current.postMessage({ raws: allRaw(), game: copy, me: ME, turns, games: 60 });
  };
  return { lookAhead, run, clear };
}
