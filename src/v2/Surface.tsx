import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import type { Covered } from '@/world/framing';
import { useCovered } from './MistStrip';

/** The one opaque sheet. A tap beside it puts it away, so it has no cross and no handle. */
export function Surface({ title, full = false, onCover, children }: {
  title: string;
  full?: boolean;
  onCover?: (covered: Covered | null) => void;
  children: ReactNode;
}) {
  const box = useRef<HTMLElement>(null);
  useCovered(box, true, onCover);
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
