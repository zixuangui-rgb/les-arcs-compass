import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import type { SkiDisplay, SkiGraph } from '@/engine/types';
import { useResortState } from '@/hooks/useResortState';
import { WebGLErrorBoundary } from '@/v2/boundaries';
import { Compass } from '@/v2/Compass';
import { IdleShell } from '@/v2/IdleShell';
import { StillStage } from '@/v2/StillStage';
import { useStage } from '@/v2/useStage';

/** All of the 3D code, in a chunk of its own. The still image is on the screen before it is asked for. */
const AlpineStage = lazy(() => import('./v2/AlpineStage'));

interface ResortData {
  graph: SkiGraph;
  display: SkiDisplay;
}

/** Two chunks of their own, precached with the rest. TypeScript reads JSON enums as plain strings, hence the casts. */
async function loadResort(): Promise<ResortData> {
  const [graph, display] = await Promise.all([import('@/data/les-arcs-graph.json'), import('@/data/les-arcs-display.json')]);
  return { graph: graph.default as unknown as SkiGraph, display: display.default as unknown as SkiDisplay };
}

export default function App() {
  const resort = useResortState();
  const [data, setData] = useState<ResortData | null>(null);
  const [failed, setFailed] = useState(false);
  const [homeAsked, setHomeAsked] = useState(false);
  const stage = useStage(data);

  const load = useCallback(() => {
    setFailed(false);
    loadResort().then(setData, () => setFailed(true));
  }, []);
  useEffect(load, [load]);

  return (
    <main className="room">
      <StillStage {...stage.stillProps} />
      {data && stage.possible && (
        <WebGLErrorBoundary onError={stage.alpineProps.onFail}>
          <Suspense fallback={null}>
            <AlpineStage graph={data.graph} display={data.display} {...stage.alpineProps} />
          </Suspense>
        </WebGLErrorBoundary>
      )}
      {data ? (
        <Compass {...data} stage={stage} resort={resort} startHome={homeAsked} />
      ) : (
        <IdleShell profile={resort.profile} viewpoint={stage.viewpoint} failed={failed} onRetry={load} onViewpoint={stage.goTo} onHome={() => setHomeAsked(true)} />
      )}
    </main>
  );
}
