/**
 * The stock Tailwind scales are switched off in src/index.css, so using one renders nothing and reports
 * nothing. This does. What is allowed, and why: docs/v2/03-art-direction-and-ui-minimalism.md.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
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
  { what: 'shadow, pill or blur', pattern: /(?<![\w-])(?:shadow(?:-(?!\[?none)[\w[]+)?|drop-shadow[\w-]*|rounded-full|blur(?:-\w+)?)(?=["'\s`])(?!['"]?\s*:)/ },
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
    '"p-2 shadow-md"',
    '"rounded-full"',
    "import { X } from 'lucide-react';",
  ])('catches %s', (source) => {
    expect(violations(source)).toHaveLength(1);
  });

  it.each([
    'bg-ink/40',
    'text-note/4.5',
    'text-alabaster',
    'bg-piste-red',
    'text-piste-black',
    'var(--color-piste-blue)',
    'border-ink',
    'font-black',
  ])('allows %s', (source) => {
    expect(violations(source)).toEqual([]);
  });

  const css = readFileSync(`${SRC}index.css`, 'utf8');
  const tokens = (scale: string) => Object.fromEntries([...css.matchAll(new RegExp(`--${scale}-([\\w-]+?): ([^;*]+);`, 'g'))].map((m) => [m[1]!, m[2]!]));

  it('keeps the stock scales closed in index.css', () => {
    for (const scale of ['color', 'text', 'blur', 'shadow', 'radius']) expect(css).toContain(`--${scale}-*: initial;`);
  });

  it('has the v2 palette and nothing beside it', () => {
    expect(tokens('color')).toEqual({
      ink: '#121c26', 'ink-2': '#2a3b4d', alabaster: '#f7f5f0', sky: '#6e95c2', horizon: '#dce7f2', snow: '#fbf5e8', ochre: '#c86d3b',
      'piste-blue': '#1459b3', 'piste-green': '#1b7a43', 'piste-red': '#b3262b', 'piste-black': '#1c232b', 'squad-a': '#1a4d3e', 'squad-b': '#b54524',
    });
  });

  it('has four sizes and two smaller ones for long names, in rem so that the system text size counts', () => {
    const px = Object.fromEntries(Object.entries(tokens('text')).map(([name, value]) => [name, parseFloat(value) * (value.endsWith('rem') ? 16 : NaN)]));
    expect(px).toEqual({
      display: 52, 'display--line-height': 54, title: 40, 'title--line-height': 44, compact: 28, 'compact--line-height': 32, tight: 22, 'tight--line-height': 26,
      body: 17, 'body--line-height': 24, note: 13, 'note--line-height': 18,
    });
    // 3 : 1 between what is read at arm's length and what is read twice.
    expect(px.title! / px.note!).toBeGreaterThan(3);
    expect(px.display! / px.body!).toBeGreaterThan(3);
  });

  it('draws no blur, no drop shadow and no frame', () => {
    const rules = css.replace(/\/\*[\s\S]*?\*\//g, '');
    expect(rules).not.toMatch(/backdrop-filter|filter:|blur\(|text-shadow/);
    // The one box-shadow is the inner half of the focus ring: no offset and no blur.
    expect([...rules.matchAll(/box-shadow: ([^;]+);/g)].map((m) => m[1])).toEqual(['0 0 0 2px var(--color-ink)']);
    expect([...rules.matchAll(/border-radius: ([^;]+);/g)].map((m) => m[1])).toEqual(['20px 20px 0 0', '0']);
    expect(rules).not.toMatch(/animation:[^;]*infinite/);
  });

  it('leaves the finger both ways in a strip, and cuts nothing off beside it', () => {
    const rules = css.replace(/\/\*[\s\S]*?\*\//g, '');
    const rule = (name: string) => [...rules.matchAll(new RegExp(`\\n  \\${name} \\{([^}]*)\\}`, 'g'))].map((m) => m[1]).join('');
    expect(rule('.strip')).toMatch(/overflow-x: hidden;[\s\S]*touch-action: pan-x pan-y;/);
    expect(rule('.footnote')).toContain('bottom: max(calc(var(--row) - 29px), 10px);');
    expect(css).toContain('--above-row: calc(var(--row) + 34px);');
    // The static SOS of index.html stands on the same line as the one of the app.
    const row = /--row: max\([^;]+;/.exec(css)![0];
    expect(readFileSync(`${SRC}../index.html`, 'utf8')).toContain(row);
    expect(css).toMatch(/\.surface:not\(\.surface-full\) \{\s*width: 460px;/);
  });

  it('knows every colour and size that a component asks for', () => {
    const known = new Set([...Object.keys(tokens('color')), ...Object.keys(tokens('text')), 'left', 'right', 'center', 'transparent', '0', 't']);
    const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.tsx'));
    const used = files.flatMap((f) => [...readFileSync(SRC + f, 'utf8').matchAll(/(?<![\w-])(?:text|bg|border)-([a-z0-9][\w-]*)(?=["'\s`])/g)].map((m) => `${f}: ${m[1]}`));
    expect(used.length).toBeGreaterThan(40);
    expect(used.filter((u) => !known.has(u.split(': ')[1]!))).toEqual([]);
  });

  it('loads its fonts before the app, and holds their place until then', () => {
    const html = readFileSync(`${SRC}../index.html`, 'utf8');
    for (const weight of [400, 700]) expect(html).toContain(`url('/fonts/b612-${weight}-latin.woff2')`);
    for (const rule of ["font-family: 'B612 Fallback'", 'size-adjust: 108%', 'ascent-override: 90%', 'descent-override: 24%']) expect(html).toContain(rule);
    expect(css).not.toMatch(/@font-face\s*\{/);
    expect(css).toMatch(/--font-sans: "B612", "B612 Fallback",/);
  });
});

describe('the words', () => {
  // docs/v2/03 section 5.2, the column of what must never come back.
  const BUTLER = [
    '鞋脱掉', '晚饭见', '从容', '余量很小', '省力', '稳妥', '没关系', '改天早点', '太阳位', '滑得快的', '岔口：', '不要顺势', '跟着人群', '停下来就对了',
    '对吗', '有点难', '别担心', '陪你', '我们', '放心', '别怕', '轻松', '求助与锦囊', '小队汇合',
  ];
  const files = ['v2', 'copy'].flatMap((dir) => readdirSync(`${SRC}${dir}`).map((f) => `${dir}/${f}`));

  it('contain no butler, no exclamation and no promise of safety', () => {
    expect(files.length).toBeGreaterThan(20);
    for (const file of files) {
      const source = readFileSync(SRC + file, 'utf8').replace(/\/\*[\s\S]*?\*\/|(?<!:)\/\/.*$/gm, '');
      expect(BUTLER.filter((phrase) => source.includes(phrase)), file).toEqual([]);
      expect(source, file).not.toMatch(/[！…]|安全|\p{Extended_Pictographic}(?<!©)/u);
    }
  });

  it('never come from the engine: its sentences have another voice and name traps', () => {
    for (const file of files) expect(readFileSync(SRC + file, 'utf8'), file).not.toMatch(/\.(?:headline|summary|hazards)\b|(?:failure|match|gps|suggestion)\??\.(?:message|text)\b|junction\w*\??\.text\b/);
  });
});

describe('three', () => {
  it('is out of reach of everything that is loaded at the start', () => {
    const ROOT = fileURLToPath(new URL('../', import.meta.url));
    const reach = (entry: string) => {
      const seen = new Set([entry]);
      const packages = new Set<string>();
      for (const file of seen) {
        for (const [, path] of readFileSync(ROOT + file, 'utf8').matchAll(/^(?:import|export)\s(?!type\b)(?:[^;'"=]*?\sfrom\s)?['"]([^'"]+)['"]/gm)) {
          if (!/^(?:@\/|\.)/.test(path!)) {
            packages.add(path!);
            continue;
          }
          const base = path!.startsWith('@/') ? `src/${path!.slice(2)}` : fileURLToPath(new URL(path!, `file://${ROOT}${file}`)).slice(ROOT.length);
          const found = ['', '.ts', '.tsx'].map((end) => base + end).find((p) => /\.\w+$/.test(p) && existsSync(ROOT + p));
          if (found === undefined) throw new Error(`${file}: ${path}`);
          if (/\.tsx?$/.test(found)) seen.add(found);
        }
      }
      return { files: [...seen], packages: [...packages].sort() };
    };
    for (const entry of ['src/main.tsx', 'src/v2/StillStage.tsx', 'src/v2/useStage.ts', 'src/sos/main.tsx']) {
      const { files, packages } = reach(entry);
      expect(packages.filter((p) => !p.startsWith('react')), entry).toEqual([]);
      expect(files.filter((f) => /AlpineStage|AlpineWorld|lines\.ts|shaders|terrain\.ts/.test(f)), entry).toEqual([]);
    }
    expect(reach('src/v2/AlpineStage.tsx').packages).toContain('three');
    expect(readFileSync(`${SRC}App.tsx`, 'utf8')).toContain("lazy(() => import('./v2/AlpineStage'))");
  });
});
