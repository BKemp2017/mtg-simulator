// The left side of the setup screen: every deck you can pick.
import type { SavedDeck } from '../decks.ts';

interface DeckListProps {
  decks: SavedDeck[];
  selectedId: string;
  select: (id: string) => void;
  onAdd: () => void;
  onBrowsePrecons: () => void;
  onTitle: () => void;
}

export function DeckList({ decks, selectedId, select, onAdd, onBrowsePrecons, onTitle }: DeckListProps) {
  const starters = decks.filter((deck) => deck.builtin);
  const precons = decks.filter((deck) => deck.precon);
  const mine = decks.filter((deck) => !deck.builtin && !deck.precon);
  const rows = (group: SavedDeck[]) =>
    group.map(({ id, name }) => (
      <button
        key={id}
        className={`deckrow ${id === selectedId ? 'on' : ''}`}
        aria-pressed={id === selectedId}
        onClick={() => select(id)}
      >
        {name}
      </button>
    ));
  return (
    <aside className="decks">
      <button className="btn quiet backbtn" onClick={onTitle}>
        ‹ Main menu
      </button>
      <button className="btn main" onClick={onAdd}>
        Add a deck
      </button>
      <button className="btn" onClick={onBrowsePrecons}>
        Browse precons
      </button>
      <h2>Your decks</h2>
      {mine.length ? rows(mine) : <p className="dim">Paste a list to add your first one.</p>}
      {precons.length > 0 && (
        <>
          <h2>Precons</h2>
          {rows(precons)}
        </>
      )}
      <h2>Starter decks</h2>
      {rows(starters)}
    </aside>
  );
}
