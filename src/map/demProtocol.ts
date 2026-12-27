/**
 * Terrain without a network. `alpine-dem://{z}/{x}/{y}.png` always answers with a Terrarium tile:
 * the file from public/dem-v3 where there is one, a piece cut out of the next coarser file where there is not, and a flat
 * valley floor beyond them. So nothing is ever asked for that could be a 404.
 */
import { addProtocol } from 'maplibre-gl';
import { axisOf, resample, SIZE } from './demMath';

const BASE_Z = 10;
/** Exactly the files in public/dem-v3, inclusive. */
const LOCAL: Readonly<Record<number, { x: readonly [number, number]; y: readonly [number, number] }>> = {
  10: { x: [530, 532], y: [365, 367] },
  11: { x: [1062, 1063], y: [731, 732] },
  12: { x: [2124, 2126], y: [1463, 1465] },
};
const VALLEY_FLOOR_M = 1100;
const MAX_CUT_TILES = 48;

let base = '/';
let registered = false;

const isLocal = (z: number, x: number, y: number): boolean => {
  const range = LOCAL[z];
  return range !== undefined && x >= range.x[0] && x <= range.x[1] && y >= range.y[0] && y <= range.y[1];
};
const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

async function fetchLocal(z: number, x: number, y: number, signal?: AbortSignal): Promise<ArrayBuffer> {
  const response = await fetch(`${base}dem-v3/${z}/${x}/${y}.png`, { signal });
  if (!response.ok) throw new Error(`dem-v3/${z}/${x}/${y}.png: ${response.status}`);
  return response.arrayBuffer();
}

/* ------------------------------ pixels ------------------------------------ */

interface Canvas {
  context: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
  toPng: () => Promise<Blob>;
}

/** Older Safari has no 2D context on an OffscreenCanvas, or no OffscreenCanvas at all. */
function createCanvas(): Canvas {
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(SIZE, SIZE);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (context && typeof canvas.convertToBlob === 'function') return { context, toPng: () => canvas.convertToBlob({ type: 'image/png' }) };
  }
  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('No 2D canvas for the terrain');
  return {
    context,
    toPng: () =>
      new Promise((resolve, reject) => {
        canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The terrain tile could not be encoded'))), 'image/png');
      }),
  };
}

/** One to one, so no pixel is ever blended: R, G and B are digits of a number, not colours. */
async function decodeMetres(png: ArrayBuffer): Promise<Float32Array> {
  const bitmap = await createImageBitmap(new Blob([png], { type: 'image/png' }), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const { context } = createCanvas();
  context.imageSmoothingEnabled = false;
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  const { data } = context.getImageData(0, 0, SIZE, SIZE);
  const metres = new Float32Array(SIZE * SIZE);
  for (let i = 0; i < metres.length; i++) metres[i] = data[i * 4]! * 256 + data[i * 4 + 1]! + data[i * 4 + 2]! / 256 - 32768;
  return metres;
}

async function encodeMetres(metres: Float32Array): Promise<ArrayBuffer> {
  const { context, toPng } = createCanvas();
  const image = context.createImageData(SIZE, SIZE);
  for (let i = 0; i < metres.length; i++) {
    const value = clamp(metres[i]! + 32768, 0, 65535.99);
    image.data[i * 4] = value >> 8;
    image.data[i * 4 + 1] = value & 255;
    image.data[i * 4 + 2] = Math.floor((value - Math.floor(value)) * 256);
    image.data[i * 4 + 3] = 255;
  }
  context.putImageData(image, 0, 0);
  return (await toPng()).arrayBuffer();
}

/* ------------------------------ tiles ------------------------------------- */

/** Forgets failures, so that a tile missed once is asked for again. */
function remember<T>(cache: Map<string, Promise<T>>, key: string, make: () => Promise<T>): Promise<T> {
  const known = cache.get(key);
  if (known) {
    // Newest last: the first key is always the one unused for longest.
    cache.delete(key);
    cache.set(key, known);
    return known;
  }
  const made = make();
  cache.set(key, made);
  made.catch(() => {
    if (cache.get(key) === made) cache.delete(key);
  });
  return made;
}

/** Never more than the nine files of z10 and the four of z11. */
const baseMetres = new Map<string, Promise<Float32Array>>();
const cutTiles = new Map<string, Promise<ArrayBuffer>>();
let valleyFloor: Promise<ArrayBuffer> | null = null;

const metresOf = (z: number, x: number, y: number): Promise<Float32Array> =>
  remember(baseMetres, `${z}/${x}/${y}`, async () => decodeMetres(await fetchLocal(z, x, y)));

/** Cuts a tile out of the finest files that hold all of it. Its outermost pixels lean on the next file, or every seam would be a step in the snow. */
async function cutTile(z: number, x: number, y: number, from: number): Promise<ArrayBuffer> {
  const [scale, grid] = [1 << (z - from), LOCAL[from]!];
  const [across, down] = [axisOf(x, scale, grid.x), axisOf(y, scale, grid.y)];
  const width = across.last - across.first + 1;
  const cells = new Float32Array(width * (down.last - down.first + 1));
  const tileOf = (cell: number) => Math.floor(cell / SIZE);
  for (let ty = tileOf(down.first); ty <= tileOf(down.last); ty++) {
    for (let tx = tileOf(across.first); tx <= tileOf(across.last); tx++) {
      const metres = await metresOf(from, tx, ty);
      const [left, top] = [tx * SIZE, ty * SIZE];
      for (let cy = Math.max(top, down.first); cy <= Math.min(top + SIZE - 1, down.last); cy++) {
        for (let cx = Math.max(left, across.first); cx <= Math.min(left + SIZE - 1, across.last); cx++) {
          cells[(cy - down.first) * width + cx - across.first] = metres[(cy - top) * SIZE + cx - left]!;
        }
      }
    }
  }
  return encodeMetres(resample(cells, across, down));
}

/** The nearest zoom above this tile that has a file for it. null = beyond the grid. */
export function ancestorOf(z: number, x: number, y: number): number | null {
  for (let from = z - 1; from >= BASE_Z; from--) if (isLocal(from, x >> (z - from), y >> (z - from))) return from;
  return null;
}

async function loadTile(url: string, signal: AbortSignal): Promise<ArrayBuffer> {
  const match = /^alpine-dem:\/\/(\d+)\/(\d+)\/(\d+)\.png$/.exec(url);
  if (!match) throw new Error(`Not a terrain tile: ${url}`);
  const [z, x, y] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (isLocal(z, x, y)) return fetchLocal(z, x, y, signal);
  // Shared by the relief and the shading, hence no signal: one of them giving up must not stop the other. And a copy
  // each, because whoever receives a buffer may hand it on to a worker for good.
  const from = ancestorOf(z, x, y);
  if (from !== null) {
    const tile = remember(cutTiles, `${z}/${x}/${y}`, () => cutTile(z, x, y, from));
    if (cutTiles.size > MAX_CUT_TILES) cutTiles.delete(cutTiles.keys().next().value!);
    return (await tile).slice(0);
  }
  valleyFloor ??= encodeMetres(new Float32Array(SIZE * SIZE).fill(VALLEY_FLOOR_M)).catch((error: unknown) => {
    valleyFloor = null;
    throw error;
  });
  return (await valleyFloor).slice(0);
}

/** Safe to call any number of times: StrictMode mounts everything twice. */
export function ensureAlpineDemProtocol(baseUrl: string): void {
  base = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  if (registered) return;
  registered = true;
  addProtocol('alpine-dem', async ({ url }, { signal }) => ({ data: await loadTile(url, signal) }));
}
