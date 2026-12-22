// The parts that the card menu and the player menu share.
import type { ReactNode } from 'react';
import { useLayoutEffect, useRef, useState } from 'react';
import type { HandChange } from '../../engine/game.ts';
import { classes, useTable } from './TableContext.ts';

const MARGIN = 8;

interface MenuProps {
  x: number;
  y: number;
  /** Leaves room for a picture of the card. Phones only. */
  withCard?: boolean;
  children: ReactNode;
}

/** Opens where you clicked, but never off the edge of the screen. Phones get a fixed sheet instead. */
export function Menu({ x, y, withCard, children }: MenuProps) {
  const { phone } = useTable();
  const menu = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: x, top: y });
  // No dependencies, because the menu's size changes with what's in it.
  useLayoutEffect(() => {
    const { width, height } = menu.current!.getBoundingClientRect();
    const left = Math.max(MARGIN, Math.min(x, innerWidth - width - MARGIN));
    const top = Math.max(MARGIN, Math.min(y, innerHeight - height - MARGIN));
    if (left !== position.left || top !== position.top) setPosition({ left, top });
  });
  return (
    <div
      className={classes('menu', phone && withCard && 'withcard')}
      ref={menu}
      style={phone ? undefined : position}
      onClick={(event) => event.stopPropagation()}
    >
      {children}
    </div>
  );
}

/** A menu item that changes the game directly, without checking the rules. */
export function ByHand({ children, ...change }: HandChange & { children: ReactNode }) {
  const { changeByHand } = useTable();
  return <button onClick={() => changeByHand(change as HandChange)}>{children}</button>;
}
