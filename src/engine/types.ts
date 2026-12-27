/**
 * ArcCompass data & routing contract.
 *
 * Rule of thumb: anything we do not know is spelled out as `'unknown'`,
 * `'unverified'` or `null` + a source field, and the router treats it as "no".
 */

export type LiftType =
  | 'gondola'
  | 'cable_car'
  | 'chair_lift'
  | 'mixed_lift'
  | 'funicular'
  /** t-bar, j-bar, platter, rope_tow and drag_lift all collapse into this one. */
  | 'drag_lift'
  | 'magic_carpet'
  | 'unknown';

/** `natur` = ungroomed / freeride / itinerary, whatever colour OSM gives it. */
export type PisteGrade = 'green' | 'blue' | 'red' | 'black' | 'natur' | 'unknown';

/** What a skier can pick as a ceiling. `natur` is never a ceiling. */
export type MaxGrade = 'green' | 'blue' | 'red' | 'black';

export type ResortSide = 'front' | 'back' | 'peisey' | 'villaroger';

export type EdgeKind = 'piste' | 'lift' | 'walk' | 'navette';

export type FlatFlag = 'yes' | 'possible' | 'no' | 'unknown';

export type Equipment = 'ski' | 'snowboard';

export type ConnectionKind = 'osm-shared-node' | 'derived-snap' | 'reviewed';

export interface SkiNode {
  id: string;
  lat: number;
  lon: number;
  /** Metres, bilinear DEM sample. */
  ele: number;
  side: ResortSide;
  /** Station or hub label; null for ordinary junctions. */
  name: string | null;
}

export interface SkiEdge {
  id: string;
  osmIds: number[];
  kind: EdgeKind;
  from: string;
  to: string;
  name: string | null;
  /** null = not applicable. A walk has a grade only when it slides downhill on snow; it then obeys the ceiling. */
  grade: PisteGrade | null;
  /** null only on non-piste edges. Mogul and backcountry pistes are `no`. */
  groomed: 'yes' | 'no' | 'unknown' | null;
  mogul: boolean;
  /** null only on non-lift edges. */
  liftType: LiftType | null;
  /** Only ever `yes` through data/curated-overrides.json, never from OSM `oneway`. */
  pedestrianDown: 'yes' | 'no' | 'unknown';
  /** True on the top -> bottom ride of a whitelisted lift. */
  isDownload: boolean;
  /** DEM verdict. Unverified pistes and lifts are never emitted into the graph. */
  direction: 'verified' | 'unverified';
  lengthM: number;
  /** Positive = downhill in travel direction. */
  dropM: number;
  flat: FlatFlag;
  side: ResortSide;
  /** Lift ride / walk / bus minutes. null on pistes: depends on the skier. */
  minutes: number | null;
  /** 'HH:mm', Europe/Paris. Lifts only. */
  closesAt: string | null;
  closesAtVerified: boolean;
  /** Key into `meta.closesAtSources`. */
  closesAtSource: string | null;
  connection: ConnectionKind;
  /** Key into `meta.hazardNotes`. Route steps carry the resolved sentence. */
  hazardNote: string | null;
}

export interface HubPoint {
  id: string;
  name: string;
  shortName: string;
  lat: number;
  lon: number;
  ele: number;
  side: ResortSide;
  /** Graph node of the hub itself. */
  nodeId: string;
  /** Free Navette stop near this hub. */
  hasNavette: boolean;
  /** A taxi can get here. False on the ridge and the summit. */
  roadAccess: boolean;
  /** Offered as a meeting point for split groups. */
  meetup: boolean;
  /** Where exactly to stand. */
  meetSpot: string;
  note: string | null;
}

export interface GraphMeta {
  sourceDate: string;
  osmSnapshot: string;
  attribution: string;
  snapMaxM: number;
  /** Long sentences are stored once here; edges only hold the key. */
  hazardNotes: Record<string, string>;
  closesAtSources: Record<string, string>;
}

export interface SkiGraph {
  meta: GraphMeta;
  nodes: SkiNode[];
  edges: SkiEdge[];
  hubs: HubPoint[];
}

/* ------------------------------------------------------------------ */
/* Display (1200 x 1205 pixel space of src/data/map-bounds.json)       */
/* ------------------------------------------------------------------ */

export interface DisplayPiste {
  /** Equals the graph edge id when `routable`, otherwise `osm-<way id>`. */
  id: string;
  name: string | null;
  grade: PisteGrade;
  mogul: boolean;
  /** False = drawn for orientation, never part of a route. */
  routable: boolean;
  /** Flat pixel list [x0, y0, x1, y1, ...], in downhill order when routable. */
  pts: number[];
}

