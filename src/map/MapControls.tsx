import { useEffect, useRef, useState } from 'react';
import type { JumpToOptions, Map as MapLibreMap } from 'maplibre-gl';
import type { SkiMap3DProps } from './types';

/** From 1600 up along the ridge: the view the map opens with. */
export const SCENIC = { bearing: 143, pitch: 55 } as const;
const NORTH_UP = { bearing: 0, pitch: 0 } as const;
/** Flatter than this is a plan, not a view. */
const FLAT_BELOW = 25;

export const reducedMotion = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function moveCamera(map: MapLibreMap, camera: JumpToOptions, duration = 600): void {
  if (reducedMotion()) map.jumpTo(camera);
  else map.easeTo({ ...camera, duration });
}

/** The same height as `.sidebar-trigger` on the other side. */
const COLUMN = {
  top: 'max(env(safe-area-inset-top, 0px) + 12px, 14px)',
  right: 'max(env(safe-area-inset-right, 0px), 14px)',
};
const BUTTON = 'min-h-[44px] w-[44px] flex-col items-center justify-center border border-ink/18 bg-alabaster text-ink';
/** Fingers have pinching. */
const MOUSE_ONLY = `hidden [@media(hover:hover)_and_(pointer:fine)]:flex ${BUTTON}`;

const GPS_LABEL: Record<SkiMap3DProps['gpsStatus'], string> = {
  idle: '显示我的位置', locating: '正在定位', ready: '显示我的位置，已定位', error: '定位失败，再试一次',
};

interface MapControlsProps {
  map: MapLibreMap | null;
  gpsStatus: SkiMap3DProps['gpsStatus'];
  sidebarOpen: boolean;
  onRequestGps: () => void;
}

export function MapControls({ map, gpsStatus, sidebarOpen, onRequestGps }: MapControlsProps) {
  const needle = useRef<SVGGElement>(null);
  const [view, setView] = useState<{ flat: boolean; scenic: boolean }>({ flat: false, scenic: true });

  useEffect(() => {
    if (!map) return;
    // Straight to the element: a render of the whole column for every degree would be felt in the fingers.
    const turn = () => needle.current?.setAttribute('transform', `rotate(${-map.getBearing()} 12 12)`);
    const read = () => {
      const flat = map.getPitch() <= FLAT_BELOW;
      const scenic = !flat && Math.abs(map.getBearing() - SCENIC.bearing) < 6;
      setView((prev) => (prev.flat === flat && prev.scenic === scenic ? prev : { flat, scenic }));
    };
    const onRotate = () => {
      turn();
      read();
    };
    onRotate();
    map.on('rotate', onRotate);
    map.on('pitch', read);
    return () => {
      map.off('rotate', onRotate);
      map.off('pitch', read);
    };
  }, [map]);

  const next = view.scenic ? '切换到 2D，正北朝上' : '回到默认视角';
  return (
    // Beside the open drawer of a phone only half of each button would be left.
    <div className={`absolute z-[3] flex flex-col gap-[8px] ${sidebarOpen ? 'max-[959px]:hidden' : ''}`} style={COLUMN}>
      <button
        type="button"
        className={`flex py-[4px] ${BUTTON}`}
        aria-label={`当前 ${view.flat ? '2D' : '3D'}，${next}`}
        onClick={() => map && moveCamera(map, view.scenic ? NORTH_UP : SCENIC)}
      >
        <svg width="26" height="26" viewBox="0 0 24 24" aria-hidden="true">
          <g ref={needle} transform={`rotate(${-SCENIC.bearing} 12 12)`}>
            <path d="M12 1.5 16 12H8Z" fill="#B3262B" />
            <path d="M12 22.5 8 12h8Z" fill="#FFFFFF" stroke="#121C26" strokeWidth="1.2" strokeLinejoin="round" />
          </g>
        </svg>
        <span className="text-note leading-[16px] font-bold">{view.flat ? '2D' : '3D'}</span>
      </button>

      <button
        type="button"
        className={`flex ${BUTTON} ${gpsStatus === 'locating' ? 'opacity-60' : ''}`}
        aria-label={GPS_LABEL[gpsStatus]}
        aria-busy={gpsStatus === 'locating'}
        onClick={onRequestGps}
      >
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <circle cx="12" cy="12" r="6.5" />
          <path d="M12 1.5v6M12 16.5v6M1.5 12h6M16.5 12h6" />
          {gpsStatus === 'ready' && <circle cx="12" cy="12" r="3" fill="#1459B3" stroke="none" />}
          {gpsStatus === 'error' && <path d="M4 4 20 20" stroke="#B3262B" strokeWidth="2.4" />}
        </svg>
      </button>

      <button type="button" className={MOUSE_ONLY} aria-label="放大" onClick={() => map?.zoomIn()}>
        <svg width="20" height="20" viewBox="0 0 20 20" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M3 10h14M10 3v14" />
        </svg>
      </button>
      <button type="button" className={MOUSE_ONLY} aria-label="缩小" onClick={() => map?.zoomOut()}>
        <svg width="20" height="20" viewBox="0 0 20 20" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M3 10h14" />
        </svg>
      </button>
    </div>
  );
}
