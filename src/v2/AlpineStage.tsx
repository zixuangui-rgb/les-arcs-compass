/** The only module of the interface that pulls in `three`. App.tsx loads it lazily, after the still image. */
import { useEffect, useRef } from 'react';
import type { SkiDisplay, SkiGraph } from '@/engine/types';
import { AlpineWorld } from '@/world/AlpineWorld';
import type { PickHit, ViewpointId } from '@/world/types';
import type { FrameSnapshot, StageHandle } from './stage';

/** Read only, for scripts/capture-v2-portfolio.py: what the frame has really cost, and where the names really stand. */
export interface ArcDebug {
  getStats: () => ReturnType<AlpineWorld['getStats']>;
  landmarks: () => ReturnType<AlpineWorld['landmarks']>;
  project: AlpineWorld['project'];
}
declare global {
  interface Window {
    __arcDebug?: Readonly<ArcDebug>;
  }
}

export interface AlpineStageProps {
  graph: SkiGraph;
  display: SkiDisplay;
  initial: ViewpointId;
  reducedMotion: boolean;
  /** The still image is showing instead. */
  hidden: boolean;
  onReady: (handle: StageHandle) => void;
  onFrame: (frame: FrameSnapshot) => void;
  onViewpoint: (id: ViewpointId) => void;
  onTap: (hits: PickHit[]) => void;
  onLost: (count: number) => void;
  onRestored: () => void;
  onFail: (error: unknown) => void;
}

export default function AlpineStage(props: AlpineStageProps) {
  const { graph, display, reducedMotion, hidden } = props;
  const box = useRef<HTMLDivElement>(null);
  const world = useRef<AlpineWorld | null>(null);
  const latest = useRef(props);
  latest.current = props;

  useEffect(() => {
    const container = box.current;
    if (!container) return;
    const abort = new AbortController();
    let mine: AlpineWorld | null = null;
    AlpineWorld.create(
      {
        container,
        graph,
        display,
        baseUrl: import.meta.env.BASE_URL,
        initial: latest.current.initial,
        reducedMotion: latest.current.reducedMotion,
        onFrame: (landmarks, view) => mine && latest.current.onFrame({ landmarks, view, viewpoint: mine.viewpoint }),
        onViewpoint: (id) => latest.current.onViewpoint(id),
        onTap: (hits) => latest.current.onTap(hits),
        onContextLost: (count) => latest.current.onLost(count),
        onContextRestored: () => latest.current.onRestored(),
      },
      abort.signal,
    ).then(
      (made) => {
        if (abort.signal.aborted) {
          made.dispose();
          return;
        }
        mine = made;
        world.current = made;
        window.__arcDebug = Object.freeze({ getStats: () => made.getStats(), landmarks: () => made.landmarks(), project: (id: string) => made.project(id) });
        latest.current.onReady(made);
      },
      (error: unknown) => {
        if (!abort.signal.aborted) latest.current.onFail(error);
      },
    );
    return () => {
      abort.abort();
      mine?.dispose();
      world.current = null;
      delete window.__arcDebug;
    };
  }, [graph, display]);

  useEffect(() => world.current?.setReducedMotion(reducedMotion), [reducedMotion]);

  return <div ref={box} className="stage" style={{ visibility: hidden ? 'hidden' : 'visible' }} />;
}