export interface DisplayLift {
  /** Equals the uphill graph edge id when `routable`. */
  id: string;
  name: string | null;
  liftType: LiftType;
  pedestrianDown: 'yes' | 'no' | 'unknown';
  routable: boolean;
  bottomEle: number | null;
  topEle: number | null;
  pts: number[];
}

export interface DisplayPeak {
  id: string;
  name: string;
  /** Surveyed OSM height when tagged, else DEM sample. */
  ele: number;
  x: number;
  y: number;
}

export interface ZoneInfo {
  id: string;
  name: string;
  side: ResortSide;
  /** One sentence to remember after pocketing the phone. */
  memory: string;
  /** How to get home from here. */
  wayHome: string;
  x: number;
  y: number;
}

export interface BeginnerArea {
  id: string;
  name: string | null;
  /** The lift or piste kind that makes this a practice spot. */
  kind: 'magic_carpet' | 'green_piste';
  x: number;
  y: number;
}

export interface CuratedInfo {
  pisteRescuePhone: string;
  emergencyPhone: string;
  ucpaPhone: string;
  ucpaAddress: string;
  navetteNote: string;
  statusNote: string;
}

export interface SkiDisplay {
  width: number;
  height: number;
  /** Ground metres per map pixel at resort latitude. */
  metresPerPx: number;
  bounds: { minMercX: number; maxMercX: number; minMercY: number; maxMercY: number };
  pistes: DisplayPiste[];
  lifts: DisplayLift[];
  peaks: DisplayPeak[];
  zones: ZoneInfo[];
  beginnerAreas: BeginnerArea[];
  info: CuratedInfo;
}

/* ------------------------------------------------------------------ */
/* Routing                                                             */
/* ------------------------------------------------------------------ */

export interface RouteOptions {
  maxGrade: MaxGrade;
  equipment?: Equipment;
  /** Omitted = true. Only an explicit `false` allows drag lifts. */
  avoidDragLifts?: boolean;
  /** Only honoured together with maxGrade 'black'. */
  includeNatur?: boolean;
  /** "I saw it closed": also closes the opposite direction of the same edge. */
  closedEdgeIds?: readonly string[];
  /** Allow riding whitelisted lifts down. */
  allowPedestrianDownload?: boolean;
  /** Try the free bus, but only when no route on snow exists. */
  allowNavetteFallback?: boolean;
  /** No pistes at all: lifts, walking, and the bus if allowed. */
  transportOnly?: boolean;
  /** Minutes since midnight, Europe/Paris. When set, closing times are enforced. */
  departAtMinutes?: number;
}

export interface JunctionAlert {
  /** Metres after the start of the step. */
  atM: number;
  name: string | null;
  grade: 'blue' | 'red' | 'black' | 'natur' | 'unknown';
  /**
   * over_limit: harder than the skier's ceiling, or of unknown grade.
   * no_return: allowed, but no lift, bus or run leads back to UCPA from there.
   * harder: within the ceiling, only harder than the run you are on.
   */
  reason: 'over_limit' | 'no_return' | 'harder';
  text: string;
}

export interface RouteStep {
  kind: EdgeKind;
  /** e.g. 滑蓝道 Mont-Blanc（1.8 km，落差 320 m） */
  title: string;
  name: string | null;
  grade: PisteGrade | null;
  liftType: LiftType | null;
  isDownload: boolean;
  fromName: string | null;
  toName: string | null;
  lengthM: number;
  /** Net descent. */
  dropM: number;
  /** Metres climbed on foot inside this step. Never offset by the downhill parts. */
  climbM: number;
  /** Includes the queue / bus-wait allowance. */
  minutes: number;
  flat: FlatFlag;
  mogul: boolean;
  hazards: string[];
  /** Most serious first: over_limit, no_return, harder; then by distance. */
  junctions: JunctionAlert[];
  edgeIds: string[];
}

export interface AltitudePoint {
  distanceM: number;
  ele: number;
  /** How this point was reached; null for the first point. */
  kind: EdgeKind | null;
  grade: PisteGrade | null;
  label: string | null;
}

export interface BlockingItem {
  reason: 'grade' | 'drag_lift' | 'natur' | 'closed' | 'closing_time';
  name: string | null;
  grade: PisteGrade | null;
}

