import { useSyncExternalStore } from 'react';

// Touch screens that are small in either direction. A computer, even with a small window, never matches.
const q = matchMedia('(pointer: coarse) and (max-height: 600px), (pointer: coarse) and (max-width: 600px)');
const sub = (f: () => void) => {
  q.addEventListener('change', f);
  return () => q.removeEventListener('change', f);
};
export const usePhone = () => useSyncExternalStore(sub, () => q.matches);
