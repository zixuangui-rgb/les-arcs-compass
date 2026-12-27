/**
 * How far the picture moves up while words stand on its lower part. Pure and without `three`: the still image and the
 * controller ask here too.
 */
import type { Heightfield } from './heightfield';
import { projectPoint, type View } from './rig';
import type { Sample } from './viewpoint';

/** The bottom mist thickens over this share of the picture height. */
export const VEIL_RAMP = 0.055;
/** Air between the full mist and the first line of text. */
const MIST_ABOVE_TEXT_PX = 10;
/** Part of what the words cover, given back to the mountain. */
const LIFT_SHARE = 0.45;
const LIFT_MAX_PX = 130;
/** The ceiling for a place that would otherwise stay in the mist: a share of the picture, so that short phones count too. */
export const LIFT_LIMIT = 0.24;
/** Above this share of the picture lies the row of words in the sky. */
const ROOF = 0.125;
/** One pixel further from the usual lift has to show this much more of the subject per picture height. */
const RESTRAINT = 0.35;
/** A point on the snow is just below its own horizon. */
const EYE_M = 3;

/** What the words cover, in CSS px of the box that the picture fills. */
export interface Covered {
  /** Top edge of the words, or of the sheet they stand on. */
  top: number;
  /** Where the sheet ends on the right. */
  right: number;
  /** Size of the picture itself: `window.innerHeight` differs from it while the bar of a browser slides away. */
  width: number;
  height: number;
  /** A sheet hides what is behind it; the mist of the shader reaches a little higher and right across. */
  sheet: boolean;
}

/** What the words are about. */
export type Subject = { edges: readonly string[] } | { place: string };

/** Share of the picture height at which the mist is full. */
export const veilOf = ({ top, height }: Pick<Covered, 'top' | 'height'>): number => Math.max(top - MIST_ABOVE_TEXT_PX, 0) / height;

/** Everything above this line, in CSS px, is clear. */
export const clearAbove = ({ top, height, sheet }: Pick<Covered, 'top' | 'height' | 'sheet'>): number =>
  sheet ? top - 48 : top - MIST_ABOVE_TEXT_PX - VEIL_RAMP * height;

/** The points of a subject that a viewpoint can show, where they stand before any lift. Below the frame counts: a lift brings it in. */
export function pointsOf(samples: readonly Sample[], view: View, field: Pick<Heightfield, 'checkSightline'>): { x: number; y: number }[] {
  return samples.flatMap((s) => {
    const at = { x: s.x, y: s.y + EYE_M, z: s.z };
    const p = projectPoint(view, at.x, at.y, at.z);
    const near = p.depth > 80 && p.x >= 0 && p.x < view.width && p.y >= 0 && p.y < view.height * (1 + LIFT_LIMIT);
    return near && field.checkSightline(view, at) ? [{ x: p.x, y: p.y }] : [];
  });
}

/**
 * The usual lift follows from the height of the words alone. It gives way only where another one shows clearly more
 * of the subject between the row in the sky and the mist.
 */
export function liftFor(points: readonly { x: number; y: number }[], covered: Covered): number {
  const { top, right, width, height, sheet } = covered;
  // Beside a sheet that covers one side only, the mountain stays where it is.
  const aside = sheet && right < width * 0.9;
  const hidden = aside ? points.filter((p) => p.x < right + 24) : points;
  if (aside && !hidden.some((p) => p.y > clearAbove(covered))) return 0;
  const usual = Math.min(LIFT_MAX_PX, Math.max(0, Math.round((height - top) * LIFT_SHARE)));
  if (hidden.length === 0) return usual;
  const [roof, floor] = [ROOF * height, clearAbove(covered)];
  // Half out of the mist is still better than in it: what cannot be cleared altogether is cleared as far as it goes.
  const seen = (y: number) => (y < roof ? 0 : Math.min(Math.max((top - y) / (top - floor), 0), 1));
  const worth = (lift: number) => hidden.reduce((sum, p) => sum + seen(p.y - lift), 0) / hidden.length - (RESTRAINT * Math.abs(lift - usual)) / height;
  let best = usual;
  for (let lift = 0; lift <= LIFT_LIMIT * height; lift++) if (worth(lift) > worth(best) + 1e-9) best = lift;
  return best;
}
