// Switches between the title screen, the setup screen and the game.
import { goFullscreen } from './fullscreen.ts';
import { Home } from './home/Home.tsx';
import { isPhone } from './phone.ts';
import type { SavedGame } from './resume.ts';
import { clearGame, savedGame } from './resume.ts';
import type { Setup } from './start.ts';
import { Table } from './table/Table.tsx';
import { Title } from './Title.tsx';
import { useScreens } from './useScreens.ts';

type Screen =
  | { at: 'title' }
  | { at: 'home'; focus: 'play' | 'decks' }
  /** A new `key` deals a new game, even with the same setup. */
  | { at: 'game'; key: number; setup: Setup; saved?: SavedGame };

export function App() {
  const { screen, previous, open, replace, back, home } = useScreens<Screen>({ at: 'title' });
  const start = (setup: Setup) => {
    if (isPhone()) goFullscreen();
    open({ at: 'game', key: Date.now(), setup });
  };
  const resume = () => {
    if (isPhone()) goFullscreen();
    const saved = savedGame();
    if (saved) open({ at: 'game', key: Date.now(), setup: saved.setup, saved });
  };
  switch (screen.at) {
    case 'title':
      return <Title onStart={start} onResume={resume} onHome={(focus) => open({ at: 'home', focus })} />;
    case 'home':
      return <Home focus={screen.focus} onStart={start} onResume={resume} onTitle={home} />;
    case 'game':
      return (
        <Table
          key={screen.key}
          setup={screen.setup}
          saved={screen.saved}
          onBack={back}
          onTitle={home}
          onExit={() => {
            clearGame();
            if (previous?.at === 'home') back();
            else replace({ at: 'home', focus: 'play' });
          }}
          onAgain={() => replace({ at: 'game', key: Date.now(), setup: screen.setup })}
        />
      );
  }
}
