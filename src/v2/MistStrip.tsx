import { useLayoutEffect, useRef } from 'react';
import type { ReactNode, RefObject } from 'react';
import type { Covered } from '@/world/framing';

/** Padding of .strip in index.css. */
const ROOM_ABOVE_PX = 16;

/** Reports what an element takes from the picture, and null once it is gone. */
export function useCovered(box: RefObject<HTMLElement | null>, sheet: boolean, onCover: ((covered: Covered | null) => void) | undefined): void {
  const report = useRef(onCover);
  report.current = onCover;
  useLayoutEffect(() => {
    const el = box.current;
    const picture = el?.offsetParent;
    if (!el || !(picture instanceof HTMLElement)) return;
    const measure = () =>
      report.current?.({
        top: el.offsetTop + (sheet ? 0 : ROOM_ABOVE_PX), right: el.offsetLeft + el.offsetWidth, width: picture.clientWidth, height: picture.clientHeight, sheet,
      });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    observer.observe(picture);
    return () => {
      observer.disconnect();
      report.current?.(null);
    };
  }, [box, sheet]);
}

/**
 * Words above the bottom line. They stand on the mist that the shader draws, so the strip reports how high it
 * reaches and the mist follows. The still image has no shader: there, and only there, the strip is a plain sheet.
 */
export function MistStrip({ solid, label, onCover, children }: {
  solid: boolean;
  label: string;
  onCover?: (covered: Covered | null) => void;
  children: ReactNode;
}) {
  const box = useRef<HTMLElement>(null);
  useCovered(box, solid, onCover);
  return (
    <section ref={box} aria-label={label} className={solid ? 'surface live' : 'strip'} data-solid={solid || undefined}>
      {children}
    </section>
  );
}
