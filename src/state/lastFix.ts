/**
 * The last position the phone has reported, with the moment it was taken. Kept for the tab only, so that
 * sos.html still has the coordinates when the app itself has crashed. Never leaves the device.
 */

export interface GpsFix {
  lat: number;
  lon: number;
  accuracyM: number;
  /** When the phone was there, not when the answer arrived. */
  acquiredAtMs: number;
  /** The same moment as '14:32', Europe/Paris. */
  acquiredClock: string;
}

const PARIS_CLOCK = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Paris',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** '14:32' on the mountain, whatever the phone's own time zone. */
export const parisClock = (ms: number): string => PARIS_CLOCK.format(ms);

/** On skis an older fix is another place: too old to route from or to name a run by. */
const FIX_MAX_AGE_MS = 5 * 60_000;

/** null when the phone reports no usable coordinates. A clock ahead of ours counts as now. */
export function toFix({ coords, timestamp }: Pick<GeolocationPosition, 'timestamp'> & {
  coords: Pick<GeolocationCoordinates, 'latitude' | 'longitude' | 'accuracy'>;
}, now: number): GpsFix | null {
  const { latitude: lat, longitude: lon, accuracy: accuracyM } = coords;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const acquiredAtMs = timestamp > 0 ? Math.min(timestamp, now) : now;
  return { lat, lon, accuracyM, acquiredAtMs, acquiredClock: parisClock(acquiredAtMs) };
}

/** Answers can overtake each other. The latest place wins, not the latest answer. */
export const newerFix = (prev: GpsFix | null, next: GpsFix): GpsFix =>
  prev !== null && prev.acquiredAtMs > next.acquiredAtMs ? prev : next;

export const isFresh = (fix: GpsFix, now: number): boolean => now - fix.acquiredAtMs < FIX_MAX_AGE_MS;

/* ------------------------------------------------------------------ */
/* From the app to sos.html                                            */
/* ------------------------------------------------------------------ */

const FIX_KEY = 'arc-compass:last-fix';

/** Anything damaged means no position: wrong coordinates are worse than none. */
export function parseFix(stored: string | null, now: number): GpsFix | null {
  try {
    const { lat, lon, accuracyM, acquiredAtMs } = JSON.parse(stored ?? 'null') as Partial<Record<keyof GpsFix, unknown>>;
    if (typeof lat !== 'number' || typeof lon !== 'number' || typeof acquiredAtMs !== 'number') return null;
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180 || !(acquiredAtMs > 0)) return null;
    // JSON turns a missing accuracy into null. It must read as unknown, not as zero metres.
    const accuracy = typeof accuracyM === 'number' ? accuracyM : NaN;
    return toFix({ coords: { latitude: lat, longitude: lon, accuracy }, timestamp: acquiredAtMs }, now);
  } catch {
    return null;
  }
}

export function saveLastFix(fix: GpsFix): void {
  try {
    window.sessionStorage.setItem(FIX_KEY, JSON.stringify(fix));
  } catch {
    // Private mode. The page that took the position still shows it.
  }
}

export function loadLastFix(): GpsFix | null {
  try {
    return parseFix(window.sessionStorage.getItem(FIX_KEY), Date.now());
  } catch {
    return null;
  }
}
