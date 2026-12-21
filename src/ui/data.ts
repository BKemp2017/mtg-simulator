// Talks to the local card server and remembers saved decks in this browser.
import type { CardDef, RawCard } from '../engine/types.ts';
import { define, getDef } from '../engine/cards.ts';
import type { Deck, Entry } from '../engine/deck.ts';
import { guessCommander, parseList } from '../engine/deck.ts';

export interface SavedDeck { id: string; name: string; text: string; commanders?: string[]; art?: Record<string, RawCard>; builtin?: boolean }

export async function fetchCards(entries: Pick<Entry, 'name' | 'set' | 'num'>[]): Promise<{ cards: (RawCard | null)[]; offline: boolean }> {
  const r = await fetch('/api/cards', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ entries }) }); if (!r.ok) throw new Error('The card server did not answer.'); return r.json();
}
export async function fetchPrintings(name: string): Promise<RawCard[]> { const r = await fetch(`/api/printings?name=${encodeURIComponent(name)}`); if (!r.ok) throw new Error('offline'); return (await r.json()).cards; }

export async function loadDeck(s: SavedDeck): Promise<Deck & { offline: boolean }> {
  const { entries, bad } = parseList(s.text); const { cards, offline } = await fetchCards(entries);
  const missing = [...bad]; const xs = entries.flatMap((e, i) => { const c = cards[i]; if (!c) { missing.push(e.name); return []; } const art = s.art?.[c.name]; const card = art ?? c; define(card); return [{ e, card }]; });
  let cmd = s.commanders?.map((n) => xs.find((x) => x.card.name === n)?.card.id).filter((x): x is string => !!x) ?? []; if (!cmd.length) cmd = guessCommander(xs, define);
  const rows = new Map<string, number>(); for (const x of xs) { const n = x.e.n - (cmd.includes(x.card.id) ? 1 : 0); if (n > 0) rows.set(x.card.id, (rows.get(x.card.id) ?? 0) + n); }
  return { id: s.id, name: s.name, commanders: cmd, rows: [...rows].map(([def, n]) => ({ def, n })), text: s.text, missing, offline };
}

const KEY = 'commander-trainer.decks.v1';
export function savedDecks(): SavedDeck[] { try { const v = JSON.parse(localStorage.getItem(KEY) ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; } }
export function storeDecks(d: SavedDeck[]) { try { localStorage.setItem(KEY, JSON.stringify(d.filter((x) => !x.builtin))); } catch { /* private window: decks last until the tab closes */ } }

// ---- images ----
export function imageUrl(d: CardDef, face = 0, size: 'normal' | 'large' = 'normal'): string | null {
  if (d.token && d.id.startsWith('tok:')) { const t = tokens.get(d.id); return t ? `/img/${size}/${t}-front.jpg` : null; }
  return `/img/${size}/${d.id}-${face && d.raw.hasBackImage ? 'back' : 'front'}.jpg`;
}
const tokens = new Map<string, string>(); const asked = new Set<string>(); const subs = new Set<() => void>();
export const onTokens = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export const tokenCount = () => tokens.size;
export function wantToken(id: string) {
  if (asked.has(id)) return; asked.add(id); const d = getDef(id); const f = d.faces[0]; const plain = f.types.includes('Creature');
  const q = new URLSearchParams({ name: d.name, p: f.p === undefined ? '' : String(f.p), t: f.t === undefined ? '' : String(f.t), colors: f.colors.join(''), kw: plain ? f.script.keywords.join(',') : '' });
  fetch(`/api/token?${q}`).then((r) => r.json()).then((r) => { if (r.card) { tokens.set(id, r.card.id); subs.forEach((s) => s()); } }).catch(() => asked.delete(id));
}
