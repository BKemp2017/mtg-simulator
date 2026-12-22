// A tiny card picture for the middle bar and questions.
import { CardImage } from '../Card.tsx';
import { useTable } from './TableContext.ts';

/** A thumbnail that shows the whole card while you point at it. */
export function MiniCard({ id, face }: { id: number; face?: number }) {
  const { game, showCard, hideCard } = useTable();
  return (
    <span className="mini" onMouseEnter={(event) => showCard(id, event)} onMouseLeave={hideCard}>
      <CardImage def={game.cards[id].def} face={face} />
    </span>
  );
}
