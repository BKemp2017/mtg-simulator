import { useState } from 'react';
import type { Game } from '../engine/types.ts';
import { Home } from './Home.tsx';
import type { Setup } from './Home.tsx';
import { clearGame, savedGame } from './resume.ts';
import { Table } from './Table.tsx';
import { Title } from './Title.tsx';

type Screen =
  | { at: 'title' }
  | { at: 'home'; focus: 'play' | 'decks' }
  | { at: 'game'; s: Setup; n: number; saved?: Game };
export function App() {
  const [on, go] = useState<Screen>({ at: 'title' });
  const start = (setup: Setup) => go({ at: 'game', s: setup, n: Date.now() });
  const resume = () => {
    const v = savedGame();
    if (v) go({ at: 'game', s: v.setup, n: Date.now(), saved: v.game });
  };
  if (on.at === 'title')
    return <Title onStart={start} onResume={resume} onHome={(focus) => go({ at: 'home', focus })} />;
  if (on.at === 'home')
    return <Home focus={on.focus} onStart={start} onResume={resume} onTitle={() => go({ at: 'title' })} />;
  return (
    <Table
      key={on.n}
      setup={on.s}
      saved={on.saved}
      onTitle={() => go({ at: 'title' })}
      onExit={() => {
        clearGame();
        go({ at: 'home', focus: 'play' });
      }}
      onAgain={() => start(on.s)}
    />
  );
}
