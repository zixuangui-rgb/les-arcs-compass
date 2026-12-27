/** Which of the four viewpoints shows a stretch of the mountain best. Pure: the still image asks the same question. */
import type { Frame } from './frame';
import type { Heightfield } from './heightfield';
import { onScreen } from './landmarks';
import { projectPoint, type View } from './rig';
import { VIEWPOINTS, type Vec3, type ViewpointId } from './types';

/** Metres from UCPA along the 143 degree axis: past the ridge, and right towards 1800 and Peisey. */
const BEHIND_RIDGE_A = 3100;
const TO_1800_R = 1300;
const TO_PEISEY_R = 4000;
/** A point on the snow is just below its own horizon; as high as a finger is allowed to pick it. */
const EYE_M = 3;

export interface Sample extends Vec3 {
  /** Metres of line this point stands for. */
  weight: number;
}

/** The part of the resort a place belongs to, from the axis coordinates alone. */
export function zoneOf(frame: Frame, x: number, z: number): ViewpointId {
  const { a, r } = frame.axisCoords(x, z);
  if (r >= TO_PEISEY_R) return 'front-peisey';
  if (r >= TO_1800_R) return 'front-1800';
  return a >= BEHIND_RIDGE_A ? 'back-bowl' : 'front-core';
}

/**
 * The viewpoint in which most of the samples can really be seen: inside the frame and not behind a ridge. Where
 * several show as much, or none shows anything, the zone decides. null = nothing to look at, so do not move.
 */
export function bestViewpoint(samples: readonly Sample[], frame: Frame, field: Heightfield, viewAt: (id: ViewpointId) => View): ViewpointId | null {
  if (samples.length === 0) return null;
  const inZone = new Map<ViewpointId, number>();
  for (const s of samples) {
    const zone = zoneOf(frame, s.x, s.z);
    inZone.set(zone, (inZone.get(zone) ?? 0) + s.weight);
  }
  const ranked = VIEWPOINTS.map((id) => {
    const view = viewAt(id);
    let seen = 0;
    for (const s of samples) {
      const at = { x: s.x, y: s.y + EYE_M, z: s.z };
      if (onScreen(view, projectPoint(view, at.x, at.y, at.z)) && field.checkSightline(view, at)) seen += s.weight;
    }
    return { id, seen, zone: inZone.get(id) ?? 0 };
  });
  ranked.sort((p, q) => q.seen - p.seen || q.zone - p.zone);
  return ranked[0]!.id;
}
