// Switches between the title screen, the setup screen and the game.
import { useState } from 'react';
import type { Game } from '../engine/types.ts';
import { Home } from './home/Home.tsx';
import { clearGame, savedGame } from './resume.ts';
import type { Setup } from './start.ts';
import { Table } from './table/Table.tsx';
import { Title } from './Title.tsx';

type Screen =
  | { at: 'title' }
  | { at: 'home'; focus: 'play' | 'decks' }
  /** A new `key` deals a new game, even with the same setup. */
  | { at: 'game'; key: number; setup: Setup; saved?: Game };

export function App() {
  const [screen, goTo] = useState<Screen>({ at: 'title' });
  const start = (setup: Setup) => goTo({ at: 'game', key: Date.now(), setup });
  const resume = () => {
    const saved = savedGame();
    if (saved) goTo({ at: 'game', key: Date.now(), setup: saved.setup, saved: saved.game });
  };
  switch (screen.at) {
    case 'title':
      return <Title onStart={start} onResume={resume} onHome={(focus) => goTo({ at: 'home', focus })} />;
    case 'home':
      return (
        <Home focus={screen.focus} onStart={start} onResume={resume} onTitle={() => goTo({ at: 'title' })} />
      );
    case 'game':
      return (
        <Table
          key={screen.key}
          setup={screen.setup}
          saved={screen.saved}
          onTitle={() => goTo({ at: 'title' })}
          onExit={() => {
            clearGame();
            goTo({ at: 'home', focus: 'play' });
          }}
          onAgain={() => start(screen.setup)}
        />
      );
  }
}