export interface RouteSuggestion {
  kind: 'navette' | 'pedestrian_download' | 'ask_staff';
  text: string;
  /** A complete, already-checked route, when there is one. */
  route: RouteResult | null;
}

export interface RouteFailure {
  code: 'unknown_place' | 'blocked' | 'disconnected';
  message: string;
  blocking: BlockingItem[];
  suggestions: RouteSuggestion[];
}

export interface RouteResult {
  ok: boolean;
  from: string;
  to: string;
  steps: RouteStep[];
  edgeIds: string[];
  /** Estimate, including queue allowance. */
  totalMinutes: number;
  /** [quick, slow] honest range. */
  minutesRange: [number, number];
  pisteM: number;
  dropM: number;
  liftCount: number;
  hardestGrade: PisteGrade | null;
  usesNavette: boolean;
  usesDownload: boolean;
  altitude: AltitudePoint[];
  /** Things to say out loud: flat data missing, unverified times, ... */
  notes: string[];
  failure: RouteFailure | null;
}

export interface ReturnPlan {
  phase: 'normal' | 'buffer' | 'conservative';
  /**
   * home: already there.
   * on_time / tight: ski (or ride) home; tight = less than 10 minutes of slack left.
   * walk_home: on foot only, no snow and no lift, so no deadline either.
   * navette: by free bus, possibly after a run or a lift; see latestDepartureMinutes.
   * after_dark: what is left of the way home would be skied in the dark. No route is offered.
   * too_late: the lifts or buses needed have stopped, or are too close to stopping.
   * no_route: never possible under these options.
   */
  status: 'home' | 'on_time' | 'walk_home' | 'tight' | 'navette' | 'after_dark' | 'too_late' | 'no_route';
  headline: string;
  /** null whenever status is home, after_dark, too_late or no_route. */
  primary: RouteResult | null;
  backup: RouteResult | null;
  /**
   * navette: a complete bus plan.
   * ski_unverified: inside our margins, but nobody confirmed that the lifts are running today.
   * ski_late: still possible on paper, but already past our safety margin. Never past dusk.
   */
  backupKind: 'navette' | 'ski_unverified' | 'ski_late' | null;
  /** Latest safe departure for `primary`, never in the past. null when it needs neither snow nor a lift. */
  latestDepartureMinutes: number | null;
  /** True where every way home needs a lift on the Villaroger or Peisey-Vallandry side. */
  noFreeNavette: boolean;
  notes: string[];
}

export interface MeetupPlan {
  hub: HubPoint;
  /** Rounded up to 5 minutes, minutes since midnight. */
  meetAtMinutes: number;
  etaA: number;
  etaB: number;
  /** Which squad arrives first, and by how much. */
  firstSquad: 'A' | 'B' | 'same';
  waitMinutes: number;
  routeA: RouteResult;
  routeB: RouteResult;
  /** Time planned at the hub before heading home. */
  dwellMinutes: number;
  /** Both computed for meetAtMinutes + dwellMinutes. */
  returnA: ReturnPlan;
  returnB: ReturnPlan;
  /** Smallest slack between leaving the hub and the latest departure home. Never negative. */
  returnMarginMinutes: number;
  /** Less than an hour of slack. */
  tight: boolean;
  summary: string;
}

export interface GpsCandidate {
  kind: 'piste' | 'lift' | 'hub';
  /** Edge id or hub id. */
  id: string;
  name: string | null;
  grade: PisteGrade | null;
  distanceM: number;
  /** True under the cable between two stations: probably riding, not skiing. */
  onCable: boolean;
  /** Safe routing start: the downhill end of a piste, the station of a lift, the top station when on the cable. */
  nodeId: string;
}

export interface GpsMatchResult {
  status: 'matched' | 'ambiguous' | 'off_map' | 'far';
  candidates: GpsCandidate[];
  message: string;
}

/** What gets shared. No GPS, no phone numbers, no names. */
export interface SharedMeetup {
  /** YYYY-MM-DD */
  date: string;
  hubId: string;
  meetAtMinutes: number;
  waitMinutes: number;
  /** Where to go when nobody shows up. */
  fallbackHubId: string;
  /** Who moves: A, B or both. */
  mover: 'A' | 'B' | 'both';
  gradeA: MaxGrade;
  gradeB: MaxGrade;
}

export type DecodeResult =
  /** stale: the meetup was on an earlier day than `todayYmd`. Always false when no day was given. */
  | { ok: true; plan: SharedMeetup; code: string; stale: boolean }
  | { ok: false; error: 'malformed' | 'version' | 'checksum' | 'unknown_hub' };
