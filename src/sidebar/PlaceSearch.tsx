import { useMemo, useState } from 'react';
import { candidateLabel, GPS_LINE } from '@/copy/gps';
import type { useGps } from '@/hooks/useResortState';
import { searchDestinations } from '@/routing/gateDestination';
import type { DestinationItem } from '@/routing/gateDestination';
import { isFresh } from '@/state/lastFix';
import { GradeBar, LiftMark, Section } from './parts';
import { originName, originOfCandidate } from './tripModel';
import type { Trip } from './useTrip';

export interface PlaceSearchProps {
  destinations: readonly DestinationItem[];
  trip: Trip;
  gps: ReturnType<typeof useGps>;
}

const QUICK: readonly [label: string, id: string][] = [
  ['Arc 1600', 'hub:arc-1600-front'],
  ['Arc 1800', 'hub:arc-1800-mille8'],
  ['Arc 1950', 'hub:arc-1950'],
  ['Arc 2000', 'hub:arc-2000-bowl'],
  ['Peisey-Vallandry', 'hub:plan-peisey'],
  ['Villaroger', 'hub:villaroger-base'],
  ['Aiguille Rouge', 'hub:aiguille-rouge-summit'],
];

/** More than this on one screen is no answer. The line below the list says how many are left. */
const SHOWN = 30;
/** Beyond this a fix says which side of the mountain, not which run. */
const POOR_FIX_M = 100;

const Mark = ({ item }: { item: DestinationItem }) =>
  item.kind === 'piste' ? <GradeBar grade={item.grade ?? 'unknown'} /> : item.kind === 'lift' ? <LiftMark /> : <span aria-hidden="true" className="grade-bar" />;

function gpsLine({ status, match, position }: PlaceSearchProps['gps']): string | null {
  if (status === 'locating') return GPS_LINE.locating;
  if (status === 'error') return `${GPS_LINE.failed}。查看定位权限，或点地图选出发地。`;
  if (match === null || position === null) return null;
  if (match.status === 'off_map') return `${GPS_LINE.off_map}。点地图选出发地。`;
  if (match.status === 'far') return `${GPS_LINE.far}。点地图选出发地。`;
  if (match.status === 'matched') return null;
  const { accuracyM } = position;
  const known = Number.isFinite(accuracyM) && accuracyM >= 0;
  const poor = !known ? '定位精度未知' : `${accuracyM > POOR_FIX_M ? '定位不准，' : ''}± ${Math.max(1, Math.round(accuracyM))} m`;
  return `${poor}。看现场牌子，选你在哪：`;
}

function OriginRow({ trip, gps }: Pick<PlaceSearchProps, 'trip' | 'gps'>) {
  const { origin } = trip;
  // Once a start has been taken from these candidates, or from anywhere else since, the question is answered.
  const [answered, setAnswered] = useState<number | null>(null);
  const fixAt = gps.position?.acquiredAtMs ?? null;
  const settled = gps.status === 'ready' && fixAt !== null && (answered === fixAt || origin.fix?.acquiredAtMs === fixAt);
  const line = settled ? null : gpsLine(gps);
  const candidates = !settled && gps.status === 'ready' && gps.match?.status === 'ambiguous' ? gps.match.candidates : [];
  return (
    <div>
      <p className="text-note text-ink-2">出发地</p>
      <p className="font-bold">{originName(origin, trip.trapClusterIds)}</p>
      {origin.fix && (
        <p className="text-note text-ink-2">{isFresh(origin.fix, Date.now()) ? `${origin.fix.acquiredClock} 定位` : `${origin.fix.acquiredClock} 的定位，已过 5 分钟，请重新定位`}</p>
      )}
      <div className="flex flex-wrap gap-x-5">
        <button type="button" className="word-btn" onClick={() => { setAnswered(null); trip.locate(); }}>
          定位
        </button>
        <button type="button" className="word-btn" onClick={() => trip.pickOnMap('origin')}>
          点地图
        </button>
        {trip.swap && (
          <button type="button" className="word-btn" onClick={trip.swap}>
            交换
          </button>
        )}
      </div>
      <div role="status">{line && <p className="text-note">{line}</p>}</div>
      {candidates.length > 0 && (
        <ul className="place-list">
          {candidates.map((c) => (
            <li key={`${c.kind}-${c.id}-${c.nodeId}`}>
              <button
                type="button"
                className="row-btn"
                onClick={() => {
                  setAnswered(fixAt);
                  trip.chooseOrigin(originOfCandidate(c, gps.position));
                }}
              >
                {c.kind === 'piste' ? <GradeBar grade={c.grade ?? 'unknown'} /> : c.kind === 'lift' ? <LiftMark /> : <span aria-hidden="true" className="grade-bar" />}
                {candidateLabel(c)}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function PlaceSearch({ destinations, trip, gps }: PlaceSearchProps) {
  const [query, setQuery] = useState('');
  const { destination, home } = trip;
  const hits = useMemo(() => searchDestinations(destinations, query), [destinations, query]);
  const go = (item: DestinationItem) => {
    setQuery('');
    trip.chooseDestination(item);
  };
  return (
    <Section title="从哪去哪">
      <OriginRow trip={trip} gps={gps} />
      <div className="hairline-top mt-2 pt-3">
        <label htmlFor="destination-search" className="text-note text-ink-2">
          想去哪
        </label>
        {destination && (
          <p className="flex items-baseline gap-x-2 pb-2">
            <Mark item={destination} />
            <span>
              <span className="font-bold">{destination.name}</span>
              <span className="block text-note text-ink-2">{destination.subtitle}</span>
            </span>
          </p>
        )}
        {/* type=text: the clear button of a search field looks different on every phone. */}
        <input
          id="destination-search"
          type="text"
          inputMode="search"
          enterKeyHint="search"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          className="search-field"
          placeholder="搜索雪道、缆车、村落，如 Arc 2000、Arpette"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {query.trim() === '' ? (
          <>
            <button type="button" className="home-btn" onClick={() => go(home)}>
              回 UCPA 1600
            </button>
            <div className="chip-row">
              {QUICK.map(([label, id]) => {
                const item = destinations.find((d) => d.id === id);
                return (
                  item && (
                    <button key={id} type="button" className="chip" onClick={() => go(item)}>
                      {label}
                    </button>
                  )
                );
              })}
            </div>
            <button type="button" className="word-btn" onClick={() => trip.pickOnMap('destination')}>
              在地图上点选终点
            </button>
          </>
        ) : (
          <div>
            <p role="status" className="py-2 text-note text-ink-2">
              {hits.length === 0 ? '没有找到。试试牌子上的法语名。' : `${hits.length} 个结果`}
            </p>
            <ul className="place-list">
              {hits.slice(0, SHOWN).map((item) => (
                <li key={item.id}>
                  <button type="button" className="row-btn" onClick={() => go(item)}>
                    <Mark item={item} />
                    <span>
                      <span className="block font-bold">{item.name}</span>
                      <span className="block text-note text-ink-2">{item.subtitle}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            {hits.length > SHOWN && <p className="py-2 text-note text-ink-2">还有 {hits.length - SHOWN} 个，多输几个字母</p>}
          </div>
        )}
      </div>
    </Section>
  );
}
