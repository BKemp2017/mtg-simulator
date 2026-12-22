// The window used for anything that opens over the page.
import type { ReactNode } from 'react';

interface DialogProps {
  /** Read out by screen readers. */
  label: string;
  close: () => void;
  wide?: boolean;
  children: ReactNode;
}

/** A sheet over the page. Clicking outside it closes it. */
export const Dialog = ({ label, close, wide, children }: DialogProps) => (
  <div className="modal" onClick={close}>
    <div
      className={wide ? 'sheet wide' : 'sheet'}
      role="dialog"
      aria-label={label}
      onClick={(event) => event.stopPropagation()}
    >
      {children}
    </div>
  </div>
);
