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

/** The name on the sign, as large as it fits on one line. Never cut, never wrapped. */
export function FitName({ children }: { children: string }) {
  const box = useRef<HTMLSpanElement>(null);
  // A first guess for the first frame; the measurement below has the last word.
  const [compact, setCompact] = useState(children.length > 13);
  useLayoutEffect(() => {
    const el = box.current;
    const room = el?.parentElement;
    if (!el || !room) return;
    const measure = () => {
      el.classList.replace('text-compact', 'text-title');
      const fits = el.scrollWidth <= room.clientWidth;
      if (!fits) el.classList.replace('text-title', 'text-compact');
      setCompact(!fits);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(room);
    return () => observer.disconnect();
  }, [children]);
  return (
    <span ref={box} className={`inline-block whitespace-nowrap ${compact ? 'text-compact' : 'text-title'}`}>
      {children}
    </span>
  );
}
