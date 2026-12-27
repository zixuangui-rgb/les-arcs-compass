import { useSyncExternalStore } from 'react';
import type { GpsFix } from '@/state/lastFix';
import { zoneOf } from '@/world/viewpoint';
import type { LandmarkProjection, ViewpointId } from '@/world/types';
import { Arrow } from './glyphs';
import { hubIdOf } from './stage';
import type { FrameStore, StageHandle } from './stage';
import { Elevation } from './text';

/** A name whose foot is above this share of the picture stands in front of the sky alone. */
const SKY_UNTIL = 0.26;
const STEM_PX = 24;
const STEM_LOW_PX = 12;
/** Text to stem. */
const GAP_PX = 4;

function Place({ mark, height, oneLine, onPick }: { mark: LandmarkProjection; height: number; oneLine: boolean; onPick: (hubId: string) => void }) {
  const stem = oneLine ? STEM_LOW_PX : STEM_PX;
  const foot = mark.stemEndY - stem - GAP_PX;
  const paper = foot > SKY_UNTIL * height;
  const word = (text: string) => ({ className: 'name-text', 'data-paper': paper ? text : undefined, children: text });
  return (
    <>
      <svg className="absolute inset-0 h-full w-full overflow-visible" aria-hidden="true">
        <path d={`M${mark.stemEndX} ${foot + GAP_PX}V${mark.stemEndY - (mark.occluded ? 2.5 : 0)}`} stroke="var(--color-ink)" strokeWidth="1" />
        {/* Solid: it is here. Hollow: it is behind this ridge. */}
        {mark.occluded ? (
          <circle cx={mark.stemEndX} cy={mark.stemEndY} r="2.5" fill="none" stroke="var(--color-ink)" strokeWidth="1" />
        ) : (
          <circle cx={mark.stemEndX} cy={mark.stemEndY} r="1.5" fill="var(--color-ink)" />
        )}
      </svg>
      <button
        type="button"
        // The paper edge is a second copy of the word. It must not be read out twice.
        aria-label={mark.eleM === undefined ? mark.name : `${mark.name}，${Math.round(mark.eleM)} 米`}
        className="name items-center text-center"
        style={{ transform: `translate(${mark.stemEndX}px, ${foot}px) translate(-50%, -100%)` }}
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
  onPlace: (hubId: string) => void;
  onViewpoint: (id: ViewpointId) => void;
}

/** At most four names per viewpoint, and a still dot for the phone. */
export function LandmarksLayer({ frames, handle, fix, until, onPlace, onViewpoint }: LandmarksLayerProps) {
  const frame = useSyncExternalStore(frames.subscribe, frames.get, () => null);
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
      {shown && (
        <svg className="absolute inset-0 h-full w-full overflow-visible" role="img" aria-label="你在这里">
          <circle cx={you.x} cy={you.y} r={Math.max(you.radiusPx, 7)} fill="none" stroke="var(--color-ink)" strokeWidth="1" />
          <circle cx={you.x} cy={you.y} r="4.25" fill={you.occluded ? 'none' : 'var(--color-ink)'} stroke="#ffffff" strokeWidth="1.5" />
          {you.occluded && <circle cx={you.x} cy={you.y} r="3" fill="none" stroke="var(--color-ink)" strokeWidth="1" />}
        </svg>
      )}
      {landmarks.map((mark) =>
        mark.isEdgeHint ? (
          mark.y + 24 < low && (
            <EdgeName key={`edge-${mark.id}`} name={mark.name} y={mark.y} dir={mark.edgeDir ?? 'right'} paper onClick={() => followEdge(mark.id)} />
          )
        ) : (
          mark.inFrame && mark.stemEndY < low && (
            <Place key={mark.id} mark={mark} height={view.height} oneLine={viewpoint === 'back-bowl' && mark.eleM !== undefined} onPick={onPlace} />
          )
        ),
      )}
      {you?.edgeDir && fix && (
        <EdgeName
          name="你"
          y={view.height * 0.6}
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
