import { useEffect, useMemo, useRef, useState } from 'react';
import type { Mode, RawCard, Skill } from '../engine/types.ts';
import { define, getDef } from '../engine/cards.ts';
import type { Deck } from '../engine/deck.ts';
import { automation, bracketOf, canCommand, checkDeck } from '../engine/deck.ts';
import type { Difficulty } from '../engine/horde.ts';
import { CardImage } from './Card.tsx';
import type { SavedDeck } from './data.ts';
import {
  dropDeck,
  fetchPrecon,
  fetchPrecons,
  fetchPrintings,
  GOOD,
  loadDeck,
  pushDeck,
  savedDecks,
  storeDecks,
  syncDecks,
} from './data.ts';
import type { Precon } from './data.ts';
import { savedGame } from './resume.ts';
import { COACHING, getCoaching, setPref } from './prefs.ts';
import type { Coaching } from './prefs.ts';
import { BUILTIN, buildGame, foeDeck, lastDeck, lastFoes, lastLevel, lastMode, setHero } from './start.ts';

import type { SeatSpec } from '../engine/game.ts';
export interface Setup {
  mode: Mode;
  seats: SeatSpec[];
  hordeSetup?: number;
  skill?: Skill;
}
const MODES: { id: Mode; name: string; text: string }[] = [
  {
    id: 'goldfish',
    name: 'Goldfish',
    text: 'No opponent fights back. Learn your opening hands, mana and combos.',
  },
  {
    id: 'horde',
    name: 'Horde',
    text: 'A zombie army grows and attacks every turn. Survive until its deck runs out.',
  },
  { id: 'duel', name: 'One opponent', text: 'A computer deck that casts, attacks and blocks.' },
  { id: 'pod', name: 'Four-player table', text: 'Three computer decks. Real Commander: pick your fights.' },
];
const LEVELS = {
  horde: {
    easy: 'Easy: 40 cards, 5 turns to set up',
    normal: 'Medium: 60 cards, 4 turns to set up',
    hard: 'Hard: 80 cards, 3 turns to set up',
  },
  ai: {
    easy: 'Easy: makes beginner mistakes',
    normal: 'Medium: plays a solid game',
    hard: 'Hard: thinks ahead each move',
  },
};
const SECTIONS = ['Creature', 'Planeswalker', 'Instant', 'Sorcery', 'Artifact', 'Enchantment', 'Land'];

