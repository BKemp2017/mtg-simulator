// Where you pick a deck, look through it, and set up a game.
import { useState } from 'react';
import type { SavedDeck } from '../decks.ts';
import { savedGame } from '../resume.ts';
import type { Setup } from '../start.ts';
import { buildGame, lastFoes, lastLevel, lastMode } from '../start.ts';
import { setPref } from '../prefs.ts';
import { getDef } from '../../engine/cards.ts';
import { useCloseOnBack } from '../useCloseOnBack.ts';
import { DeckEditor } from './DeckEditor.tsx';
import { DeckList } from './DeckList.tsx';
import { DeckView } from './DeckView.tsx';
import { PlayPanel } from './PlayPanel.tsx';
import { PreconPicker } from './PreconPicker.tsx';
import { PrintingPicker } from './PrintingPicker.tsx';
import { editableCopy, newDeckId, useDecks, useLoadedDeck } from './useDecks.ts';

interface HomeProps {
  focus: 'play' | 'decks';
  onStart: (setup: Setup) => void;
  onResume: () => void;
  onTitle: () => void;
}

export function Home({ focus, onStart, onResume, onTitle }: HomeProps) {
  const { decks, selected, select, save, remove } = useDecks();
  const { deck, loading, error, reload } = useLoadedDeck(selected);
  const [mode, setMode] = useState(lastMode);
  const [level, setLevel] = useState(lastLevel);
  const [foes, setFoes] = useState(lastFoes);
  const [decksOnly, setDecksOnly] = useState(focus === 'decks');
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState('');
  const [canResume] = useState(() => savedGame() !== null);

  // ---- What's open ----
  const [editing, setEditing] = useState<SavedDeck | null>(null);
  /** The card whose other printings are showing. */
  const [printingsOf, setPrintingsOf] = useState<string | null>(null);
  /** Who the precon you're picking is for: you, or an opponent by number. */
  const [preconFor, setPreconFor] = useState<'me' | number | null>(null);

  useCloseOnBack(editing !== null || printingsOf !== null || preconFor !== null, () => {
    setEditing(null);
    setPrintingsOf(null);
    setPreconFor(null);
  });

  /** Remembers the commander the list has now, in case the new list puts another card first. */
  const editSelected = () =>
    setEditing({
      ...editableCopy(selected),
      commanders:
        deck?.id === selected.id ? deck.commanders.map((id) => getDef(id).name) : selected.commanders,
    });
  const changeFoe = (index: number, id: string) => {
    const next = foes.map((foe, i) => (i === index ? id : foe));
    setFoes(next);
    setPref('foes', next.join(','));
  };
  const saveAndSelect = (deck: SavedDeck) => {
    save(deck);
    select(deck.id);
  };
  const changeSelected = (changes: Partial<SavedDeck>) =>
    saveAndSelect({ ...editableCopy(selected), ...changes });
  const takePrecon = (precon: SavedDeck) => {
    if (preconFor === 'me') saveAndSelect(precon);
    else {
      save(precon);
      changeFoe(preconFor!, precon.id);
    }
    setPreconFor(null);
  };

  const start = async () => {
    if (!deck) return;
    setStarting(true);
    setStartError('');
    try {
      setPref('deck', selected.id);
      onStart(await buildGame({ deck, mode, level, decks, foes }));
    } catch (problem) {
      const aboutCommander = problem instanceof Error && problem.message.includes('commander');
      setStartError(
        aboutCommander
          ? problem.message
          : "Couldn't load the opponent's cards. Check your internet connection and try again.",
      );
      setStarting(false);
    }
  };

  const busy = loading || starting;
  return (
    <div className={`home ${decksOnly ? 'decksonly' : ''}`}>
      <DeckList
        decks={decks}
        selectedId={selected.id}
        select={select}
        onAdd={() => setEditing({ id: newDeckId(), name: '', text: '' })}
        onBrowsePrecons={() => setPreconFor('me')}
        onTitle={onTitle}
      />
      <DeckView
        saved={selected}
        deck={deck}
        busy={busy}
        error={error || startError}
        onRetry={reload}
        onEdit={editSelected}
        onDelete={() => remove(selected.id)}
        onPlay={decksOnly ? () => setDecksOnly(false) : undefined}
        onChooseCommander={(name) => changeSelected({ commanders: [name] })}
        onChoosePrinting={setPrintingsOf}
      />
      <PlayPanel
        deck={deck}
        decks={decks}
        busy={busy}
        mode={mode}
        setMode={(mode) => {
          setMode(mode);
          setPref('mode', mode);
        }}
        level={level}
        setLevel={(level) => {
          setLevel(level);
          setPref('difficulty', level);
        }}
        foes={foes}
        changeFoe={changeFoe}
        onBrowseFoe={setPreconFor}
        onStart={start}
        onResume={canResume ? onResume : undefined}
      />

      {preconFor !== null && (
        <PreconPicker forMe={preconFor === 'me'} choose={takePrecon} close={() => setPreconFor(null)} />
      )}
      {editing && (
        <DeckEditor
          deck={editing}
          close={() => setEditing(null)}
          save={(deck) => {
            saveAndSelect(deck);
            setEditing(null);
          }}
        />
      )}
      {printingsOf && (
        <PrintingPicker
          name={printingsOf}
          close={() => setPrintingsOf(null)}
          choose={(card) => {
            changeSelected({ art: { ...selected.art, [printingsOf]: card } });
            setPrintingsOf(null);
          }}
        />
      )}
    </div>
  );
}
