import { useLayoutEffect, useRef, useState } from 'react';

/** 3 226 m. The gaps are space, not characters; a screen reader hears one number. */
export function Elevation({ metres }: { metres: number }) {
  const digits = String(Math.round(metres));
  return (
    <span role="text" aria-label={`${digits} 米`}>
      {digits.slice(0, -3)}
      <span className={digits.length > 3 ? 'gap' : undefined}>{digits.slice(-3)}</span>
      <span className="gap">m</span>
    </span>
  );
}

const FIT = ['text-title', 'text-compact', 'text-tight'] as const;

/**
 * The name on the sign, as large as it fits on one line: 40, 28 or 22px. What is still too long at 22px takes a second
 * line, whole. Never cut.
 */
export function FitName({ children }: { children: string }) {
  const box = useRef<HTMLSpanElement>(null);
  // A first guess for the first frame; the measurement below has the last word.
  const [fit, setFit] = useState<{ size: (typeof FIT)[number]; wrap: boolean }>({ size: children.length > 24 ? FIT[2] : children.length > 13 ? FIT[1] : FIT[0], wrap: false });
  useLayoutEffect(() => {
    const el = box.current;
    const room = el?.parentElement;
    if (!el || !room) return;
    let open = true;
    const measure = () => {
      if (!open) return;
      const before = el.className;
      const fits = (size: string) => {
        el.className = `inline-block whitespace-nowrap ${size}`;
        return el.offsetWidth <= room.clientWidth;
      };
      const size = FIT.find(fits);
      el.className = before;
      setFit((old) => (old.size === (size ?? FIT[2]) && old.wrap === !size ? old : { size: size ?? FIT[2], wrap: !size }));
    };
    measure();
    // The names are wider in B612 than in the font that holds its place.
    void document.fonts?.ready.then(measure);
    const observer = new ResizeObserver(measure);
    observer.observe(room);
    return () => {
      open = false;
      observer.disconnect();
    };
  }, [children]);
  return (
    <span ref={box} className={`inline-block ${fit.wrap ? 'max-w-full' : 'whitespace-nowrap'} ${fit.size}`}>
      {children}
    </span>
  );
}
