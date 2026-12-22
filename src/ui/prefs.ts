// Small choices remembered in this browser.
export type Coaching = 'full' | 'nudge' | 'off';
export const COACHING: { id: Coaching; name: string }[] = [
  { id: 'full', name: 'Full: tips, hints and answers' },
  { id: 'nudge', name: 'Nudges only: clues, no answers' },
  { id: 'off', name: 'Off: play on your own' },
];

const keyFor = (name: string) => `commander-trainer.${name}`;

/** Private windows can refuse storage. The app works without it, so every read and write is safe. */
export function readStored(name: string): string | null {
  try {
    return localStorage.getItem(keyFor(name));
  } catch {
    return null;
  }
}
/** Returns false if it couldn't be saved. */
export function store(name: string, value: string): boolean {
  try {
    localStorage.setItem(keyFor(name), value);
    return true;
  } catch {
    return false;
  }
}
export function forget(name: string) {
  try {
    localStorage.removeItem(keyFor(name));
  } catch {
    // nothing was saved
  }
}

/** A saved choice, or the fallback if there isn't one or it's no longer an option. */
export function getPref<T extends string>(name: string, allowed: readonly T[], fallback: T): T {
  const saved = readStored(name) as T;
  return allowed.includes(saved) ? saved : fallback;
}
export const setPref = store;
export const getCoaching = () => getPref<Coaching>('coaching', ['full', 'nudge', 'off'], 'full');
