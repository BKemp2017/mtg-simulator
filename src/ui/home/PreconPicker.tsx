// The window for searching official Commander precons.
import { useEffect, useState } from 'react';
import type { Precon } from '../cardServer.ts';
import { fetchPrecons } from '../cardServer.ts';
import type { SavedDeck } from '../decks.ts';
import { fetchPrecon } from '../decks.ts';
import { Dialog } from '../Dialog.tsx';
import { GOOD_PRECONS } from './goodPrecons.ts';

interface PreconPickerProps {
  /** False when it's for an opponent. */
  forMe: boolean;
  choose: (deck: SavedDeck) => void;
  close: () => void;
}

/** The recommended precons that are in the list, with a line about each. */
const findGoodPrecons = (precons: Precon[]) =>
  GOOD_PRECONS.flatMap(({ name, code, about }) => {
    const precon = precons.find(
      (one) => one.name.toLowerCase() === name.toLowerCase() && one.code.toUpperCase() === code,
    );
    return precon ? [{ precon, about }] : [];
  });

/** Every word has to appear somewhere in the name, set code or date. */
function searchPrecons(precons: Precon[], search: string) {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  return precons.filter(({ name, code, date }) => {
    const text = `${name} ${code} ${date}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

export function PreconPicker({ forMe, choose, close }: PreconPickerProps) {
  const [precons, setPrecons] = useState<Precon[] | null>(null);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  /** The precon being downloaded. */
  const [gettingFile, setGettingFile] = useState('');

  const getList = () => {
    setError('');
    fetchPrecons()
      .then(setPrecons)
      .catch(() => setError("Couldn't get the precon lists. Check your internet connection and try again."));
  };
  useEffect(getList, []);

  const take = async ({ file, name }: Precon) => {
    setGettingFile(file);
    setError('');
    try {
      choose(await fetchPrecon(file));
    } catch {
      setGettingFile('');
      setError(`Couldn't get ${name}. Try again.`);
    }
  };
  const good = findGoodPrecons(precons ?? []);
  const surpriseMe = () => {
    const choices = good.length ? good.map(({ precon }) => precon) : precons!;
    void take(choices[Math.floor(Math.random() * choices.length)]);
  };
  const found = searchPrecons(precons ?? [], search);

  const preconButton = (precon: Precon, about = `${precon.date.slice(0, 4)}, ${precon.code}`) => (
    <button key={precon.file} className="precon" disabled={!!gettingFile} onClick={() => void take(precon)}>
      <b>{precon.name}</b>
      <span>{gettingFile === precon.file ? 'Getting the deck…' : about}</span>
    </button>
  );
  return (
    <Dialog label="Precons" close={close} wide>
      <header>
        <div>
          <h2>{forMe ? 'Play a precon' : 'Choose an opponent'}</h2>
          <p className="dim">Every official Commander precon, newest first.</p>
        </div>
        <button className="btn quiet" onClick={close}>
          Close
        </button>
      </header>
      {error && (
        <p className="alert" role="alert">
          {error}{' '}
          <button className="btn" onClick={getList}>
            Try again
          </button>
        </p>
      )}
      {!precons && !error && <p className="dim">Getting the list…</p>}
      {precons && (
        <>
          <div className="rowbtns find">
            <input
              type="search"
              aria-label="Search precons"
              placeholder="Search by name, set code or year"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            <button className="btn" disabled={!!gettingFile || !precons.length} onClick={surpriseMe}>
              Surprise me
            </button>
          </div>
          <div className="precons">
            {!search && good.length > 0 && (
              <>
                <h3>Computer plays these well</h3>
                <div className="pgrid">{good.map(({ precon, about }) => preconButton(precon, about))}</div>
                <h3>All {precons.length} precons</h3>
              </>
            )}
            <div className="pgrid">{found.map((precon) => preconButton(precon))}</div>
            {!found.length && <p className="dim">No precon matches that.</p>}
          </div>
        </>
      )}
    </Dialog>
  );
}
