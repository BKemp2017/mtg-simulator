// Compiles Scryfall card objects into engine definitions and keeps them in a registry.
import type { CardDef, Face, RawCard, RawFace, TokenSpec } from './types.ts';
import { parseScript, symbols } from './parse.ts';

const defs = new Map<string, CardDef>();
export const getDef = (id: string): CardDef => {
  const definition = defs.get(id);
  if (!definition) throw new Error(`Unknown card ${id}`);
  return definition;
};
export const allRaw = (): RawCard[] => [...defs.values()].map((definition) => definition.raw);

const SUPERS = ['Legendary', 'Basic', 'Snow', 'World'];
const num = (s?: string) =>
  s === undefined ? undefined : Number.isFinite(parseInt(s, 10)) ? parseInt(s, 10) : 0;

export function costValue(sym: string[]): number {
  return sym.reduce((a, s) => a + (/^\d+$/.test(s) ? +s : s === 'X' ? 0 : s.startsWith('2/') ? 2 : 1), 0);
}

function face(f: RawFace, colors?: string[]): Face {
  const [l, r = ''] = (f.type_line ?? '').split(/\s+—\s+/);
  const words = l.split(' ').filter(Boolean);
  const cost = symbols(f.mana_cost ?? '');
  return {
    name: f.name,
    cost,
    costText: f.mana_cost ?? '',
    typeLine: f.type_line ?? '',
    text: f.oracle_text ?? '',
    supertypes: words.filter((w) => SUPERS.includes(w)),
    types: words.filter((w) => !SUPERS.includes(w)),
    subtypes: r.split(' ').filter(Boolean),
    colors: f.colors ?? colors ?? ['W', 'U', 'B', 'R', 'G'].filter((c) => cost.some((s) => s.includes(c))),
    power: num(f.power),
    toughness: num(f.toughness),
    powerToughness: f.power !== undefined ? `${f.power}/${f.toughness}` : undefined,
    loyalty: num(f.loyalty),
    script: parseScript(f.name, f.type_line ?? '', f.oracle_text ?? ''),
  };
}

export function define(raw: RawCard): CardDef {
  const had = defs.get(raw.id);
  if (had) return had;
  const src: RawFace[] = raw.card_faces?.length ? raw.card_faces : [raw];
  // Split, adventure and flip cards are played from their first half.
  const faces = src.map((f) => face(f, raw.card_faces && !f.colors ? raw.colors : undefined));
  if (raw.keywords && faces.length === 1)
    for (const k of raw.keywords.map((x) => x.toLowerCase()))
      if (k === 'dethrone' && !faces[0].script.keywords.includes(k)) faces[0].script.keywords.push(k);
  const definition: CardDef = {
    id: raw.id,
    name: raw.name,
    manaValue: raw.cmc ?? costValue(faces[0].cost),
    identity: raw.color_identity ?? [],
    layout: raw.layout ?? 'normal',
    faces,
    raw,
    token: raw.token,
  };
  defs.set(raw.id, definition);
  return definition;
}

export function tokenId(spec: TokenSpec): string {
  return `tok:${spec.name}:${spec.power ?? ''}/${spec.toughness ?? ''}:${spec.colors.join('')}:${spec.keywords.join('+')}`;
}
export function defineToken(spec: TokenSpec): CardDef {
  const id = tokenId(spec);
  const had = defs.get(id);
  if (had) return had;
  const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
  return define({
    id,
    name: spec.name,
    token: true,
    layout: 'token',
    cmc: 0,
    mana_cost: '',
    colors: spec.colors,
    color_identity: spec.colors,
    type_line: `${spec.types.join(' ')} — ${spec.subtypes.join(' ')}`,
    oracle_text: spec.text ?? (spec.keywords.length ? cap(spec.keywords.join(', ')) : ''),
    power: spec.power === undefined ? undefined : String(spec.power),
    toughness: spec.toughness === undefined ? undefined : String(spec.toughness),
  });
}
