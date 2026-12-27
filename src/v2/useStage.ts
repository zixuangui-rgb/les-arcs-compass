/** Which picture is up, 3D or still, and one handle for whoever talks to it. */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { SkiDisplay, SkiGraph } from '@/engine/types';
import type { PickHit, ViewpointId } from '@/world/types';
import { FrameStore, hasWebgl2 } from './stage';
import type { FrameSnapshot, StageHandle } from './stage';
import { StillWorld } from './stillWorld';

/** After this many lost contexts the phone has made its point: the still image stays. */
const MAX_LOSSES = 1;

const REDUCED = '(prefers-reduced-motion: reduce)';
const subscribeReduced = (run: () => void) => {
  const query = window.matchMedia(REDUCED);
  query.addEventListener('change', run);
  return () => query.removeEventListener('change', run);
};
const useReducedMotion = () => useSyncExternalStore(subscribeReduced, () => window.matchMedia(REDUCED).matches, () => false);

export type Stage = ReturnType<typeof useStage>;

export function useStage(resort: { graph: SkiGraph; display: SkiDisplay } | null) {
  const [viewpoint, setViewpoint] = useState<ViewpointId>('front-core');
  const [still, setStill] = useState<StillWorld | null>(null);
  const [alpine, setAlpine] = useState<StageHandle | null>(null);
  /** The 3D picture has drawn its first frame and still has its context. */
  const [live, setLive] = useState(false);
  const [possible, setPossible] = useState(hasWebgl2);
  const [stillLift, setStillLift] = useState(0);
  const frames = useMemo(() => new FrameStore(), []);
  const reducedMotion = useReducedMotion();
  const tap = useRef<(hits: PickHit[]) => void>(() => {});
  const at = useRef(viewpoint);
  at.current = viewpoint;
  const up = useRef(false);

  useEffect(() => {
    const abort = new AbortController();
    StillWorld.load(import.meta.env.BASE_URL, at.current, abort.signal).then(setStill, () => {
      // Without the terrain there are no names on the picture. The words around it do not need it.
    });
    return () => abort.abort();
  }, []);

  const drawStill = useCallback(() => {
    if (still && !up.current) frames.set(still.snapshot());
  }, [still, frames]);

  useEffect(() => {
    if (!still) return;
    if (resort) still.attach(resort);
    still.onViewpoint = setViewpoint;
    still.onLift = setStillLift;
  }, [still, resort]);

  // The still image follows the 3D picture, so that it is the right one the moment it is needed.
  useEffect(() => {
    still?.goTo(viewpoint);
    drawStill();
  }, [still, viewpoint, live, drawStill, stillLift]);

  const setUp = useCallback((on: boolean) => {
    up.current = on;
    setLive(on);
  }, []);

  const alpineProps = {
    initial: viewpoint,
    reducedMotion,
    hidden: !live,
    onReady: (handle: StageHandle) => {
      handle.goTo(at.current, true);
      setAlpine(handle);
    },
    onFrame: (frame: FrameSnapshot) => {
      if (!up.current) setUp(true);
      frames.set(frame);
    },
    onViewpoint: setViewpoint,
    onTap: (hits: PickHit[]) => tap.current(hits),
    onLost: (count: number) => {
      setUp(false);
      if (count > MAX_LOSSES) setPossible(false);
    },
    onRestored: () => alpine?.goTo(at.current, true),
    onFail: () => {
      setUp(false);
      setAlpine(null);
      setPossible(false);
    },
  };

  const handle: StageHandle | null = live && alpine ? alpine : still;
  return {
    viewpoint,
    live: live && alpine !== null,
    possible,
    frames,
    handle,
    tap,
    alpineProps,
    stillProps: {
      viewpoint,
      world: still,
      lift: stillLift,
      covered: live,
      onResize: drawStill,
      onViewpoint: setViewpoint,
      onTap: (hits: PickHit[]) => tap.current(hits),
    },
    goTo: (id: ViewpointId) => (handle ? handle.goTo(id) : setViewpoint(id)),
  };
}
