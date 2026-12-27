import { SCENIC } from './MapControls';

/** On the ridge half way between the door of UCPA 1600 and the summit of the Aiguille Rouge. */
const CENTER: [number, number] = [6.8195, 45.572];
/** Whatever the screen, those two stand this far apart on it at zoom 11.9 and in the scenic pitch, terrain included. */
const SPAN_PX = 371;
const SPAN_ZOOM = 11.9;
/** For the trigger at the top and SOS at the bottom. */
const EDGE_PX = 72;
/** The rest is air: names above and below, and Mont Pourri behind the summit. */
const FILL = 0.82;
const ZOOM = [11.9, 13] as const;

/**
 * The first view: UCPA and Arc 1600 at the bottom, Arc 1950 and 2000 in the middle, the summit at the top. They stand
 * one above the other, so the height of the screen decides alone. `cameraForBounds` lays the box flat, knows neither the
 * pitch nor the mountain, and leaves a phone with a third of its screen in use.
 */
export function homeView(heightPx: number): { center: [number, number]; zoom: number; bearing: number; pitch: number } {
  const zoom = SPAN_ZOOM + Math.log2(Math.max(1, FILL * (heightPx - 2 * EDGE_PX)) / SPAN_PX);
  return { center: CENTER, zoom: Math.min(ZOOM[1], Math.max(ZOOM[0], zoom)), ...SCENIC };
}
