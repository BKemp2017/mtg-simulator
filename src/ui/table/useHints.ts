// The hint button: first a nudge, then the answer, then a look-ahead that tests it.
import { useMemo, useState } from 'react';
import { hintFor } from '../../engine/coach/hints.ts';
import type { Game } from '../../engine/types.ts';
import type { Coaching } from '../prefs.ts';
import { ME } from './useGame.ts';
import { useLookAhead } from './useLookAhead.ts';

type HintLevel = 'none' | 'nudge' | 'answer';

interface Options {
  game: Game;
  tick: number;
  coaching: Coaching;
  isMyMove: boolean;
  onError: (message: string) => void;
}

export function useHints({ game, tick, coaching, isMyMove, onError }: Options) {
  const [level, setLevel] = useState<HintLevel>('none');
  const { lookAhead, run, clear } = useLookAhead(onError);
  const hint = useMemo(() => (level === 'none' ? null : hintFor(game, ME)), [level, tick]);

  return {
    level,
    hint,
    lookAhead,
    available: isMyMove && !game.over && coaching !== 'off',
    canShowMore: level === 'none' || (level === 'nudge' && coaching === 'full'),
    showMore: () => {
      if (isMyMove && coaching !== 'off')
        setLevel(level === 'none' || coaching === 'nudge' ? 'nudge' : 'answer');
    },
    test: () => run(game),
    reset: () => {
      setLevel('none');
      clear();
    },
  };
}
export type HintTools = ReturnType<typeof useHints>;
