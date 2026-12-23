// Where card images come from. Tokens have to be looked up first, because their ids are our own.
import { getDef } from '../engine/cards.ts';
import type { CardDef } from '../engine/types.ts';
import { fetchToken } from './cardServer.ts';

const isOurToken = (id: string) => id.startsWith('tok:');

/** Null while there's no image to show. */
export function imageUrl(card: CardDef, face = 0, size: 'normal' | 'large' = 'normal'): string | null {
  if (card.token && isOurToken(card.id)) {
    const imageId = tokenImages.get(card.id);
    return imageId ? `/img/${size}/${imageId}-front.jpg` : null;
  }
  const side = face && card.raw.hasBackImage ? 'back' : 'front';
  return `/img/${size}/${card.raw.copyOf?.id ?? card.id}-${side}.jpg`;
}

const tokenImages = new Map<string, string>();
const requested = new Set<string>();
const listeners = new Set<() => void>();

/** For useSyncExternalStore, so cards redraw when their token art arrives. */
export const onTokenImages = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
export const tokenImageCount = () => tokenImages.size;

/** Looks for art that matches the token's name, size, colors and keywords. */
export async function wantTokenImage(id: string) {
  if (!isOurToken(id) || requested.has(id)) return;
  requested.add(id);
  const { name, faces } = getDef(id);
  const { power, toughness, colors, types, script } = faces[0];
  const asText = (size?: number) => (size === undefined ? '' : String(size));
  try {
    const card = await fetchToken({
      name,
      p: asText(power),
      t: asText(toughness),
      colors: colors.join(''),
      kw: types.includes('Creature') ? script.keywords.join(',') : '',
    });
    if (!card) return;
    tokenImages.set(id, card.id);
    listeners.forEach((listener) => listener());
  } catch {
    requested.delete(id); // try again next time it's on screen
  }
}