export function Home({
  focus,
  onStart,
  onResume,
  onTitle,
}: {
  focus: 'play' | 'decks';
  onStart: (s: Setup) => void;
  onResume: () => void;
  onTitle: () => void;
}) {
  const [canResume] = useState(() => !!savedGame());
  const [browse, setBrowse] = useState<number | 'mine' | null>(null);
  const [decks, setDecks] = useState<SavedDeck[]>(() => [...savedDecks(), ...BUILTIN]);
  const [sel, setSel0] = useState(() => lastDeck(decks).id);
  const setSel = (id: string) => {
    setSel0(id);
    setPref('deck', id);
  };
  const [only, setOnly] = useState(focus === 'decks');
  const [deck, setDeck] = useState<(Deck & { offline: boolean }) | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [editing, setEditing] = useState<SavedDeck | null>(null);
  const [mode, setMode] = useState<Mode>(lastMode);
  const [foes, setFoes0] = useState(lastFoes);
  const setFoes = (f: string[]) => {
    setFoes0(f);
    setPref('foes', f.join(','));
  };
  const [diff, setDiff] = useState<Difficulty>(lastLevel);
  const [coach, setCoach] = useState<Coaching>(getCoaching);
  const [art, setArt] = useState<{ name: string; list: RawCard[] | null; err?: string } | null>(null);
  const run = useRef(0);
  const cur = decks.find((saved) => saved.id === sel) ?? decks[0];
  const load = async (saved: SavedDeck) => {
    const n = ++run.current;
    setBusy(true);
    setErr('');
    try {
      const d = await loadDeck(saved);
      if (n === run.current) {
        setDeck(d);
        if (!saved.builtin && !saved.precon) setHero(d);
      }
    } catch {
      if (n === run.current) {
        setDeck(null);
        setErr("Couldn't load the cards. Make sure the app was started with npm start, then try again.");
      }
    } finally {
      if (n === run.current) setBusy(false);
    }
  };
  useEffect(() => {
    syncDecks()
      .then((l) => setDecks([...l, ...BUILTIN]))
      .catch(() => {
        /* keep this browser's copy */
      });
  }, []);
  const foeAt = (i: number) => foeDeck(decks, foes, i);
  const takePrecon = (saved: SavedDeck) => {
    const l = decks.some((deck) => deck.id === saved.id) ? decks : [saved, ...decks];
    setDecks(l);
    storeDecks(l);
    void pushDeck(saved);
    if (browse === 'mine') setSel(saved.id);
    else if (browse !== null) setFoes(foes.map((f, k) => (k === browse ? saved.id : f)));
    setBrowse(null);
  };
  useEffect(() => {
    void load(cur); /* reload when the pick changes */
  }, [sel]);
  const update = (saved: SavedDeck) => {
    const l = decks.some((deck) => deck.id === saved.id)
      ? decks.map((deck) => (deck.id === saved.id ? saved : deck))
      : [saved, ...decks];
    setDecks(l);
    storeDecks(l);
    void pushDeck(saved);
    void load(saved);
  };
  /** Editing a starter deck saves your own copy of it. */
  const own = (saved: SavedDeck): SavedDeck =>
    saved.builtin || saved.precon
      ? { ...saved, id: newId(), builtin: undefined, precon: undefined, name: `${saved.name} (mine)` }
      : saved;
  const change = (saved: Partial<SavedDeck>) => {
    const s = { ...own(cur), ...saved };
    update(s);
    setSel(s.id);
  };
  const issues = useMemo(() => (deck ? checkDeck(deck) : []), [deck]);
  const power = useMemo(() => (deck ? bracketOf(deck) : null), [deck]);
  const auto = useMemo(() => (deck ? automation(deck) : null), [deck]);
  const total = deck ? deck.commanders.length + deck.rows.reduce((a, r) => a + r.count, 0) : 0;

  const start = async () => {
    if (!deck) return;
    setBusy(true);
    setErr('');
    try {
      setPref('deck', cur.id);
      onStart(await buildGame({ deck, mode, level: diff, decks, foes }));
    } catch (e) {
      setErr(
        e instanceof Error && e.message.includes('commander')
          ? e.message
          : "Couldn't load the opponent's cards. Check your internet connection and try again.",
      );
      setBusy(false);
    }
  };
  const openArt = async (name: string) => {
    setArt({ name, list: null });
    try {
      const list = await fetchPrintings(name);
      setArt((a) => (a?.name === name ? { name, list } : a));
    } catch {
      setArt((a) =>
        a?.name === name ? { name, list: [], err: "Couldn't reach Scryfall for other versions." } : a,
      );
    }
  };
  const legends = deck
    ? [...deck.commanders, ...deck.rows.map((r) => r.def)].filter((d) => canCommand(getDef(d)))
    : [];
  const ready = !!deck && deck.commanders.length > 0 && total >= 40 && !busy;

  return (
    <div className={`home ${only ? 'decksonly' : ''}`}>
      <aside className="decks">
        <button className="btn quiet backbtn" onClick={onTitle}>
          ‹ Main menu
        </button>
        <button className="btn main" onClick={() => setEditing({ id: newId(), name: '', text: '' })}>
          Add a deck
        </button>
        <button className="btn" onClick={() => setBrowse('mine')}>
          Browse precons
        </button>
        <h2>Your decks</h2>
        {decks
          .filter((saved) => !saved.builtin && !saved.precon)
          .map((saved) => (
            <DeckRow key={saved.id} d={saved} on={saved.id === sel} pick={() => setSel(saved.id)} />
          ))}
        {!decks.some((saved) => !saved.builtin && !saved.precon) && (
          <p className="dim">Paste a list to add your first one.</p>
        )}
        {decks.some((saved) => saved.precon) && (
          <>
            <h2>Precons</h2>
            {decks
              .filter((saved) => saved.precon)
              .map((saved) => (
                <DeckRow key={saved.id} d={saved} on={saved.id === sel} pick={() => setSel(saved.id)} />
              ))}
          </>
        )}
        <h2>Starter decks</h2>
        {decks
          .filter((saved) => saved.builtin)
          .map((saved) => (
            <DeckRow key={saved.id} d={saved} on={saved.id === sel} pick={() => setSel(saved.id)} />
          ))}
      </aside>

      <main className="deckview">
        <header>
          <div>
            <h2 className="big">{cur.name}</h2>
            <p className="dim">
              {deck ? `${total} cards` : busy ? 'Getting your cards…' : ''}
              {busy && deck ? ' · updating…' : ''}
            </p>
          </div>
          <div className="rowbtns">
            {only && (
              <button className="btn main" onClick={() => setOnly(false)}>
                Play this deck
              </button>
            )}
            <button className="btn" onClick={() => setEditing({ ...own(cur) })}>
              Edit list
            </button>
            {!cur.builtin && (
              <button
                className="btn quiet"
                onClick={() => {
                  if (!confirm(`Delete “${cur.name}”?`)) return;
                  const l = decks.filter((saved) => saved.id !== cur.id);
                  setDecks(l);
                  storeDecks(l);
                  void dropDeck(cur.id);
                  setSel(l[0].id);
                }}
              >
                Delete
              </button>
            )}
          </div>
        </header>
        {err && (
          <p className="alert" role="alert">
            {err}
          </p>
        )}
        {busy && !deck && (
          <p className="dim">
            The first load downloads each card from Scryfall and saves it on this computer. After that it's
            instant.
          </p>
        )}
        {deck && (
          <>
            {deck.offline && (
              <p className="alert">
                Couldn't reach Scryfall, so only cards already saved on this computer are shown.
                {deck.missing.length > 0 && ` ${deck.missing.length} still need to download.`}{' '}
                <button className="btn" onClick={() => void load(cur)}>
                  Try again
                </button>
              </p>
            )}
            {!deck.offline && deck.missing.length > 0 && (
              <p className="alert">
                Not found: {deck.missing.join(', ')}. Check the spelling, then edit the list.
              </p>
            )}
            {issues.map((i) => (
              <p key={i.text} className={`issue ${i.level}`}>
                {i.text}
              </p>
            ))}
            {power && deck.commanders.length > 0 && (
              <p className="bracket">
                <b>{power.number === 2 ? 'Bracket 1 or 2' : `At least Bracket ${power.number}, ${power.name}`}</b>{' '}
                {power.land.length
                  ? `It has mass land denial: ${power.land.join(', ')}.`
                  : power.changers.length
                    ? `Game Changers: ${power.changers.join(', ')}.${power.fast.length ? ` Fast mana: ${power.fast.join(', ')}.` : ''}`
                    : 'It has no Game Changers.'}{' '}
                <span className="dim">Two-card combos aren't checked, and could raise it.</span>
              </p>
            )}
            {auto && auto.byHand.length > 0 && (
              <details className="byhand">
                <summary>
                  {auto.full} of {auto.total} different cards play themselves. {auto.byHand.length} need a
                  hand from you.
                </summary>
                <p className="dim">
                  When one of these comes up, the game stops, shows you the exact words, and lets you apply
                  them.
                </p>
                <ul>
                  {auto.byHand.map((b) => (
                    <li key={b.name}>
                      <b>{b.name}</b> {b.text.join(' ')}
                    </li>
                  ))}
                </ul>
              </details>
            )}
            <section className="cmdr">
              <div className="cmdcards">
                {deck.commanders.map((c) => (
                  <button key={c} className="cardbtn" onClick={() => openArt(getDef(c).name)}>
                    <CardImage def={c} size="large" />
                  </button>
                ))}
                {!deck.commanders.length && <div className="noc">No commander yet</div>}
              </div>
              <div>
                <h3>Commander</h3>
                {legends.length > 0 ? (
                  <select
                    aria-label="Commander"
                    value={deck.commanders[0] ?? ''}
                    onChange={(e) => change({ commanders: [getDef(e.target.value).name] })}
                  >
                    {!deck.commanders.length && <option value="">Choose one</option>}
                    {legends.map((l) => (
                      <option key={l} value={l}>
                        {getDef(l).name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <p className="dim">This list has no card that can be a commander.</p>
                )}
                <p className="dim">Click any card to choose a different printing.</p>
                <Curve deck={deck} />
              </div>
            </section>
            {SECTIONS.map((s) => {
              const rows = deck.rows
                .filter(
                  (r) =>
                    getDef(r.def).faces[0].types.includes(s) &&
                    !SECTIONS.slice(0, SECTIONS.indexOf(s)).some((q) =>
                      getDef(r.def).faces[0].types.includes(q),
                    ),
                )
                .sort(
                  (a, b) =>
                    getDef(a.def).manaValue - getDef(b.def).manaValue ||
                    getDef(a.def).name.localeCompare(getDef(b.def).name),
                );
              return rows.length ? (
                <section key={s}>
                  <h3>
                    {s === 'Sorcery' ? 'Sorceries' : `${s}s`}{' '}
                    <span className="dim">{rows.reduce((a, r) => a + r.count, 0)}</span>
                  </h3>
                  <div className="grid">
                    {rows.map((r) => (
                      <button
                        key={r.def}
                        className="cardbtn"
                        title={getDef(r.def).name}
                        onClick={() => openArt(getDef(r.def).name)}
                      >
                        <CardImage def={r.def} />
                        {r.count > 1 && <em>×{r.count}</em>}
                      </button>
                    ))}
                  </div>
                </section>
              ) : null;
            })}
            <p className="dim credit">
              Card data and images from Scryfall. Unofficial fan content, not approved or endorsed by Wizards.
              Magic: The Gathering is property of Wizards of the Coast.
            </p>
          </>
        )}
      </main>

      <aside className="play">
        <h2>Play</h2>
        {canResume && (
          <button className="btn main" onClick={onResume}>
            Resume your last game
          </button>
        )}
        <div role="radiogroup" aria-label="Game type">
          {MODES.map((m) => (
            <button
              key={m.id}
              role="radio"
              aria-checked={mode === m.id}
              className={`mode ${mode === m.id ? 'on' : ''}`}
              onClick={() => {
                setMode(m.id);
                setPref('mode', m.id);
              }}
            >
              <b>{m.name}</b>
              <span>{m.text}</span>
            </button>
          ))}
        </div>
        {mode !== 'goldfish' && (
          <label className="field">
            Difficulty
            <select
              value={diff}
              onChange={(e) => {
                setDiff(e.target.value as Difficulty);
                setPref('difficulty', e.target.value);
              }}
            >
              {(['easy', 'normal', 'hard'] as const).map((d) => (
                <option key={d} value={d}>
                  {LEVELS[mode === 'horde' ? 'horde' : 'ai'][d]}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="field">
          Coaching
          <select
            value={coach}
            onChange={(e) => {
              setCoach(e.target.value as Coaching);
              setPref('coaching', e.target.value);
            }}
          >
            {COACHING.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        {(mode === 'duel' || mode === 'pod') &&
          (mode === 'duel' ? [0] : [0, 1, 2]).map((i) => (
            <div key={i} className="field">
              <label htmlFor={`foe${i}`}>Opponent{mode === 'pod' ? ` ${i + 1}` : ''}</label>
              <div className="foe">
                <select
                  id={`foe${i}`}
                  value={foeAt(i).id}
                  onChange={(e) => setFoes(foes.map((f, k) => (k === i ? e.target.value : f)))}
                >
                  {decks.map((saved) => (
                    <option key={saved.id} value={saved.id}>
                      {saved.name}
                    </option>
                  ))}
                </select>
                <button
                  className="btn"
                  onClick={() => setBrowse(i)}
                  aria-label={`Choose a precon for opponent ${i + 1}`}
                >
                  Precons
                </button>
              </div>
            </div>
          ))}
        <button className="btn go" disabled={!ready} onClick={start}>
          {busy ? 'Loading…' : 'Start game'}
        </button>
        {deck && !ready && !busy && (
          <p className="dim">
            {!deck.commanders.length ? 'Choose a commander first.' : 'Add at least 40 cards to play.'}
          </p>
        )}
      </aside>

      {browse !== null && (
        <PreconPicker mine={browse === 'mine'} close={() => setBrowse(null)} take={takePrecon} />
      )}
      {editing && (
        <Editor
          d={editing}
          close={() => setEditing(null)}
          save={(saved) => {
            update(saved);
            setSel(saved.id);
            setEditing(null);
          }}
        />
      )}
      {art && (
        <div className="modal" onClick={() => setArt(null)}>
          <div
            className="sheet wide"
            role="dialog"
            aria-label={`Versions of ${art.name}`}
            onClick={(e) => e.stopPropagation()}
          >
            <header>
              <h2>{art.name}</h2>
              <button className="btn quiet" onClick={() => setArt(null)}>
                Close
              </button>
            </header>
            {!art.list ? (
              <p className="dim">Finding every version…</p>
            ) : art.err || !art.list.length ? (
              <p className="dim">{art.err ?? 'No other versions found.'}</p>
            ) : (
              <div className="grid arts">
                {art.list.map((raw) => {
                  define(raw);
                  return (
                    <button
                      key={raw.id}
                      className="cardbtn"
                      onClick={() => {
                        change({ art: { ...cur.art, [art.name]: raw } });
                        setArt(null);
                      }}
                    >
                      <CardImage def={raw.id} />
                      <small>
                        {raw.set?.toUpperCase()} · {raw.artist}
                      </small>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
const newId = () =>
  crypto.randomUUID?.() ?? `d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
const DeckRow = ({ d: saved, on, pick }: { d: SavedDeck; on: boolean; pick: () => void }) => (
  <button className={`deckrow ${on ? 'on' : ''}`} aria-pressed={on} onClick={pick}>
    {saved.name}
  </button>
);
function Curve({ deck }: { deck: Deck }) {
  const c = [0, 0, 0, 0, 0, 0, 0, 0];
  let lands = 0;
  for (const r of deck.rows) {
    const definition = getDef(r.def);
    if (definition.faces[0].types.includes('Land')) lands += r.count;
    else c[Math.min(7, Math.floor(definition.manaValue))] += r.count;
  }
  const m = Math.max(1, ...c);
  return (
    <div
      className="curve"
      role="img"
      aria-label={`Mana curve. ${c.map((n, i) => `${n} cards cost ${i}${i === 7 ? ' or more' : ''}`).join(', ')}. ${lands} lands.`}
    >
      {c.map((n, i) => (
        <div key={i}>
          <span>{n || ''}</span>
          <i style={{ height: `${(n / m) * 64}px` }} />
          <b>
            {i}
            {i === 7 ? '+' : ''}
          </b>
        </div>
      ))}
      <p className="dim">{lands} lands</p>
    </div>
  );
}
function Editor({
  d: saved,
  save,
  close,
}: {
  d: SavedDeck;
  save: (s: SavedDeck) => void;
  close: () => void;
}) {
  const [name, setName] = useState(saved.name);
  const [text, setText] = useState(saved.text);
  const file = useRef<HTMLInputElement>(null);
  return (
    <div className="modal">
      <form
        className="sheet"
        role="dialog"
        aria-label="Deck list"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim())
            save({
              ...saved,
              name:
                name.trim() ||
                text
                  .trim()
                  .split('\n')
                  .find((l) => /[a-z]/i.test(l) && !/^commander$/i.test(l.trim()))
                  ?.replace(/^\d+x?\s*/, '')
                  .replace(/\s*[([].*$/, '') ||
                'My deck',
              text,
              commanders: text === saved.text ? saved.commanders : undefined,
            });
        }}
      >
        <h2>{saved.text ? 'Edit list' : 'Add a deck'}</h2>
        <label className="field">
          Name
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Doom Prevails" />
        </label>
        <label className="field">
          Card list
          <textarea
            autoFocus
            value={text}
            onChange={(e) => setText(e.target.value)}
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
          <button type="button" className="btn" onClick={() => file.current?.click()}>
            Open a file
          </button>
          <button type="button" className="btn quiet" onClick={close}>
            Cancel
          </button>
        </div>
        <input
          ref={file}
          type="file"
          accept=".txt,.csv,.dek,text/plain"
          hidden
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (f) {
              setText(await f.text());
              if (!name) setName(f.name.replace(/\.\w+$/, ''));
            }
          }}
        />
      </form>
    </div>
  );
}

function PreconPicker({
  mine,
  take,
  close,
}: {
  mine: boolean;
  take: (d: SavedDeck) => void;
  close: () => void;
}) {
  const [list, setList] = useState<Precon[] | null>(null);
  const [err, setErr] = useState('');
  const [find, setFind] = useState('');
  const [busy, setBusy] = useState('');
  const get = () => {
    setErr('');
    fetchPrecons()
      .then(setList)
      .catch(() => setErr("Couldn't get the precon lists. Check your internet connection and try again."));
  };
  useEffect(get, []);
  const choose = async (precon: Precon) => {
    setBusy(precon.file);
    setErr('');
    try {
      take(await fetchPrecon(precon.file));
    } catch {
      setBusy('');
      setErr(`Couldn't get ${precon.name}. Try again.`);
    }
  };
  const good = list
    ? GOOD.flatMap(([n, c, about]) => {
        const precon = list.find(
          (x) => x.name.toLowerCase() === n.toLowerCase() && x.code.toUpperCase() === c,
        );
        return precon ? [{ p: precon, about }] : [];
      })
    : [];
  const words = find.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = (list ?? []).filter((precon) =>
    words.every((w) => `${precon.name} ${precon.code} ${precon.date}`.toLowerCase().includes(w)),
  );
  const Item = ({ p: precon, about }: { p: Precon; about?: string }) => (
    <button className="precon" disabled={!!busy} onClick={() => void choose(precon)}>
      <b>{precon.name}</b>
      <span>
        {busy === precon.file ? 'Getting the deck…' : (about ?? `${precon.date.slice(0, 4)}, ${precon.code}`)}
      </span>
    </button>
  );
  return (
    <div className="modal" onClick={close}>
      <div className="sheet wide" role="dialog" aria-label="Precons" onClick={(e) => e.stopPropagation()}>
        <header>
          <div>
            <h2>{mine ? 'Play a precon' : 'Choose an opponent'}</h2>
            <p className="dim">Every official Commander precon, newest first.</p>
          </div>
          <button className="btn quiet" onClick={close}>
            Close
          </button>
        </header>
        {err && (
          <p className="alert" role="alert">
            {err}{' '}
            <button className="btn" onClick={get}>
              Try again
            </button>
          </p>
        )}
        {!list && !err && <p className="dim">Getting the list…</p>}
        {list && (
          <>
            <div className="rowbtns find">
              <input
                type="search"
                aria-label="Search precons"
                placeholder="Search by name, set code or year"
                value={find}
                onChange={(e) => setFind(e.target.value)}
              />
              <button
                className="btn"
                disabled={!!busy || !list.length}
                onClick={() => {
                  const from = good.length ? good.map((x) => x.p) : list;
                  void choose(from[Math.floor(Math.random() * from.length)]);
                }}
              >
                Surprise me
              </button>
            </div>
            <div className="precons">
              {!find && good.length > 0 && (
                <>
                  <h3>Computer plays these well</h3>
                  <div className="pgrid">
                    {good.map((x) => (
                      <Item key={x.p.file} {...x} />
                    ))}
                  </div>
                  <h3>All {list.length} precons</h3>
                </>
              )}
              <div className="pgrid">
                {hits.map((precon) => (
                  <Item key={precon.file} p={precon} />
                ))}
              </div>
              {!hits.length && <p className="dim">No precon matches that.</p>}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
