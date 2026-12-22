// Keyboard shortcuts for the table.
import { useEffect, useRef } from 'react';

interface Shortcuts {
  escape: () => void;
  undo: () => void;
  hint: () => void;
  /** Presses the main button, if there is one. */
  confirm?: () => void;
}

export function useKeyboard(shortcuts: Shortcuts) {
  const latest = useRef(shortcuts);
  useEffect(() => {
    latest.current = shortcuts;
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const { escape, undo, hint, confirm } = latest.current;
      const target = event.target as HTMLElement;
      if (target.closest('input,textarea,select')) return;
      const withControl = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      if (key === 'escape') escape();
      else if (key === 'h' && !withControl) hint();
      else if (key === 'z' && withControl) {
        event.preventDefault();
        undo();
      } else if (key === ' ' && confirm && !target.closest('button')) {
        event.preventDefault();
        confirm();
      }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);
}
