// The window for adding a deck or editing its list, from a Moxfield link, a file, or by typing.
import type { ChangeEvent, FormEvent } from 'react';
import { useEffect, useRef, useState } from 'react';
import { changesBetween, keepsCommanders } from '../../engine/deckChanges.ts';
import type { SavedDeck } from '../decks.ts';
import { LiveBracket } from './BracketBox.tsx';
import { fetchMoxfieldDeck, isMoxfieldApproved, moxfieldId, moxfieldLink } from './moxfield.ts';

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
  const [link, setLink] = useState(deck.moxfield ? moxfieldLink(deck.moxfield) : '');
  const [approved, setApproved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const filePicker = useRef<HTMLInputElement>(null);
  const id = moxfieldId(link);
  useEffect(() => {
    isMoxfieldApproved()
      .then(setApproved)
      .catch(() => {}); // copy and paste still works
  }, []);

  /** A link pasted where the list goes belongs in the link box. */
  const enterList = (entered: string) => {
    setProblem('');
    if (moxfieldId(entered)) setLink(entered.trim());
    else setText(entered);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!text.trim()) return;
    if (link.trim() && !id) return setProblem("That isn't a Moxfield deck link. Fix it or clear it.");
    save({
      ...deck,
      name: name.trim() || firstCardName(text) || 'My deck',
      text,
      moxfield: id,
      commanders: keepsCommanders(text, deck.commanders) ? deck.commanders : undefined,
    });
  };
  const getList = async () => {
    if (!id) return;
    setBusy(true);
    setProblem('');
    try {
      const found = await fetchMoxfieldDeck(id);
      setText(found.text);
      if (!name) setName(found.name);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Couldn't get the list.");
    }
    setBusy(false);
  };
  const pasteList = async () => {
    try {
      const copied = await navigator.clipboard.readText();
      if (copied.trim()) enterList(copied);
      else setProblem('Nothing is copied yet.');
    } catch {
      setProblem("The browser didn't allow it. Press and hold in the card list, then choose Paste.");
    }
  };
  const openFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    enterList(await file.text());
    if (!name) setName(file.name.replace(/\.\w+$/, ''));
  };
  return (
    <div className="modal">
      <form className="sheet" role="dialog" aria-label="Deck list" onSubmit={submit}>
        <h2>{deck.text ? 'Edit deck' : 'Add a deck'}</h2>
        <label className="field">
          Name
          <input value={name} onChange={(event) => setName(event.target.value)} placeholder="Doom Prevails" />
        </label>
        <div className="field">
          <label htmlFor="moxfield-link">Moxfield link (optional)</label>
          <div className="linkrow">
            <input
              id="moxfield-link"
              inputMode="url"
              value={link}
              onChange={(event) => setLink(event.target.value)}
              placeholder="https://moxfield.com/decks/…"
            />
            {approved && (
              <button type="button" className="btn" disabled={!id || busy} onClick={getList}>
                {busy ? 'Getting it…' : 'Get list'}
              </button>
            )}
            {id && !approved && (
              <a className="btn" href={moxfieldLink(id)} target="_blank" rel="noreferrer">
                Open
              </a>
            )}
          </div>
          {id && !approved && (
            <p className="dim">
              Open the deck, export or copy its list there, then come back and press Paste list.
            </p>
          )}
        </div>
        <label className="field">
          Card list
          <textarea
            value={text}
            onChange={(event) => enterList(event.target.value)}
            spellCheck={false}
            placeholder={'1 Doctor Doom, King of Latveria\n1 Sol Ring\n1 Arcane Signet [CMM]\n10 Swamp'}
          />
        </label>
        {deck.text && <Changes from={deck.text} to={text} />}
        <LiveBracket deck={deck} text={text} />
        {problem && (
          <p className="alert" role="alert">
            {problem}
          </p>
        )}
        {!deck.text && (
          <p className="dim">
            Type it, or paste the text you'd use in TCGplayer Mass Entry or an export from Moxfield. Put your
            commander first.
          </p>
        )}
        <div className="rowbtns">
          <button className="btn main" disabled={!text.trim()}>
            Save deck
          </button>
          <button type="button" className="btn" onClick={pasteList}>
            Paste list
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

/** What saving would add and remove, so you can check it's the right list. */
function Changes({ from, to }: { from: string; to: string }) {
  const { added, removed, total } = changesBetween(from, to);
  if (!added.length && !removed.length) return <p className="dim">{total} cards</p>;
  return (
    <div className="changes" aria-live="polite">
      <p className="dim">{total} cards</p>
      {added.length > 0 && (
        <p>
          <b>Adding</b> {added.join(', ')}
        </p>
      )}
      {removed.length > 0 && (
        <p>
          <b>Removing</b> {removed.join(', ')}
        </p>
      )}
    </div>
  );
}
