import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';

/** The one opaque sheet. A tap beside it puts it away, so it has no cross and no handle. */
export function Surface({ title, full = false, children }: { title: string; full?: boolean; children: ReactNode }) {
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    const before = document.activeElement;
    box.current?.focus({ preventScroll: true });
    return () => {
      if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true });
    };
  }, []);
  return (
    <section ref={box} tabIndex={-1} role="dialog" aria-label={title} data-solid className={`surface live outline-none ${full ? 'surface-full' : ''}`}>
      {children}
    </section>
  );
}
