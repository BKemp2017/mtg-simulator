// Remembers which screens you came through, so the Back buttons, the browser's own and a phone's Back
// gesture all do the same thing.
import { useEffect, useRef, useState } from 'react';

export function useScreens<Screen>(first: Screen) {
  const [screens, setScreens] = useState([first]);
  /** How far into the browser's history this page started. More than 0 after a reload. */
  const start = useRef(0);
  useEffect(() => {
    const depthOf = (state: unknown) => (state as { depth?: number } | null)?.depth ?? 0;
    start.current = depthOf(history.state);
    const onBack = (event: PopStateEvent) => {
      const depth = Math.max(0, depthOf(event.state) - start.current);
      setScreens((screens) => screens.slice(0, depth + 1));
    };
    addEventListener('popstate', onBack);
    return () => removeEventListener('popstate', onBack);
  }, []);

  const depth = screens.length - 1;
  return {
    screen: screens[depth],
    previous: screens[depth - 1] as Screen | undefined,
    open: (screen: Screen) => {
      history.pushState({ depth: start.current + depth + 1 }, '');
      setScreens([...screens, screen]);
    },
    /** Opens a screen in place of this one, so Back skips this one. */
    replace: (screen: Screen) => setScreens([...screens.slice(0, -1), screen]),
    back: () => history.back(),
    home: () => {
      if (depth > 0) history.go(-depth);
    },
  };
}
