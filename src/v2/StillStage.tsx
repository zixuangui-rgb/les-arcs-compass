import { useEffect, useRef, useState } from 'react';
import type { PickHit, ViewpointId } from '@/world/types';
import { NEIGHBOURS } from './stage';
import type { Direction } from './stage';
import type { StillWorld } from './stillWorld';

/** Below this a finger has tapped, not swiped. */
const TAP_PX = 12;
/** Touches this close to the edge belong to the system's back gesture. */
const SYSTEM_EDGE_PX = 24;

export interface StillStageProps {
  viewpoint: ViewpointId;
  world: StillWorld | null;
  /** The 3D picture is on top and takes the fingers. */
  covered: boolean;
  /** CSS px that the picture gives way to the words below. */
  lift: number;
  onResize: () => void;
  onViewpoint: (id: ViewpointId) => void;
  onTap: (hits: PickHit[]) => void;
}

/** The first frame, and the whole mountain where there is no WebGL. Terrain, air and houses, never a piste. */
export function StillStage({ viewpoint, world, covered, lift, onResize, onViewpoint, onTap }: StillStageProps) {
  const box = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState<readonly ViewpointId[]>([viewpoint]);
  if (!seen.includes(viewpoint)) setSeen([...seen, viewpoint]);

  useEffect(() => {
    const el = box.current;
    if (!el || !world) return;
    const measure = () => {
      if (el.clientWidth === 0 || el.clientHeight === 0) return;
      world.resize(el.clientWidth, el.clientHeight);
      onResize();
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [world, onResize]);

  const down = useRef<{ id: number; x: number; y: number } | null>(null);
  return (
    <div
      ref={box}
      className="stage"
      aria-hidden="true"
      onPointerDown={(e) => {
        // A second finger is no swipe.
        down.current = down.current || covered ? null : { id: e.pointerId, x: e.clientX, y: e.clientY };
      }}
      onPointerCancel={() => {
        down.current = null;
      }}
      onPointerUp={(e) => {
        const from = down.current;
        down.current = null;
        if (!from || from.id !== e.pointerId) return;
        const [dx, dy] = [e.clientX - from.x, e.clientY - from.y];
        if (Math.max(Math.abs(dx), Math.abs(dy)) <= TAP_PX) {
          const r = e.currentTarget.getBoundingClientRect();
          onTap(world?.pickAll(e.clientX - r.left, e.clientY - r.top) ?? []);
          return;
        }
        const across = Math.abs(dx) > Math.abs(dy);
        if (across && (from.x < SYSTEM_EDGE_PX || from.x > window.innerWidth - SYSTEM_EDGE_PX)) return;
        // The finger pulls the mountain: to the left brings in what lies on the right, downwards what lies above.
        const way: Direction = across ? (dx < 0 ? 'right' : 'left') : dy > 0 ? 'up' : 'down';
        const to = NEIGHBOURS[viewpoint][way];
        if (to) onViewpoint(to);
      }}
    >
      {seen.map((id) => (
        <img
          key={id}
          src={`${import.meta.env.BASE_URL}stills-v2/${id}.webp`}
          alt=""
          draggable={false}
          className="still"
          style={{ opacity: id === viewpoint ? 1 : 0, top: -lift }}
        />
      ))}
      {lift > 0 && <div className="roof" />}
    </div>
  );
}
