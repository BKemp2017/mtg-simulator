// Hides the browser's bars on a phone. They'd take up more than a third of the screen.
import { useSyncExternalStore } from 'react';

const isFull = matchMedia('(display-mode: fullscreen)');
const subscribe = (onChange: () => void) => {
  isFull.addEventListener('change', onChange);
  return () => isFull.removeEventListener('change', onChange);
};

/** Browsers only allow this right after a tap. iPhones don't allow it at all. */
export function goFullscreen() {
  if (isFull.matches || !document.fullscreenEnabled) return;
  document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => {
    // it still works with the bars showing
  });
}

/** Is there anything to gain from a "Full screen" button? Not in the home screen app, for example. */
export const useCanGoFullscreen = () =>
  useSyncExternalStore(subscribe, () => document.fullscreenEnabled && !isFull.matches);
