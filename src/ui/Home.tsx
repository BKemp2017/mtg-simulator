import { useEffect, useMemo, useRef, useState } from 'react';
import type { Mode, RawCard, Skill } from '../engine/types.ts';
import { define, getDef } from '../engine/cards.ts';
import type { Deck } from '../engine/deck.ts';
import { automation, canCommand, checkDeck, deckCards } from '../engine/deck.ts';
import type { SeatSpec } from '../engine/game.ts';
import { HORDE, HORDE_CARDS, hordeDeck } from '../engine/horde.ts';
import type { Difficulty } from '../engine/horde.ts';
import { CardImage } from './Card.tsx';
import type { SavedDeck } from './data.ts';
import { fetchCards, fetchPrintings, loadDeck, savedDecks, storeDecks } from './data.ts';
import { COACHING, getCoaching, getPref, setPref } from './prefs.ts';
import type { Coaching } from './prefs.ts';
import kaalia from '../data/decks/kaalia.txt?raw';
import green from '../data/decks/green.txt?raw';
import red from '../data/decks/red.txt?raw';
import white from '../data/decks/white.txt?raw';

const BUILTIN: SavedDeck[] = [{ id: 'kaalia', name: 'Kaalia, demons and dragons', text: kaalia, builtin: true }, { id: 'green', name: 'Goreclaw, big green creatures', text: green, builtin: true }, { id: 'red', name: 'Krenko, goblin swarm', text: red, builtin: true }, { id: 'white', name: 'Lyra, angels', text: white, builtin: true }];
const FOES = ['green', 'red', 'white'];
export interface Setup { mode: Mode; seats: SeatSpec[]; hordeSetup?: number; skill?: Skill }
const MODES: { id: Mode; name: string; text: string }[] = [
  { id: 'goldfish', name: 'Goldfish', text: 'No opponent fights back. Learn your opening hands, mana and combos.' },
  { id: 'horde', name: 'Horde', text: 'A zombie army grows and attacks every turn. Survive until its deck runs out.' },
  { id: 'duel', name: 'One opponent', text: 'A computer deck that casts, attacks and blocks.' },
  { id: 'pod', name: 'Four-player table', text: 'Three computer decks. Real Commander: pick your fights.' },
];
const LEVELS = {
  horde: { easy: 'Easy: 40 cards, 5 turns to set up', normal: 'Medium: 60 cards, 4 turns to set up', hard: 'Hard: 80 cards, 3 turns to set up' },
  ai: { easy: 'Easy: makes beginner mistakes', normal: 'Medium: plays a solid game', hard: 'Hard: thinks ahead each move' },
};
const SECTIONS = ['Creature', 'Planeswalker', 'Instant', 'Sorcery', 'Artifact', 'Enchantment', 'Land'];

