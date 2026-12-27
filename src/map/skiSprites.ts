/**
 * Every icon on the map, drawn here at twice its size. No sprite sheet: nothing to download, nothing to miss offline.
 * All arrows point to +X, which is the direction of the line: downhill on pistes, uphill on lifts.
 */
import type { Map as MapLibreMap } from 'maplibre-gl';

const RATIO = 2;
const WHITE = '#FFFFFF';
const INK = '#121C26';

export const ARROW_COLOR = {
  green: '#1E9E57', blue: '#1B66C9', red: '#D92B2B', black: '#17191C', natur: '#8A5A00', unknown: '#6E7580', route: INK,
} as const;

type Pen = CanvasRenderingContext2D;
type Path = readonly (readonly [number, number])[];
interface Sprite {
  /** In CSS pixels. */
  width: number;
  height: number;
  draw: (pen: Pen) => void;
}

function trace(pen: Pen, path: Path, close: boolean): void {
  pen.beginPath();
  path.forEach(([x, y], i) => (i === 0 ? pen.moveTo(x, y) : pen.lineTo(x, y)));
  if (close) pen.closePath();
}

/** Open strokes with a white casing. All casings first, so that none cuts into its neighbour. */
function strokes(pen: Pen, paths: readonly Path[], color: string, width: number, casing: number): void {
  pen.lineJoin = 'miter';
  pen.lineCap = 'square';
  for (const [style, lineWidth] of [[WHITE, width + 2 * casing], [color, width]] as const) {
    pen.strokeStyle = style;
    pen.lineWidth = lineWidth;
    for (const path of paths) {
      trace(pen, path, false);
      pen.stroke();
    }
  }
}

/** A solid shape with a white border around it. */
function solid(pen: Pen, path: Path, color: string, casing: number): void {
  pen.lineJoin = 'round';
  trace(pen, path, true);
  pen.strokeStyle = WHITE;
  pen.lineWidth = 2 * casing;
  pen.stroke();
  pen.fillStyle = color;
  pen.fill();
}

function disc(pen: Pen, centre: number, radius: number, color: string): void {
  pen.beginPath();
  pen.arc(centre, centre, radius, 0, 2 * Math.PI);
  pen.fillStyle = color;
  pen.fill();
}

const chevron = (x: number): Path => [[x, 4.5], [x + 4.5, 9], [x, 13.5]];
const single = (color: string): Sprite => ({ width: 18, height: 18, draw: (pen) => strokes(pen, [chevron(6.5)], color, 2.6, 2) });
/** Red and green look alike to one man in twelve. Two chevrons against one do not. */
const double = (color: string): Sprite => ({ width: 22, height: 18, draw: (pen) => strokes(pen, [chevron(5.5), chevron(11)], color, 2.4, 2) });
const head = (color: string): Sprite => ({
  width: 18, height: 18, draw: (pen) => solid(pen, [[4.5, 3.8], [14.5, 9], [4.5, 14.2], [7, 9]], color, 2),
});

const badge = (size: number, rim: string, fill: string): Sprite => ({
  width: size,
  height: size,
  draw: (pen) => {
    disc(pen, size / 2, size / 2 - 0.5, rim);
    disc(pen, size / 2, size / 2 - 2.5, fill);
  },
});

const SPRITES: Readonly<Record<string, Sprite>> = {
  'arrow-green': single(ARROW_COLOR.green),
  'arrow-blue': single(ARROW_COLOR.blue),
  'arrow-red': double(ARROW_COLOR.red),
  'arrow-black': head(ARROW_COLOR.black),
  'arrow-natur': single(ARROW_COLOR.natur),
  'arrow-unknown': single(ARROW_COLOR.unknown),
  'arrow-route': { width: 22, height: 22, draw: (pen) => strokes(pen, [[[8.5, 5.5], [14, 11], [8.5, 16.5]]], ARROW_COLOR.route, 3.4, 2.2) },
  // With a shaft, so that it is not taken for the double chevron of a red run.
  'arrow-lift': {
    width: 24, height: 16, draw: (pen) => strokes(pen, [[[4, 8], [18.5, 8]], [[14.5, 4], [18.5, 8], [14.5, 12]]], '#24313E', 2, 2),
  },
  'peak-tri': { width: 14, height: 14, draw: (pen) => solid(pen, [[7, 2.2], [12.3, 11.8], [1.7, 11.8]], '#1E2B38', 1.5) },
  // A chalet on a diamond.
  'ucpa-pin': {
    width: 20,
    height: 20,
    draw: (pen) => {
      solid(pen, [[10, 2], [18, 10], [10, 18], [2, 10]], '#C86D3B', 1.5);
      trace(pen, [[10, 5.6], [14, 9.4], [12.8, 9.4], [12.8, 13], [7.2, 13], [7.2, 9.4], [6, 9.4]], true);
      pen.fillStyle = WHITE;
      pen.fill();
    },
  },
  'station-dot': badge(10, WHITE, '#23303E'),
  // Start is a ring, the end a flag: told apart without colour.
  'pin-start': {
    width: 24,
    height: 24,
    draw: (pen) => {
      disc(pen, 12, 11.5, WHITE);
      disc(pen, 12, 9.5, INK);
      disc(pen, 12, 5, WHITE);
    },
  },
  'pin-end': {
    width: 26,
    height: 32,
    draw: (pen) => {
      solid(pen, [[3, 3], [23, 3], [23, 22], [17, 22], [13, 29], [9, 22], [3, 22]], INK, 2);
      trace(pen, [[9, 7], [18.5, 10.8], [10.8, 14.4], [10.8, 18.5], [9, 18.5]], true);
      pen.fillStyle = WHITE;
      pen.fill();
    },
  },
  'step-dot': badge(22, INK, WHITE),
  'step-dot-active': badge(28, WHITE, INK),
  'gps-dot': {
    width: 22,
    height: 22,
    draw: (pen) => {
      disc(pen, 11, 10.5, INK);
      disc(pen, 11, 9.5, WHITE);
      disc(pen, 11, 6.5, '#1459B3');
    },
  },
};

function render({ width, height, draw }: Sprite): ImageData | null {
  const canvas = document.createElement('canvas');
  canvas.width = width * RATIO;
  canvas.height = height * RATIO;
  const pen = canvas.getContext('2d', { willReadFrequently: true });
  if (!pen) return null;
  pen.scale(RATIO, RATIO);
  draw(pen);
  return pen.getImageData(0, 0, canvas.width, canvas.height);
}

/** Adds one icon if it is ours and not there yet. For `styleimagemissing`. */
export function addSkiSprite(map: MapLibreMap, name: string): void {
  const sprite = SPRITES[name];
  if (!sprite || map.hasImage(name)) return;
  const image = render(sprite);
  if (image) map.addImage(name, image, { pixelRatio: RATIO });
}

/** Safe to call again, for instance after the browser took the WebGL context away and gave it back. */
export function addSkiSprites(map: MapLibreMap): void {
  for (const name of Object.keys(SPRITES)) addSkiSprite(map, name);
}
