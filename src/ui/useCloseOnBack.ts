// On a phone, Back closes what's open before it leaves the screen. Not every browser can do this.
import { useEffect, useRef } from 'react';
import { usePhone } from './phone.ts';

interface CloseWatcher {
  onclose: (() => void) | null;
  destroy: () => void;
}
declare global {
  interface Window {
    CloseWatcher?: new () => CloseWatcher;
  }
}

export function useCloseOnBack(isOpen: boolean, close: () => void) {
  const phone = usePhone();
  const latest = useRef(close);
  useEffect(() => {
    latest.current = close;
  });
  useEffect(() => {
    if (!isOpen || !phone || !window.CloseWatcher) return;
    const watcher = new window.CloseWatcher();
    watcher.onclose = () => latest.current();
    return () => watcher.destroy();
  }, [isOpen, phone]);
}
