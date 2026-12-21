import { useState } from 'react';
import { Home } from './Home.tsx';
import type { Setup } from './Home.tsx';
import { Table } from './Table.tsx';

export function App() {
  const [game, setGame] = useState<{ s: Setup; n: number } | null>(null);
  return game ? <Table key={game.n} setup={game.s} onExit={() => setGame(null)} onAgain={() => setGame({ s: game.s, n: game.n + 1 })} /> : <Home onStart={(s) => setGame({ s, n: Date.now() })} />;
}
