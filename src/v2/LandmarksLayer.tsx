import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { GpsFix } from '@/state/lastFix';
import { zoneOf } from '@/world/viewpoint';
import type { LandmarkProjection, ViewpointId } from '@/world/types';
import { Arrow } from './glyphs';
import { hubIdOf } from './stage';
import type { FrameSnapshot, FrameStore, StageHandle } from './stage';
import { Elevation } from './text';

/** A name whose foot is above this share of the picture stands in front of the sky alone. */
const SKY_UNTIL = 0.26;
const STEM_PX = 24;
const STEM_LOW_PX = 12;
/** Text to stem. */
const GAP_PX = 4;
/** The target reaches this far past the foot of the leader, around the dot. */
const FOOT_PX = 6;
/** The picture is composed for this height. What stands between its lines has to grow with it. */
const COMPOSED_PX = 844;
/** From the door of UCPA to the right of its four houses, and up to the gap between the piste above and the path below. */
const HOUSES_PX = 27;
const GAP_UP_PX = 7;
/** 13px B612. */
const SMALL_LETTER_PX = 7.5;
const LINE_PX = 24;
const TWO_LINES_PX = 44;
/** 17px B612, wide letters. Only for keeping names inside the picture. */
const LETTER_PX = 9;
const MARGIN_PX = 8;

const labelOf = (mark: LandmarkProjection) => (mark.eleM === undefined ? mark.name : `${mark.name}，${Math.round(mark.eleM)} 米`);

function Dot({ mark }: { mark: LandmarkProjection }) {
  // Solid: it is here. Hollow: it is behind this ridge.
  return mark.occluded ? (
    <circle cx={mark.stemEndX} cy={mark.stemEndY} r="2.5" fill="none" stroke="var(--color-ink)" strokeWidth="1" />
  ) : (
    <circle cx={mark.stemEndX} cy={mark.stemEndY} r="1.5" fill="var(--color-ink)" />
  );
}

/** Home. Its name stands on the open snow to the right of the houses, because a piste runs above them. */
function PlaceBeside({ mark, view, hidden, onPick }: { mark: LandmarkProjection; view: FrameSnapshot['view']; hidden: boolean; onPick: (hubId: string) => void }) {
  const scale = (view.height / COMPOSED_PX) * view.zoom;
  const houses = HOUSES_PX * scale;
  const from = mark.stemEndX + houses;
  const y = mark.stemEndY - GAP_UP_PX * scale;
  if (from + STEM_LOW_PX + GAP_PX + mark.name.length * SMALL_LETTER_PX > view.width - MARGIN_PX) return null;
  return (
    <>
      <svg className="absolute inset-0 h-full w-full overflow-visible" aria-hidden="true">
        {!hidden && <path d={`M${from} ${y}h${STEM_LOW_PX}`} stroke="var(--color-ink)" strokeWidth="1" />}
      </svg>
      <button
        type="button"
        aria-label={mark.name}
        className="name justify-center"
        style={{ transform: `translate(${mark.stemEndX}px, ${y}px) translateY(-50%)`, paddingLeft: houses + STEM_LOW_PX + GAP_PX, visibility: hidden ? 'hidden' : undefined }}
        onClick={() => onPick(hubIdOf(mark.id))}
      >
        <small>
          <span className="name-text" data-paper={mark.name}>
            {mark.name}
          </span>
        </small>
      </button>
    </>
  );
}

function Place({ mark, width, height, roof, oneLine, hidden, onPick }: {
  mark: LandmarkProjection;
  width: number;
  height: number;
  /** Lower edge of the words in the sky. */
  roof: number;
  oneLine: boolean;
  /** The name is on the open sheet already. The button stays, so that the keyboard finds its way back to it. */
  hidden: boolean;
  onPick: (hubId: string) => void;
}) {
  const stem = oneLine ? STEM_LOW_PX : STEM_PX;
  const foot = mark.stemEndY - stem - GAP_PX;
  // Zoomed or lifted, a summit can end up behind the row in the sky. Two words on top of each other help nobody.
  if (foot - (mark.eleM === undefined || oneLine ? LINE_PX : TWO_LINES_PX) < roof) return null;
  const half = ((mark.name.length + (oneLine && mark.eleM !== undefined ? 8 : 0)) * LETTER_PX) / 2;
  const x = Math.min(Math.max(mark.stemEndX, half + MARGIN_PX), width - half - MARGIN_PX);
  // The leader has to end under its name.
  if (Math.abs(x - mark.stemEndX) > half - MARGIN_PX) return null;
  const paper = foot > SKY_UNTIL * height;
  const word = (text: string) => ({ className: 'name-text', 'data-paper': paper ? text : undefined, children: text });
  return (
    <>
      <svg className="absolute inset-0 h-full w-full overflow-visible" aria-hidden="true">
        {!hidden && <path d={`M${mark.stemEndX} ${foot + GAP_PX}V${mark.stemEndY - (mark.occluded ? 2.5 : 0)}`} stroke="var(--color-ink)" strokeWidth="1" />}
        <Dot mark={mark} />
      </svg>
      <button
        type="button"
        // The paper edge is a second copy of the word. It must not be read out twice.
        aria-label={labelOf(mark)}
        className="name items-center text-center"
        // Down to the dot: whoever touches the leader or the circle means the place.
        style={{ transform: `translate(${x}px, ${mark.stemEndY + FOOT_PX}px) translate(-50%, -100%)`, paddingBottom: stem + GAP_PX + FOOT_PX, visibility: hidden ? 'hidden' : undefined }}
        onClick={() => onPick(hubIdOf(mark.id))}
      >
        {oneLine && mark.eleM !== undefined ? (
          <span>
            {mark.name} <Elevation metres={mark.eleM} />
          </span>
        ) : (
          <>
            <span {...word(mark.name)} />
            {mark.eleM !== undefined && (
              <small>
                <Elevation metres={mark.eleM} />
              </small>
            )}
          </>
        )}
      </button>
    </>
  );
}

