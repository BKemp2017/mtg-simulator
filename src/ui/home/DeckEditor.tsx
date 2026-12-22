// The window for pasting or editing a deck list.
import type { ChangeEvent, FormEvent } from 'react';
import { useRef, useState } from 'react';
import type { SavedDeck } from '../decks.ts';

interface DeckEditorProps {
  deck: SavedDeck;
  save: (deck: SavedDeck) => void;
  close: () => void;
}

/** Decks without a name are called after their first card, which is usually the commander. */
function firstCardName(list: string): string | undefined {
  const lines = list.trim().split('\n');
  const first = lines.find((line) => /[a-z]/i.test(line) && !/^commander$/i.test(line.trim()));
  return first?.replace(/^\d+x?\s*/, '').replace(/\s*[([].*$/, '');
}

export function DeckEditor({ deck, save, close }: DeckEditorProps) {
  const [name, setName] = useState(deck.name);
  const [text, setText] = useState(deck.text);
  const filePicker = useRef<HTMLInputElement>(null);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!text.trim()) return;
    save({
      ...deck,
      name: name.trim() || firstCardName(text) || 'My deck',
      text,
      // A new list may have a new commander.
      commanders: text === deck.text ? deck.commanders : undefined,
    });
  };
  const openFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setText(await file.text());
    if (!name) setName(file.name.replace(/\.\w+$/, ''));
  };
  return (
    <div className="modal">
      <form className="sheet" role="dialog" aria-label="Deck list" onSubmit={submit}>
        <h2>{deck.text ? 'Edit list' : 'Add a deck'}</h2>
        <label className="field">
          Name
          <input value={name} onChange={(event) => setName(event.target.value)} placeholder="Doom Prevails" />
        </label>
        <label className="field">
          Card list
          <textarea
            autoFocus
            value={text}
            onChange={(event) => setText(event.target.value)}
            spellCheck={false}
            placeholder={'1 Doctor Doom, King of Latveria\n1 Sol Ring\n1 Arcane Signet [CMM]\n10 Swamp'}
          />
        </label>
        <p className="dim">
          Paste the same text you'd use in TCGplayer Mass Entry, or an export from Moxfield. Put your
          commander first.
        </p>
        <div className="rowbtns">
          <button className="btn main" disabled={!text.trim()}>
            Save deck
          </button>
          <button type="button" className="btn" onClick={() => filePicker.current?.click()}>
            Open a file
          </button>
          <button type="button" className="btn quiet" onClick={close}>
            Cancel
          </button>
        </div>
        <input ref={filePicker} type="file" accept=".txt,.csv,.dek,text/plain" hidden onChange={openFile} />
      </form>
    </div>
  );
}
