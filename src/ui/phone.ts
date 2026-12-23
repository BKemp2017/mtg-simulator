// Decides whether to use the phone layout.
import { useSyncExternalStore } from 'react';

// Touch screens that are small in either direction. A computer, even with a small window, never matches.
const smallTouchScreen = matchMedia(
  '(pointer: coarse) and (max-height: 600px), (pointer: coarse) and (max-width: 600px)',
);
const subscribe = (onChange: () => void) => {
  smallTouchScreen.addEventListener('change', onChange);
  return () => smallTouchScreen.removeEventListener('change', onChange);
};
export const isPhone = () => smallTouchScreen.matches;
export const usePhone = () => useSyncExternalStore(subscribe, () => smallTouchScreen.matches);