function EdgeName({ name, y, dir, paper, onClick }: { name: string; y: number; dir: 'left' | 'right'; paper: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={name}
      className={`name justify-center ${dir === 'left' ? 'items-start' : 'items-end'}`}
      style={{
        // `y` is the top of the words; the target reaches 16px further up and down.
        top: y - 16,
        [dir]: `calc(var(--edge) + env(safe-area-inset-${dir}, 0px))`,
        [dir === 'left' ? 'right' : 'left']: 'auto',
      }}
      onClick={onClick}
    >
      <span className="flex items-center gap-x-2">
        {dir === 'left' && <Arrow dir="left" paper={paper} />}
        <span className="name-text" data-paper={paper ? name : undefined}>
          {name}
        </span>
        {dir === 'right' && <Arrow dir="right" paper={paper} />}
      </span>
    </button>
  );
}

export interface LandmarksLayerProps {
  frames: FrameStore;
  handle: StageHandle | null;
  fix: GpsFix | null;
  /** Nothing below this line: words stand there. */
  until: number | null;
  /** The place whose sheet is open: its name is on the sheet. */
  except: string | null;
  onPlace: (hubId: string) => void;
  onViewpoint: (id: ViewpointId) => void;
}

/** At most four names per viewpoint, and a still dot for the phone. */
export function LandmarksLayer({ frames, handle, fix, until, except, onPlace, onViewpoint }: LandmarksLayerProps) {
  const frame = useSyncExternalStore(frames.subscribe, frames.get, () => null);
  // Where the row in the sky ends depends on the notch and on the height of the screen; the style sheet knows both.
  const sky = useRef<HTMLSpanElement>(null);
  const [roof, setRoof] = useState(0);
  const ready = frame !== null && handle !== null;
  useLayoutEffect(() => {
    if (sky.current) setRoof(sky.current.offsetTop + sky.current.offsetHeight);
  }, [ready, frame?.view.width, frame?.view.height]);
  if (!frame || !handle) return null;
  const { view, viewpoint, landmarks } = frame;
  const low = until ?? view.height;
  const you = fix ? handle.projectGps(fix.lat, fix.lon, Number.isFinite(fix.accuracyM) ? fix.accuracyM : 0) : null;
  const shown = you?.inFrame && you.y < low;

  const followEdge = (hubId: string) => {
    // An edge name leads to the picture that shows the place. Where there is none, it opens the place itself.
    const to = handle.bestViewpointForHub(hubId);
    if (to === viewpoint) onPlace(hubIdOf(hubId));
    else onViewpoint(to);
  };

  return (
    <div className="overlay overflow-hidden" data-landmarks>
      <span ref={sky} className="sky-row invisible h-10" aria-hidden="true" />
      {shown && (
        <svg className="absolute inset-0 h-full w-full overflow-visible" role="img" aria-label="你在这里">
          <circle cx={you.x} cy={you.y} r={Math.max(you.radiusPx, 7)} fill="none" stroke="var(--color-ink)" strokeWidth="1" />
          <circle cx={you.x} cy={you.y} r="4.25" fill={you.occluded ? 'none' : 'var(--color-ink)'} stroke="#ffffff" strokeWidth="1.5" />
          {you.occluded && <circle cx={you.x} cy={you.y} r="3" fill="none" stroke="var(--color-ink)" strokeWidth="1" />}
        </svg>
      )}
      {landmarks.map((mark) =>
        mark.isEdgeHint ? (
          mark.y + 24 < low && mark.y - 4 > roof && (
            <EdgeName key={`edge-${mark.id}`} name={mark.name} y={mark.y} dir={mark.edgeDir ?? 'right'} paper onClick={() => followEdge(mark.id)} />
          )
        ) : (
          mark.inFrame && mark.stemEndY < low &&
          (mark.beside ? (
            <PlaceBeside key={mark.id} mark={mark} view={view} hidden={hubIdOf(mark.id) === except} onPick={onPlace} />
          ) : (
            <Place
              key={mark.id} mark={mark} width={view.width} height={view.height} roof={roof}
              oneLine={viewpoint === 'back-bowl' && mark.eleM !== undefined} hidden={hubIdOf(mark.id) === except} onPick={onPlace}
            />
          ))
        ),
      )}
      {you?.edgeDir && fix && (
        <EdgeName
          name="你"
          y={Math.min(view.height * 0.6, low - 88)}
          dir={you.edgeDir}
          paper
          onClick={() => {
            const { x, z } = handle.frame.toWorld(fix.lat, fix.lon);
            onViewpoint(zoneOf(handle.frame, x, z));
          }}
        />
      )}
    </div>
  );
}
