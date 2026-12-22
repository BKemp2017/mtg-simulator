// Small choices remembered in this browser.
export type Coaching = 'full' | 'nudge' | 'off';
export const COACHING: { id: Coaching; name: string }[] = [
  { id: 'full', name: 'Full: tips, hints and answers' },
  { id: 'nudge', name: 'Nudges only: clues, no answers' },
  { id: 'off', name: 'Off: play on your own' },
];
export function getPref<T extends string>(k: string, ok: readonly T[], fallback: T): T {
  try {
    const v = localStorage.getItem(`commander-trainer.${k}`) as T;
    return ok.includes(v) ? v : fallback;
  } catch {
    return fallback;
  }
}
export function setPref(k: string, v: string) {
  try {
    localStorage.setItem(`commander-trainer.${k}`, v);
  } catch {
    /* private window */
  }
}
export const getCoaching = () => getPref<Coaching>('coaching', ['full', 'nudge', 'off'], 'full');
