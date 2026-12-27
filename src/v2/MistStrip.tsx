import { useLayoutEffect, useRef } from 'react';
import type { ReactNode } from 'react';

/** Padding of .strip in index.css. */
const ROOM_ABOVE_PX = 16;

/**
 * Words above the bottom line. They stand on the mist that the shader draws, so the strip reports how high it
 * reaches and the mist follows. The still image has no shader: there, and only there, the strip is a plain sheet.
 */
export function MistStrip({ solid, label, onTop, children }: {
  solid: boolean;
  label: string;
  /** Top edge of the words in CSS px from the top of the picture; null once they are gone. */
  onTop?: (top: number | null) => void;
  children: ReactNode;
}) {
  const box = useRef<HTMLElement>(null);
  const report = useRef(onTop);
  report.current = onTop;
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => report.current?.(el.offsetTop + ROOM_ABOVE_PX);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    if (el.offsetParent) observer.observe(el.offsetParent);
    return () => {
      observer.disconnect();
      report.current?.(null);
    };
  }, []);
  return (
    <section ref={box} aria-label={label} className={solid ? 'surface live' : 'strip'} data-solid={solid || undefined}>
      {children}
    </section>
  );
}
