/** What the map takes and gives. The sidebar is built against these; route logic never enters src/map/. */
import type { PisteGrade, SkiGraph } from '@/engine/types';
import type { DestinationItem } from '@/routing/gateDestination';

export type PisteVisualState = 'normal' | 'dim' | 'trap' | 'over_limit' | 'closed' | 'route' | 'active';

export interface RouteOverlayData {
  edgeIds: readonly string[];
  activeStepEdgeIds: readonly string[];
  /** The badge shows `label` when it is a number of one or two digits, otherwise the position from `index`. */
  stepMarkers: readonly { index: number; lon: number; lat: number; label: string; active: boolean }[];
  transferLines: readonly { kind: 'walk' | 'navette'; coords: [number, number][] }[];
  origin?: { lon: number; lat: number; label: string } | null;
  destination?: { lon: number; lat: number; label: string } | null;
}

export interface InspectedFeature {
  kind: 'piste' | 'lift' | 'place' | 'station';
  id: string;
  name: string;
  subtitle?: string;
  grade?: PisteGrade | null;
  aerialway?: string | null;
  eleM?: number | null;
  showEle?: boolean;
  eleStart?: number | null;
  eleEnd?: number | null;
  lengthM?: number | null;
  dropM?: number | null;
  /** The whole run, or both directions of the lift: what one "closed" sign covers. */
  edgeIds: string[];
  /** The piece under the finger. */
  primaryEdgeId?: string | null;
  /** Id in les-arcs-destinations.json. null = the directory does not know it. */
  destinationId?: string | null;
  /** Where someone standing here starts from. On a piste its downhill end, never the top. null = not routable. */
  nodeId?: string | null;
  note?: string | null;
  closesAt?: string | null;
  closesAtVerified?: boolean;
  lon: number;
  lat: number;
}

/** There is none until the map can be moved. */
export interface SkiMapHandle {
  flyTo: (opts: { lon: number; lat: number; zoom?: number; pitch?: number; bearing?: number }) => void;
  fitBounds: (bounds: [[number, number], [number, number]], opts?: { padding?: number }) => void;
}

export interface SkiMap3DProps {
  pisteStates: ReadonlyMap<string, PisteVisualState>;
  liftStates: ReadonlyMap<string, PisteVisualState>;
  routeOverlay: RouteOverlayData | null;
  gpsFix: { lon: number; lat: number; accuracyM: number } | null;
  gpsStatus: 'idle' | 'locating' | 'ready' | 'error';
  onRequestGps: () => void;
  sidebarOpen: boolean;
  pickMode: 'origin' | 'destination' | null;
  onPickFeature: (feature: InspectedFeature, mode: 'origin' | 'destination') => void;
  pisteClassById: ReadonlyMap<string, 'safe' | 'over_limit' | 'trap' | 'unreachable' | 'closed'>;
  /** Runs that lead nowhere for a careful beginner. Empty once a level is chosen. */
  trapHintIds: ReadonlySet<string>;
  closedEdgeIds: readonly string[];
  onGoToFeature: (feature: InspectedFeature) => void;
  onSetOriginFeature: (feature: InspectedFeature) => void;
  /** Only ever closes: gloves tap twice. */
  onMarkClosed: (edgeIds: string[]) => void;
  /** Takes exactly the pieces that are marked. */
  onReopenClosed: (edgeIds: string[]) => void;
  onChooseLevel: () => void;
  onMapTapBlank?: () => void;
  graph: SkiGraph;
  destinations: readonly DestinationItem[];
}
