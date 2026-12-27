/** Cutting a terrain tile out of a coarser one, in metres. Pure arithmetic: no canvas, no network, no map. */
export const SIZE = 256;
/** A smooth curve through a point needs one neighbour before it and two behind it. */
const TAPS = 4;

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

export interface Axis {
  /** Per output pixel the four coarse cells around it, counted over the whole world and kept inside the grid we have. */
  cells: Int32Array;
  /** And how much each of them counts. */
  weights: Float64Array;
  first: number;
  last: number;
}

/** Catmull-Rom: passes through every measured height, and the slope has no kink there. Bilinear shows one as a crease. */
export function catmullRom(t: number): [number, number, number, number] {
  return [((2 - t) * t - 1) * t * 0.5, ((3 * t - 5) * t * t + 2) * 0.5, (((4 - 3 * t) * t + 1) * t) * 0.5, (t - 1) * t * t * 0.5];
}

/** One axis of tile number `tile`, `scale` times finer than a grid whose tiles run from `range[0]` to `range[1]`. */
export function axisOf(tile: number, scale: number, range: readonly [number, number]): Axis {
  const [low, high] = [range[0] * SIZE, (range[1] + 1) * SIZE - 1];
  const cells = new Int32Array(SIZE * TAPS);
  const weights = new Float64Array(SIZE * TAPS);
  for (let i = 0; i < SIZE; i++) {
    const at = (tile * SIZE + i + 0.5) / scale - 0.5;
    const cell = Math.floor(at);
    catmullRom(at - cell).forEach((weight, k) => {
      cells[i * TAPS + k] = clamp(cell - 1 + k, low, high);
      weights[i * TAPS + k] = weight;
    });
  }
  return { cells, weights, first: cells[0]!, last: cells[cells.length - 1]! };
}

/**
 * `source` holds the coarse heights from `across.first` to `across.last` and `down.first` to `down.last`, row by row.
 * Below a cliff the curve swings past the ground, so nothing may leave the range of the sixteen heights it was made of.
 */
export function resample(source: Float32Array, across: Axis, down: Axis): Float32Array {
  const width = across.last - across.first + 1;
  const height = down.last - down.first + 1;
  const [rows, lows, highs] = [new Float64Array(height * SIZE), new Float32Array(height * SIZE), new Float32Array(height * SIZE)];
  for (let y = 0; y < height; y++) {
    for (let i = 0; i < SIZE; i++) {
      let [sum, low, high] = [0, Infinity, -Infinity];
      for (let k = i * TAPS; k < (i + 1) * TAPS; k++) {
        const metres = source[y * width + across.cells[k]! - across.first]!;
        sum += metres * across.weights[k]!;
        if (metres < low) low = metres;
        if (metres > high) high = metres;
      }
      rows[y * SIZE + i] = sum;
      lows[y * SIZE + i] = low;
      highs[y * SIZE + i] = high;
    }
  }
  const out = new Float32Array(SIZE * SIZE);
  for (let j = 0; j < SIZE; j++) {
    for (let i = 0; i < SIZE; i++) {
      let [sum, low, high] = [0, Infinity, -Infinity];
      for (let k = j * TAPS; k < (j + 1) * TAPS; k++) {
        const at = (down.cells[k]! - down.first) * SIZE + i;
        sum += rows[at]! * down.weights[k]!;
        if (lows[at]! < low) low = lows[at]!;
        if (highs[at]! > high) high = highs[at]!;
      }
      out[j * SIZE + i] = clamp(sum, low, high);
    }
  }
  return out;
}