export function Home({ onStart }: { onStart: (s: Setup) => void }) {
  const [decks, setDecks] = useState<SavedDeck[]>(() => [...savedDecks(), ...BUILTIN]); const [sel, setSel] = useState(decks[0].id); const [deck, setDeck] = useState<(Deck & { offline: boolean }) | null>(null); const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const [editing, setEditing] = useState<SavedDeck | null>(null); const [mode, setMode] = useState<Mode>('goldfish'); const [foes, setFoes] = useState(FOES); const [diff, setDiff] = useState<Difficulty>(() => getPref('difficulty', ['easy', 'normal', 'hard'] as const, 'easy')); const [coach, setCoach] = useState<Coaching>(getCoaching); const [art, setArt] = useState<{ name: string; list: RawCard[] | null; err?: string } | null>(null); const run = useRef(0);
  const cur = decks.find((d) => d.id === sel) ?? decks[0];
  const load = async (s: SavedDeck) => { const n = ++run.current; setBusy(true); setErr(''); try { const d = await loadDeck(s); if (n === run.current) setDeck(d); } catch { if (n === run.current) { setDeck(null); setErr("Couldn't load the cards. Make sure the app was started with npm start, then try again."); } } finally { if (n === run.current) setBusy(false); } };
  useEffect(() => { void load(cur); /* reload when the pick changes */ }, [sel]);
  const update = (s: SavedDeck) => { const l = decks.some((d) => d.id === s.id) ? decks.map((d) => (d.id === s.id ? s : d)) : [s, ...decks]; setDecks(l); storeDecks(l); void load(s); };
  /** Editing a starter deck saves your own copy of it. */
  const own = (s: SavedDeck): SavedDeck => (s.builtin ? { ...s, id: crypto.randomUUID(), builtin: undefined, name: `${s.name} (mine)` } : s);
  const change = (p: Partial<SavedDeck>) => { const s = { ...own(cur), ...p }; update(s); setSel(s.id); };
  const issues = useMemo(() => (deck ? checkDeck(deck) : []), [deck]); const auto = useMemo(() => (deck ? automation(deck) : null), [deck]);
  const total = deck ? deck.commanders.length + deck.rows.reduce((a, r) => a + r.n, 0) : 0;

  const start = async () => {
    if (!deck) return; setBusy(true); setErr('');
    try {
      const seats: SeatSpec[] = [{ name: 'You', seat: 'human', commanders: deck.commanders, cards: deckCards(deck) }];
      if (mode === 'goldfish') seats.push({ name: 'Practice target', seat: 'dummy', commanders: [], cards: [] });
      if (mode === 'horde') { const { cards } = await fetchCards(HORDE_CARDS.map(([name]) => ({ name }))); seats.push({ name: 'The horde', seat: 'horde', commanders: [], cards: hordeDeck(cards.filter((c): c is RawCard => !!c), diff) }); }
      if (mode === 'duel' || mode === 'pod') for (const id of mode === 'duel' ? foes.slice(0, 1) : foes) { const s = decks.find((d) => d.id === id) ?? BUILTIN[1]; const d = await loadDeck(s); if (!d.commanders.length) throw new Error(`${s.name} has no commander.`); let name = getDef(d.commanders[0]).name.split(/[,/]/)[0].trim(); if (seats.some((x) => x.name === name)) name += ' 2'; while (seats.some((x) => x.name === name)) name = name.replace(/\d+$/, (n) => String(+n + 1)); seats.push({ name, seat: 'ai', commanders: d.commanders, cards: deckCards(d) }); }
      onStart({ mode, seats, skill: diff, hordeSetup: mode === 'horde' ? HORDE[diff].setup : 0 });
    } catch (e) { setErr(e instanceof Error && e.message.includes('commander') ? e.message : "Couldn't load the opponent's cards. Check your internet connection and try again."); setBusy(false); }
  };
  const openArt = async (name: string) => { setArt({ name, list: null }); try { const list = await fetchPrintings(name); setArt((a) => (a?.name === name ? { name, list } : a)); } catch { setArt((a) => (a?.name === name ? { name, list: [], err: "Couldn't reach Scryfall for other versions." } : a)); } };
  const legends = deck ? [...deck.commanders, ...deck.rows.map((r) => r.def)].filter((d) => canCommand(getDef(d))) : [];
  const ready = !!deck && deck.commanders.length > 0 && total >= 40 && !busy;

  return (
    <div className="home">
      <aside className="decks">
        <h1>Commander trainer</h1>
        <button className="btn main" onClick={() => setEditing({ id: crypto.randomUUID(), name: '', text: '' })}>Add a deck</button>
        <h2>Your decks</h2>
        {decks.filter((d) => !d.builtin).map((d) => <DeckRow key={d.id} d={d} on={d.id === sel} pick={() => setSel(d.id)} />)}
        {!decks.some((d) => !d.builtin) && <p className="dim">Paste a list to add your first one.</p>}
        <h2>Starter decks</h2>
        {decks.filter((d) => d.builtin).map((d) => <DeckRow key={d.id} d={d} on={d.id === sel} pick={() => setSel(d.id)} />)}
      </aside>

      <main className="deckview">
        <header><div><h2 className="big">{cur.name}</h2><p className="dim">{deck ? `${total} cards` : busy ? 'Getting your cards…' : ''}{busy && deck ? ' · updating…' : ''}</p></div>
          <div className="rowbtns"><button className="btn" onClick={() => setEditing({ ...own(cur) })}>Edit list</button>{!cur.builtin && <button className="btn quiet" onClick={() => { if (!confirm(`Delete “${cur.name}”?`)) return; const l = decks.filter((d) => d.id !== cur.id); setDecks(l); storeDecks(l); setSel(l[0].id); }}>Delete</button>}</div></header>
        {err && <p className="alert" role="alert">{err}</p>}
        {busy && !deck && <p className="dim">The first load downloads each card from Scryfall and saves it on this computer. After that it's instant.</p>}
        {deck && <>
          {deck.offline && <p className="alert">Couldn't reach Scryfall, so only cards already saved on this computer are shown.{deck.missing.length > 0 && ` ${deck.missing.length} still need to download.`} <button className="btn" onClick={() => void load(cur)}>Try again</button></p>}
          {!deck.offline && deck.missing.length > 0 && <p className="alert">Not found: {deck.missing.join(', ')}. Check the spelling, then edit the list.</p>}
          {issues.map((i) => <p key={i.text} className={`issue ${i.level}`}>{i.text}</p>)}
          {auto && auto.byHand.length > 0 && <details className="byhand"><summary>{auto.full} of {auto.total} different cards play themselves. {auto.byHand.length} need a hand from you.</summary><p className="dim">When one of these comes up, the game stops, shows you the exact words, and lets you apply them.</p><ul>{auto.byHand.map((b) => <li key={b.name}><b>{b.name}</b> {b.text.join(' ')}</li>)}</ul></details>}
          <section className="cmdr"><div className="cmdcards">{deck.commanders.map((c) => <button key={c} className="cardbtn" onClick={() => openArt(getDef(c).name)}><CardImage def={c} size="large" /></button>)}{!deck.commanders.length && <div className="noc">No commander yet</div>}</div>
            <div><h3>Commander</h3>{legends.length > 0 ? <select aria-label="Commander" value={deck.commanders[0] ?? ''} onChange={(e) => change({ commanders: [getDef(e.target.value).name] })}>{!deck.commanders.length && <option value="">Choose one</option>}{legends.map((l) => <option key={l} value={l}>{getDef(l).name}</option>)}</select> : <p className="dim">This list has no card that can be a commander.</p>}<p className="dim">Click any card to choose a different printing.</p><Curve deck={deck} /></div></section>
          {SECTIONS.map((s) => { const rows = deck.rows.filter((r) => getDef(r.def).faces[0].types.includes(s) && !SECTIONS.slice(0, SECTIONS.indexOf(s)).some((q) => getDef(r.def).faces[0].types.includes(q))).sort((a, b) => getDef(a.def).mv - getDef(b.def).mv || getDef(a.def).name.localeCompare(getDef(b.def).name)); return rows.length ? <section key={s}><h3>{s === 'Sorcery' ? 'Sorceries' : `${s}s`} <span className="dim">{rows.reduce((a, r) => a + r.n, 0)}</span></h3><div className="grid">{rows.map((r) => <button key={r.def} className="cardbtn" title={getDef(r.def).name} onClick={() => openArt(getDef(r.def).name)}><CardImage def={r.def} />{r.n > 1 && <em>×{r.n}</em>}</button>)}</div></section> : null; })}
          <p className="dim credit">Card data and images from Scryfall. Unofficial fan content, not approved or endorsed by Wizards. Magic: The Gathering is property of Wizards of the Coast.</p>
        </>}
      </main>

      <aside className="play">
        <h2>Play</h2>
        <div role="radiogroup" aria-label="Game type">{MODES.map((m) => <button key={m.id} role="radio" aria-checked={mode === m.id} className={`mode ${mode === m.id ? 'on' : ''}`} onClick={() => setMode(m.id)}><b>{m.name}</b><span>{m.text}</span></button>)}</div>
        {mode !== 'goldfish' && <label className="field">Difficulty<select value={diff} onChange={(e) => { setDiff(e.target.value as Difficulty); setPref('difficulty', e.target.value); }}>{(['easy', 'normal', 'hard'] as const).map((d) => <option key={d} value={d}>{LEVELS[mode === 'horde' ? 'horde' : 'ai'][d]}</option>)}</select></label>}
        <label className="field">Coaching<select value={coach} onChange={(e) => { setCoach(e.target.value as Coaching); setPref('coaching', e.target.value); }}>{COACHING.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        {(mode === 'duel' || mode === 'pod') && (mode === 'duel' ? [0] : [0, 1, 2]).map((i) => <label key={i} className="field">Opponent{mode === 'pod' ? ` ${i + 1}` : ''}<select value={foes[i]} onChange={(e) => setFoes(foes.map((f, k) => (k === i ? e.target.value : f)))}>{decks.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>)}
        <button className="btn go" disabled={!ready} onClick={start}>{busy ? 'Loading…' : 'Start game'}</button>
        {deck && !ready && !busy && <p className="dim">{!deck.commanders.length ? 'Choose a commander first.' : 'Add at least 40 cards to play.'}</p>}
      </aside>

      {editing && <Editor d={editing} close={() => setEditing(null)} save={(s) => { update(s); setSel(s.id); setEditing(null); }} />}
      {art && <div className="modal" onClick={() => setArt(null)}><div className="sheet wide" role="dialog" aria-label={`Versions of ${art.name}`} onClick={(e) => e.stopPropagation()}><header><h2>{art.name}</h2><button className="btn quiet" onClick={() => setArt(null)}>Close</button></header>{!art.list ? <p className="dim">Finding every version…</p> : art.err || !art.list.length ? <p className="dim">{art.err ?? 'No other versions found.'}</p> : <div className="grid arts">{art.list.map((c) => { define(c); return <button key={c.id} className="cardbtn" onClick={() => { change({ art: { ...cur.art, [art.name]: c } }); setArt(null); }}><CardImage def={c.id} /><small>{c.set?.toUpperCase()} · {c.artist}</small></button>; })}</div>}</div></div>}
    </div>
  );
}
const DeckRow = ({ d, on, pick }: { d: SavedDeck; on: boolean; pick: () => void }) => <button className={`deckrow ${on ? 'on' : ''}`} aria-pressed={on} onClick={pick}>{d.name}</button>;
function Curve({ deck }: { deck: Deck }) {
  const c = [0, 0, 0, 0, 0, 0, 0, 0]; let lands = 0; for (const r of deck.rows) { const d = getDef(r.def); if (d.faces[0].types.includes('Land')) lands += r.n; else c[Math.min(7, Math.floor(d.mv))] += r.n; } const m = Math.max(1, ...c);
  return <div className="curve" role="img" aria-label={`Mana curve. ${c.map((n, i) => `${n} cards cost ${i}${i === 7 ? ' or more' : ''}`).join(', ')}. ${lands} lands.`}>{c.map((n, i) => <div key={i}><span>{n || ''}</span><i style={{ height: `${(n / m) * 64}px` }} /><b>{i}{i === 7 ? '+' : ''}</b></div>)}<p className="dim">{lands} lands</p></div>;
}
function Editor({ d, save, close }: { d: SavedDeck; save: (s: SavedDeck) => void; close: () => void }) {
  const [name, setName] = useState(d.name); const [text, setText] = useState(d.text); const file = useRef<HTMLInputElement>(null);
  return <div className="modal"><form className="sheet" role="dialog" aria-label="Deck list" onSubmit={(e) => { e.preventDefault(); if (text.trim()) save({ ...d, name: name.trim() || text.trim().split('\n').find((l) => /[a-z]/i.test(l) && !/^commander$/i.test(l.trim()))?.replace(/^\d+x?\s*/, '').replace(/\s*[([].*$/, '') || 'My deck', text, commanders: text === d.text ? d.commanders : undefined }); }}>
    <h2>{d.text ? 'Edit list' : 'Add a deck'}</h2><label className="field">Name<input value={name} onChange={(e) => setName(e.target.value)} placeholder="Doom Prevails" /></label>
    <label className="field">Card list<textarea autoFocus value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} placeholder={'1 Doctor Doom, King of Latveria\n1 Sol Ring\n1 Arcane Signet [CMM]\n10 Swamp'} /></label>
    <p className="dim">Paste the same text you'd use in TCGplayer Mass Entry, or an export from Moxfield. Put your commander first.</p>
    <div className="rowbtns"><button className="btn main" disabled={!text.trim()}>Save deck</button><button type="button" className="btn" onClick={() => file.current?.click()}>Open a file</button><button type="button" className="btn quiet" onClick={close}>Cancel</button></div>
    <input ref={file} type="file" accept=".txt,.csv,.dek,text/plain" hidden onChange={async (e) => { const f = e.target.files?.[0]; if (f) { setText(await f.text()); if (!name) setName(f.name.replace(/\.\w+$/, '')); } }} /></form></div>;
}
