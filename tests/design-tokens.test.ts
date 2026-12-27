/**
 * The stock Tailwind scales are switched off in src/index.css, so using one renders nothing and reports
 * nothing. This does. The colours: docs/v3/01-v3-maplibre-architecture.md, 2.3.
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
  { what: 'shadow or blur', pattern: /(?<![\w-])(?:shadow(?:-(?!\[?none)[\w[]+)?|drop-shadow[\w-]*|blur(?:-\w+)?)(?=["'\s`])(?!['"]?\s*:)/ },
  { what: 'round corner', pattern: /(?<![\w-])rounded(?:-(?!none(?![\w-])|(?:[a-z]{1,2}-)?\[0(?:px)?\])[\w[\].%-]+)?(?=["'\s`])/ },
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
    for (const file of ['App.tsx', 'main.tsx', 'map/SkiMap3D.tsx', 'map/MapControls.tsx', 'map/FeaturePopover.tsx', 'sidebar/DestinationSidebar.tsx', 'sidebar/RouteSteps.tsx']) expect(files).toContain(file);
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
    '"rounded"',
    '"p-2 rounded-[4px]"',
    '"rounded-t-md p-2"',
    '"hover:rounded-lg"',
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
    '"rounded-none"',
    '"rounded-[0px]"',
    '"grounded"',
  ])('allows %s', (source) => {
    expect(violations(source)).toEqual([]);
  });

  const css = readFileSync(`${SRC}index.css`, 'utf8');
  const tokens = (scale: string) => Object.fromEntries([...css.matchAll(new RegExp(`--${scale}-([\\w-]+?): ([^;*]+);`, 'g'))].map((m) => [m[1]!, m[2]!]));

  it('keeps the stock scales closed in index.css', () => {
    for (const scale of ['color', 'text', 'blur', 'shadow', 'radius']) expect(css).toContain(`--${scale}-*: initial;`);
  });

  it('has the v3 palette and nothing beside it', () => {
    expect(tokens('color')).toEqual({
      ink: '#121c26', 'ink-2': '#2a3b4d', alabaster: '#f7f5f0', snow: '#eef4fa', hairline: 'rgba(18, 28, 38, 0.16)', ochre: '#c86d3b',
      'piste-green': '#1e9e57', 'piste-blue': '#1b66c9', 'piste-red': '#d92b2b', 'piste-black': '#17191c', 'piste-natur': '#8a5a00', 'piste-unknown': '#6e7580',
    });
    // The placeholder, the page and the ground of the map are one snow: nothing flashes when the map arrives.
    expect(readFileSync(`${SRC}map/skiStyle.ts`, 'utf8')).toContain("'background-color': '#EEF4FA'");
  });

  it('has three sizes, in rem so that the system text size counts', () => {
    const px = Object.fromEntries(Object.entries(tokens('text')).map(([name, value]) => [name, parseFloat(value) * (value.endsWith('rem') ? 16 : NaN)]));
    expect(px).toEqual({ tight: 22, 'tight--line-height': 26, body: 17, 'body--line-height': 24, note: 13, 'note--line-height': 18 });
  });

  it('draws no blur, no drop shadow and no frame', () => {
    const rules = css.replace(/\/\*[\s\S]*?\*\//g, '');
    expect(rules).not.toMatch(/backdrop-filter|filter:|blur\(|text-shadow/);
    // The one box-shadow is the inner half of the focus ring: no offset and no blur.
    expect([...rules.matchAll(/box-shadow: ([^;]+);/g)].map((m) => m[1])).toEqual(['0 0 0 2px var(--color-ink)']);
    expect([...rules.matchAll(/border-radius: ([^;]+);/g)].map((m) => m[1])).toEqual(['0', '0', '0']);
    expect(rules).not.toMatch(/animation:[^;]*infinite/);
  });

  it('leaves every finger on the map to the map, and up and down in the drawer to its list', () => {
    const rule = (name: string) => new RegExp(`\\n  \\${name} \\{([^}]*)\\}`).exec(css)![1]!;
    expect(rule('.map-root')).toMatch(/overscroll-behavior: none;\s*touch-action: none;/);
    expect(rule('.sidebar-body')).toContain('touch-action: pan-y;');
    expect(rule('.map-loading')).toContain('background: var(--color-snow);');
  });

  it('stacks SOS over the map and under the open drawer', () => {
    const level = (source: string, selector: string) => Number(new RegExp(`${selector} \\{[^}]*?z-index: (\\d+);`).exec(source)![1]);
    const sos = level(readFileSync(`${SRC}../index.html`, 'utf8'), '#static-sos-link');
    expect(/\n  \.map-root \{([^}]*)\}/.exec(css)![1]).not.toContain('z-index');
    expect(sos).toBeGreaterThan(0);
    expect(level(css, '\\.sidebar-drawer')).toBeGreaterThan(sos);
    expect(level(css, '\\.sidebar-aside')).toBeGreaterThan(sos);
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
    expect(html).not.toMatch(/stills-v2|terrain-v2/);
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
  const files = ['App.tsx', 'main.tsx', ...['map', 'sidebar', 'copy', 'routing'].flatMap((dir) => readdirSync(`${SRC}${dir}`).map((f) => `${dir}/${f}`))];
  // routeCopy.ts has to name the two signs it takes out of the engine's sentences.
  const words = (file: string) =>
    readFileSync(SRC + file, 'utf8').replace(/\/\*[\s\S]*?\*\/|(?<!:)\/\/.*$/gm, '').replace("replaceAll('！', '。').replaceAll('…', '')", '');

  it('contain no butler, no exclamation and no promise of safety', () => {
    expect(files.length).toBeGreaterThan(20);
    for (const file of files) {
      expect(BUTLER.filter((phrase) => words(file).includes(phrase)), file).toEqual([]);
      expect(words(file), file).not.toMatch(/[！…]|安全|\p{Extended_Pictographic}(?<!©)/u);
    }
  });

  it('never come from the engine, except through routeCopy: its sentences have another voice and name traps', () => {
    for (const file of files.filter((f) => f !== 'routing/routeCopy.ts')) {
      // A join is recognised by having no hazard at all. That reads none of them.
      const source = words(file).replace('s.hazards.length === 0', '');
      expect(source, file).not.toMatch(/\.(?:headline|summary|hazards)\b|(?:failure|match|gps|suggestion)\??\.(?:message|text)\b|junction\w*\??\.text\b/);
    }
  });
});

describe('maplibre-gl', () => {
  const ROOT = fileURLToPath(new URL('../', import.meta.url));
  /** Everything an entry loads before anybody asks for more. Dynamic imports are left out, and that is the point. */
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

  it('is out of reach of the first screen and of the rescue page', () => {
    for (const entry of ['src/main.tsx', 'src/sos/main.tsx']) {
      const { files, packages } = reach(entry);
      expect(packages.filter((p) => !p.startsWith('react')), entry).toEqual([]);
      expect(files.filter((f) => /SkiMap3D|MapControls|demProtocol|skiStyle|skiSprites/.test(f)), entry).toEqual([]);
    }
    expect(reach('src/main.tsx').files).toContain('src/App.tsx');
    expect(reach('src/map/SkiMap3D.tsx').packages).toContain('maplibre-gl');
    expect(readFileSync(`${SRC}App.tsx`, 'utf8')).toContain("lazy(() => import('./map/SkiMap3D'))");
    expect(readFileSync(`${SRC}sos/main.tsx`, 'utf8')).not.toMatch(/maplibre|import\s*\(/);
  });
});
