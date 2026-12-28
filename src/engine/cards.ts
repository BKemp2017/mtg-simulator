// Compiles Scryfall card objects into engine definitions and keeps them in a registry.
import type { CardDef, CopyChanges, Face, RawCard, RawFace, TokenSpec } from './types.ts';
import { parseScript, symbols } from './parse.ts';

const defs = new Map<string, CardDef>();
export const getDef = (id: string): CardDef => {
  const definition = defs.get(id);
  if (!definition) throw new Error(`Unknown card ${id}`);
  return definition;
};
export const allRaw = (): RawCard[] => [...defs.values()].map((definition) => definition.raw);

const SUPERTYPES = ['Legendary', 'Basic', 'Snow', 'World'];
const COLORS = ['W', 'U', 'B', 'R', 'G'];

/** A size like "3" or "*". Anything that isn't a number counts as 0. */
const toNumber = (text?: string) => (text === undefined ? undefined : parseInt(text, 10) || 0);

/** ['2', 'R', 'X'] -> 3 */
export function costValue(symbols: string[]): number {
  return symbols.reduce((total, symbol) => {
    if (/^\d+$/.test(symbol)) return total + +symbol;
    if (symbol === 'X') return total;
    return total + (symbol.startsWith('2/') ? 2 : 1);
  }, 0);
}

function readFace(raw: RawFace, colors?: string[]): Face {
  const [types, subtypes = ''] = (raw.type_line ?? '').split(/\s+—\s+/);
  const typeWords = types.split(' ').filter(Boolean);
  const cost = symbols(raw.mana_cost ?? '');
  const colorsInCost = COLORS.filter((color) => cost.some((symbol) => symbol.includes(color)));
  return {
    name: raw.name,
    cost,
    costText: raw.mana_cost ?? '',
    typeLine: raw.type_line ?? '',
    text: raw.oracle_text ?? '',
    supertypes: typeWords.filter((word) => SUPERTYPES.includes(word)),
    types: typeWords.filter((word) => !SUPERTYPES.includes(word)),
    subtypes: subtypes.split(' ').filter(Boolean),
    colors: raw.colors ?? colors ?? colorsInCost,
    power: toNumber(raw.power),
    toughness: toNumber(raw.toughness),
    powerToughness: raw.power !== undefined ? `${raw.power}/${raw.toughness}` : undefined,
    loyalty: toNumber(raw.loyalty),
    script: parseScript(raw.name, raw.type_line ?? '', raw.oracle_text ?? ''),
  };
}

/** Reads a card and remembers it. Asking again for the same card returns the same definition. */
export function define(raw: RawCard): CardDef {
  const known = defs.get(raw.id);
  if (known) return known;
  // Split, adventure and flip cards are played from their first half.
  const rawFaces: RawFace[] = raw.card_faces?.length ? raw.card_faces : [raw];
  const faces = rawFaces.map((face) =>
    readFace(face, raw.card_faces && !face.colors ? raw.colors : undefined),
  );
  if (raw.copyOf) for (const face of faces) changeCopy(face, raw.copyOf.changes);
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

function changeCopy(face: Face, { notLegendary, keywords = [], subtypes = [], name }: CopyChanges) {
  if (name) face.name = name;
  if (notLegendary) {
    face.supertypes = face.supertypes.filter((word) => word !== 'Legendary');
    face.typeLine = face.typeLine.replace('Legendary ', '');
  }
  const newTypes = subtypes.filter((word) => !face.subtypes.includes(word));
  if (newTypes.length) {
    face.typeLine += (face.subtypes.length ? ' ' : ' — ') + newTypes.join(' ');
    face.subtypes = [...face.subtypes, ...newTypes];
  }
  const newKeywords = keywords.filter((word) => !face.script.keywords.includes(word));
  face.script = { ...face.script, keywords: [...face.script.keywords, ...newKeywords] };
}

/** The definition for a token that copies a card. A copy of a copy keeps the first copy's changes. */
export function defineCopy(id: string, changes: CopyChanges): CardDef {
  const { raw } = getDef(id);
  const before = raw.copyOf?.changes;
  const all: CopyChanges = {
    notLegendary: !!(changes.notLegendary || before?.notLegendary),
    keywords: [...new Set([...(before?.keywords ?? []), ...(changes.keywords ?? [])])].sort(),
    subtypes: [...new Set([...(before?.subtypes ?? []), ...(changes.subtypes ?? [])])].sort(),
  };
  const name = changes.name ?? before?.name;
  if (name) all.name = name;
  const original = raw.copyOf?.id ?? raw.id;
  const newId = [
    original,
    'copy',
    all.notLegendary,
    all.keywords,
    all.subtypes,
    ...(name ? [name] : []),
  ].join(':');
  return define({ ...raw, id: newId, copyOf: { id: original, changes: all } });
}

/** Tokens with the same stats share a definition. */
export function tokenId({ name, power, toughness, colors, keywords }: TokenSpec): string {
  return `tok:${name}:${power ?? ''}/${toughness ?? ''}:${colors.join('')}:${keywords.join('+')}`;
}

export function defineToken(spec: TokenSpec): CardDef {
  const keywords = spec.keywords.join(', ');
  const asText = (size?: number) => (size === undefined ? undefined : String(size));
  return define({
    id: tokenId(spec),
    name: spec.name,
    token: true,
    layout: 'token',
    cmc: 0,
    mana_cost: '',
    colors: spec.colors,
    color_identity: spec.colors,
    type_line: `${spec.types.join(' ')} — ${spec.subtypes.join(' ')}`,
    oracle_text: spec.text ?? keywords.replace(/^./, (letter) => letter.toUpperCase()),
    power: asText(spec.power),
    toughness: asText(spec.toughness),
  });
}
