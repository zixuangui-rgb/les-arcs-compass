/**
 * The stock Tailwind palette, type scale and blurs are switched off in
 * src/index.css, so using one renders nothing and reports nothing. This does.
 * Allowed tokens: docs/04-design-system.md, 速查卡.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));

const FAMILIES =
  'slate|gray|zinc|neutral|stone|mauve|olive|mist|taupe|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose';
const PREFIXES =
  'bg|text|border(?:-[trblxyse])?|ring(?:-offset)?|inset-ring|outline|divide|fill|stroke|from|via|to|decoration|accent|caret|placeholder|(?:inset-|drop-|text-)?shadow';

const BANNED: { what: string; pattern: RegExp }[] = [
  {
    what: 'default Tailwind color',
    pattern: new RegExp(`(?<![\\w-])(?:${PREFIXES})-(?:(?:${FAMILIES})-(?:50|[1-9]00|950)|black)(?![\\w-])`),
  },
  { what: 'default Tailwind text size', pattern: /(?<![\w-])text-(?:xs|sm|base|lg|[2-9]?xl)(?![\w-])/ },
  { what: 'backdrop-blur', pattern: /backdrop-blur/ },
  { what: 'lucide-react import', pattern: /(?:from|import|require)\s*\(?\s*['"]lucide-react/ },
];

function violations(source: string, file = 'inline'): string[] {
  return source.split('\n').flatMap((line, index) =>
    BANNED.flatMap(({ what, pattern }) => {
      const hit = pattern.exec(line);
      return hit ? [`${file}:${index + 1} ${what}: ${hit[0]}`] : [];
    }),
  );
}

describe('design tokens', () => {
  it('no component uses a banned class or icon library', () => {
    const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.tsx'));
    expect(files.length).toBeGreaterThan(0);
    expect(files.flatMap((f) => violations(readFileSync(SRC + f, 'utf8'), `src/${f}`))).toEqual([]);
  });

  it.each([
    'bg-gray-100',
    'text-slate-500',
    'hover:bg-red-600/40',
    'border-t-zinc-200',
    'bg-black',
    'bg-black/40',
    'text-sm/5',
    'text-2xl',
    'backdrop-blur-md',
    "import { X } from 'lucide-react';",
  ])('catches %s', (source) => {
    expect(violations(source)).toHaveLength(1);
  });

  it.each([
    'bg-ink/40',
    'text-label/4.5',
    'text-white',
    'bg-piste-red',
    'text-piste-black',
    'var(--color-piste-blue)',
    'border-line-strong',
    'font-black',
  ])('allows %s', (source) => {
    expect(violations(source)).toEqual([]);
  });

  it('keeps the stock scales closed in index.css', () => {
    const css = readFileSync(`${SRC}index.css`, 'utf8');
    for (const scale of ['color', 'text', 'blur']) expect(css).toContain(`--${scale}-*: initial;`);
  });
});
