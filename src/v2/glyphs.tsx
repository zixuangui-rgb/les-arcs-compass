/** The few marks the font does not have. Drawn in the colour of the text around them. */

export const CaretDown = ({ up = false }: { up?: boolean }) => (
  <svg width="10" height="6" viewBox="0 0 10 6" aria-hidden="true" className="ml-2 flex-none">
    <path d={up ? 'M0 6 5 0l5 6Z' : 'M0 0h10L5 6Z'} fill="currentColor" />
  </svg>
);

/** `paper`: on terrain the mark needs the same edge as the word beside it. */
export const Arrow = ({ dir, paper = false }: { dir: 'left' | 'right'; paper?: boolean }) => {
  const d = dir === 'right' ? 'M2 7h13M10 2l5 5-5 5' : 'M16 7H3M8 2 3 7l5 5';
  return (
    <svg width="18" height="14" viewBox="0 0 18 14" fill="none" aria-hidden="true" className="flex-none overflow-visible">
      {paper && <path d={d} stroke="var(--color-snow)" strokeWidth="4.5" strokeLinejoin="round" opacity="0.85" />}
      <path d={d} stroke="currentColor" strokeWidth="1.6" />
    </svg>
  );
};

/** One long tick for where the picture is, short ones for the rest. */
export const Ticks = ({ count, active }: { count: number; active: number }) => {
  let x = 0;
  const marks = Array.from({ length: count }, (_, i) => {
    const width = i === active ? 12 : 4;
    const mark = <rect key={i} x={x} y="0" width={width} height="2" fill="currentColor" />;
    x += width + 5;
    return mark;
  });
  return (
    <svg width={x - 5} height="2" aria-hidden="true" className="ml-3 flex-none">
      {marks}
    </svg>
  );
};

/** The two bands as they lie on the snow: a solid one, and two edges with snow between them. */
export const Swatch = ({ squad }: { squad: 'A' | 'B' }) => (
  <svg width="20" height="6" viewBox="0 0 20 6" aria-hidden="true" className="flex-none">
    {squad === 'A' ? (
      <rect y="0.5" width="20" height="5" fill="var(--color-squad-a)" />
    ) : (
      <path d="M0 1h20M0 5h20" stroke="var(--color-squad-b)" strokeWidth="2" />
    )}
  </svg>
);
