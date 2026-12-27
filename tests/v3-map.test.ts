/** What the map is drawn with, checked without a map: the order of the layers, red against green, and the ground itself. */
import { describe, expect, it, vi } from 'vitest';
import { axisOf, catmullRom, resample, SIZE } from '../src/map/demMath';
import { homeView } from '../src/map/homeView';
import { createSkiMapStyle } from '../src/map/skiStyle';

vi.mock('maplibre-gl', () => ({ addProtocol: () => {} }));
const { ancestorOf } = await import('../src/map/demProtocol');

describe('the style', () => {
  const { layers } = createSkiMapStyle('/');
  const ids = layers.map((l) => l.id);
  const layer = (id: string) => layers.find((l) => l.id === id) as unknown as { minzoom?: number; filter: unknown; paint: Record<string, unknown>; layout: Record<string, unknown> };

  it('places the name of the destination before the numbers, and both before every village', () => {
    expect(ids.indexOf('route-end-markers')).toBeGreaterThan(ids.indexOf('route-step-markers'));
    expect(ids.indexOf('route-step-markers')).toBeGreaterThan(ids.indexOf('places-villages'));
  });

  it('draws red with a stroke of its own at every zoom, and arrows from 12.4 on', () => {
    const dash = (id: string) => layer(id).paint['line-dasharray'];
    expect([dash('pistes-solid'), dash('pistes-red'), dash('pistes-natur'), dash('pistes-unknown')]).toEqual([undefined, [8, 2], [3.5, 2.5], [1.5, 2]]);
    expect(JSON.stringify(layer('pistes-solid').filter)).not.toContain('red');
    expect(layer('pistes-red').filter).toEqual(['==', ['get', 'grade'], 'red']);
    expect(layer('pistes-red').minzoom).toBeUndefined();
    expect(layer('piste-flow-arrows').minzoom).toBe(12.4);
  });
});

describe('the first view', () => {
  it('fits the height of the screen, within limits, always from the same side', () => {
    const zoom = (height: number) => homeView(height).zoom;
    expect(zoom(667)).toBeGreaterThan(12.1);
    expect(zoom(667)).toBeLessThan(12.3);
    expect([zoom(200), zoom(400), zoom(4000)]).toEqual([11.9, 11.9, 13]);
    expect(zoom(667) < zoom(844) && zoom(844) < zoom(900)).toBe(true);
    expect(homeView(900)).toMatchObject({ bearing: 143, pitch: 55 });
  });
});

describe('the terrain between the files', () => {
  it('is cut from the finest file that covers it', () => {
    expect([ancestorOf(12, 2127, 1463), ancestorOf(12, 2124, 1462)]).toEqual([11, 11]);
    expect([ancestorOf(12, 2128, 1463), ancestorOf(11, 1064, 731), ancestorOf(12, 2120, 1460)]).toEqual([10, 10, 10]);
    expect(ancestorOf(12, 0, 0)).toBeNull();
  });

  it('weighs its four neighbours to exactly one, and passes through every measured height', () => {
    for (const t of [0, 0.125, 0.5, 0.875, 1]) expect(catmullRom(t).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
    expect(catmullRom(0).map(Math.abs)).toEqual([0, 1, 0, 0]);
    expect(catmullRom(1).map(Math.abs)).toEqual([0, 0, 1, 0]);
  });

  /** Heights given by a formula over world cells, cut like a tile. */
  const cut = (tile: [number, number], scale: number, metres: (x: number, y: number) => number, range: readonly [number, number] = [0, 9]) => {
    const [across, down] = [axisOf(tile[0], scale, range), axisOf(tile[1], scale, range)];
    const width = across.last - across.first + 1;
    const source = Float32Array.from({ length: width * (down.last - down.first + 1) }, (_, i) => metres(across.first + (i % width), down.first + Math.floor(i / width)));
    return resample(source, across, down);
  };

  it('keeps an even slope even', () => {
    const out = cut([5, 6], 2, (x, y) => 1000 + 3 * x - 2 * y);
    for (const [i, j] of [[0, 0], [17, 200], [255, 255]] as const) {
      const [x, y] = [(5 * SIZE + i + 0.5) / 2 - 0.5, (6 * SIZE + j + 0.5) / 2 - 0.5];
      expect(out[j * SIZE + i]).toBeCloseTo(1000 + 3 * x - 2 * y, 2);
    }
  });

  it('has no step and no kink where two tiles meet', () => {
    const hills = (x: number, y: number) => 2000 + 300 * Math.sin(x / 9) * Math.cos(y / 7);
    const [left, right] = [cut([4, 4], 4, hills), cut([5, 4], 4, hills)];
    for (let j = 0; j < SIZE; j += 15) {
      const [a, b, c, d] = [left[j * SIZE + 254]!, left[j * SIZE + 255]!, right[j * SIZE]!, right[j * SIZE + 1]!];
      expect(Math.abs(c - b - (b - a))).toBeLessThan(1.5);
      expect(Math.abs(d - c - (c - b))).toBeLessThan(1.5);
    }
  });

  it('never leaves the measured heights, not even below a cliff or beyond the last file', () => {
    const out = cut([0, 0], 4, (x) => (x < 30 ? 1100 : 3200), [0, 0]);
    expect([Math.min(...out), Math.max(...out)]).toEqual([1100, 3200]);
    const edge = cut([3, 3], 4, (x, y) => x + y, [0, 0]);
    expect(edge.every((m) => Number.isFinite(m) && m <= 510)).toBe(true);
  });
});
