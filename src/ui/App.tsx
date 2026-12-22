import { useState } from 'react';
import type { Game } from '../engine/types.ts';
import { Home } from './Home.tsx';
import type { Setup } from './Home.tsx';
import { clearGame, savedGame } from './resume.ts';
import { Table } from './Table.tsx';

export function App() {
  const [game, setGame] = useState<{ s: Setup; n: number; saved?: Game } | null>(null);
  const resume = () => { const v = savedGame(); if (v) setGame({ s: v.setup, n: Date.now(), saved: v.game }); };
  return game ? <Table key={game.n} setup={game.s} saved={game.saved} onExit={() => { clearGame(); setGame(null); }} onAgain={() => setGame({ s: game.s, n: game.n + 1 })} /> : <Home onStart={(s) => setGame({ s, n: Date.now() })} onResume={resume} />;
}
