/**
 * World frame: WGS84 tangent plane, x = East, y = elevation, z = South, 1 unit = 1 m.
 * Everything numeric comes from terrain-meta.json, so the bake and the scene cannot drift apart.
 */
import type { SkiDisplay } from '../engine/types';
import type { ViewpointId } from './types';

export interface NamedPoint {
  id: string;
  name: string;
  x: number;
  y: number;
  z: number;
}

export interface RigPose {
  a: number;
  r: number;
  alt: number;
  pitchDeg: number;
  headingDeg: number;
  vFovDeg: number;
  position: [number, number, number];
  target: [number, number, number];
  /** Median ground elevation behind the bottom text row. */
  veilY: number;
}

type Pair = [number, number];

export type PaletteName =
  | 'skyZenith' | 'skyHorizon' | 'mistWarm' | 'snowSun' | 'snowGraze' | 'snowShadeSky' | 'snowShadeDeep'
  | 'rockSun' | 'rockShade' | 'spruceSun' | 'spruceShade' | 'ochre';

export interface Look {
  sunAzimuthDeg: number;
  sunElevationDeg: number;
  palette: Record<PaletteName, string>;
  direct: Pair;
  directShoulder: number;
  sky: Pair;
  skyOnLit: number;
  graze: Pair;
  rockSlopeDeg: Pair;
  rockSlopeHighDeg: Pair;
  rockRelaxEle: Pair;
  rockSky: number;
  rockSkyMid: number;
  rockEle: Pair;
  rockIso: Pair;
  rockTone: number;
  toneFloor: number;
  forestMid: number;
  forestMax: number;
  villageMax: number;
  crispPx: number;
  rockFloor: number;
  forestFloor: number;
  haze: { startA: number; knee: number; scale: number; global: number };
  topAir: { startA: number; fullA: number; max: number; fullS: number; endS: number };
  veil: { top: number; full: number; max: number; drift: number; driftM: number };
}

export interface TerrainMeta {
  version: number;
  projection: { lat0: number; lon0: number; a: number; e2: number };
  core: {
    size: number;
    coreMinX: number;
    coreMaxX: number;
    coreMinZ: number;
    coreMaxZ: number;
    encodeMin: number;
    encodeMax: number;
    normalSize: number;
    files: { height: string; normal: string; maps: string };
  };
  outer: {
    size: number;
    outerMinX: number;
    outerMaxX: number;
    outerMinZ: number;
    outerMaxZ: number;
    encodeMin: number;
    encodeMax: number;
    files: { height: string; shade: string };
  };
  ucpaDoor: { lat: number; lon: number; x: number; y: number; z: number };
  rig: Record<ViewpointId, RigPose>;
  look: Look;
  hubs: NamedPoint[];
  peaks: (NamedPoint & { survey: number; restored: boolean })[];
}

export const HEADING_DEG = 143;
const H = (HEADING_DEG * Math.PI) / 180;
/** (x, z) into the picture: (0.601815, 0.798636). */
export const FWD = { x: Math.sin(H), z: -Math.cos(H) } as const;
/** (x, z) to the right of the picture: (-0.798636, 0.601815). */
export const RIGHT = { x: -FWD.z, z: FWD.x } as const;

const MERC_R = 6378137;
const RAD = Math.PI / 180;

export type DisplayFrame = Pick<SkiDisplay, 'width' | 'height' | 'bounds'>;

export interface Frame {
  readonly meta: TerrainMeta;
  /** UCPA, the origin of the axis coordinates. */
  readonly home: { x: number; z: number };
  toWorld(lat: number, lon: number): { x: number; z: number };
  displayPxToWorld(display: DisplayFrame, px: number, py: number): { x: number; z: number };
  /** a = metres into the picture from UCPA, r = metres to the right. */
  axisCoords(x: number, z: number): { a: number; r: number };
}

export function displayPxToGeo(display: DisplayFrame, px: number, py: number): { lat: number; lon: number } {
  const b = display.bounds;
  const mx = b.minMercX + (px / display.width) * (b.maxMercX - b.minMercX);
  const my = b.maxMercY - (py / display.height) * (b.maxMercY - b.minMercY);
  return { lat: Math.atan(Math.sinh(my / MERC_R)) / RAD, lon: mx / MERC_R / RAD };
}

export function createFrame(meta: TerrainMeta): Frame {
  const { lat0, lon0, a, e2 } = meta.projection;
  const s0 = Math.sin(lat0 * RAD);
  const c0 = Math.cos(lat0 * RAD);
  const n0 = a / Math.sqrt(1 - e2 * s0 * s0);
  const hub = meta.hubs.find((h) => h.id === 'ucpa-1600');
  if (!hub) throw new Error('terrain-meta.json: hub ucpa-1600 is missing');
  const home = { x: hub.x, z: hub.z };

  const toWorld = (lat: number, lon: number) => {
    const s = Math.sin(lat * RAD);
    const c = Math.cos(lat * RAD);
    const d = (lon - lon0) * RAD;
    const n = a / Math.sqrt(1 - e2 * s * s);
    return {
      x: n * c * Math.sin(d),
      z: -(s0 * (n0 * c0 - n * c * Math.cos(d)) + c0 * (1 - e2) * (n * s - n0 * s0))
    };
  };
  return {
    meta,
    home,
    toWorld,
    displayPxToWorld(display, px, py) {
      const g = displayPxToGeo(display, px, py);
      return toWorld(g.lat, g.lon);
    },
    axisCoords(x, z) {
      const dx = x - home.x;
      const dz = z - home.z;
      return { a: dx * FWD.x + dz * FWD.z, r: dx * RIGHT.x + dz * RIGHT.z };
    }
  };
}
