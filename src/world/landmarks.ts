/** Names in the landscape, per viewpoint (docs/v2/03 section 2.4). Pure: also used on the still image. */
import type { TerrainMeta } from './frame';
import type { Heightfield } from './heightfield';
import { projectPoint, type View } from './rig';
import type { LandmarkProjection, Vec3, ViewpointId } from './types';

interface Hint {
  id: string;
  name: string;
  dir: 'left' | 'right';
  /** Top of the text as a share of the picture height: quietest place without pistes under it. */
  top: number;
  wideTop?: number;
}

const ROUGE = 'aiguille-rouge';
const HOME = 'ucpa-1600';

export const LANDMARKS: Record<ViewpointId, { places: readonly string[]; hints: readonly Hint[] }> = {
  'front-core': {
    places: [ROUGE, 'arc-2000-bowl', HOME],
    hints: [{ id: 'arc-1800-mille8', name: '1800', dir: 'right', top: 352 / 844, wideTop: 576 / 900 }]
  },
  'back-bowl': {
    places: [ROUGE, 'arc-2000-bowl', 'arc-1950'],
    hints: [{ id: 'villaroger-base', name: 'Villaroger', dir: 'left', top: 436 / 844 }]
  },
  'front-1800': {
    places: ['arc-1800-mille8', 'col-de-la-chal'],
    hints: [
      { id: 'ucpa-1600', name: '1600', dir: 'left', top: 444 / 844 },
      { id: 'plan-peisey', name: 'Peisey', dir: 'right', top: 348 / 844 }
    ]
  },
  'front-peisey': {
    places: ['plan-peisey'],
    hints: [{ id: 'arc-1800-mille8', name: '1800', dir: 'left', top: 380 / 844 }]
  }
};

export interface Place extends Vec3 {
  id: string;
  name: string;
  eleM?: number;
  /** The name stands to the right of the place instead of above it. */
  beside?: boolean;
}

/** Hubs, with UCPA at its verified front door and the summit at its surveyed point. */
export function placesOf(meta: TerrainMeta): Map<string, Place> {
  const out = new Map<string, Place>();
  for (const h of meta.hubs) out.set(h.id, { id: h.id, name: h.name, x: h.x, y: h.y, z: h.z });
  const { x, y, z } = meta.ucpaDoor;
  // Above the four houses runs a piste; to the right of them lies open snow.
  out.set(HOME, { id: HOME, name: 'UCPA 1600', x, y, z, beside: true });
  const p = meta.peaks.find((v) => v.name === 'Aiguille Rouge');
  if (!p) throw new Error('terrain-meta.json: peak Aiguille Rouge is missing');
  out.set(ROUGE, { id: ROUGE, name: p.name, eleM: p.survey, x: p.x, y: p.y, z: p.z });
  return out;
}

export function onScreen(v: View, p: { x: number; y: number; depth: number }): boolean {
  return p.depth > 80 && p.x >= 0 && p.x < v.width && p.y >= 0 && p.y < v.height;
}

export function projectPlace(v: View, field: Heightfield, place: Place): LandmarkProjection {
  const at = projectPoint(v, place.x, place.y, place.z);
  const inFrame = onScreen(v, at);
  const out: LandmarkProjection = {
    id: place.id, name: place.name, x: at.x, y: at.y, stemEndX: at.x, stemEndY: at.y, occluded: false, inFrame
  };
  if (place.eleM !== undefined) out.eleM = place.eleM;
  if (place.beside) out.beside = true;
  if (!inFrame) return out;
  const clear = field.findRidgeClearY(v, place);
  if (clear > place.y) {
    const end = projectPoint(v, place.x, clear, place.z);
    out.occluded = true;
    out.stemEndX = end.x;
    out.stemEndY = end.y;
  }
  return out;
}

/** The names of one viewpoint in the current view: real places first, then the edge names. */
export function projectLandmarks(v: View, field: Heightfield, places: ReadonlyMap<string, Place>, at: ViewpointId): LandmarkProjection[] {
  const set = LANDMARKS[at];
  const out = set.places.map((id) => projectPlace(v, field, places.get(id)!));
  for (const h of set.hints) {
    const x = h.dir === 'left' ? 0 : v.width;
    const y = (v.width / v.height > 1 && h.wideTop !== undefined ? h.wideTop : h.top) * v.height - v.liftPx;
    out.push({ id: h.id, name: h.name, x, y, stemEndX: x, stemEndY: y, occluded: false, inFrame: false, isEdgeHint: true, edgeDir: h.dir });
  }
  return out;
}
