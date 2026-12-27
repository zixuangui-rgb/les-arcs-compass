import { signName } from '@/copy/screen';
import type { HubPoint } from '@/engine/types';
import type { Covered } from '@/world/framing';
import type { PlaceOffer } from './routeModel';
import { Surface } from './Surface';
import { FitName } from './text';

export interface PlaceSurfaceProps {
  hub: HubPoint;
  offer: PlaceOffer;
  onCover?: (covered: Covered | null) => void;
  onGo: () => void;
  onMeet: () => void;
}

export function PlaceSurface({ hub, offer, onCover, onGo, onMeet }: PlaceSurfaceProps) {
  const name = signName(hub.shortName);
  return (
    <Surface title={name} onCover={onCover}>
      <h2>
        <FitName>{name}</FitName>
      </h2>
      <p>{hub.meetSpot}</p>
      {offer.notes.map((note) => (
        <p key={note} className="text-note text-ink-2">
          {note}
        </p>
      ))}
      {(offer.go || offer.meet) && (
        <div className="flex justify-between gap-x-6">
          {offer.go && (
            <button type="button" className="hit font-bold" onClick={onGo}>
              去这里
            </button>
          )}
          {offer.meet && (
            <button type="button" className="hit" onClick={onMeet}>
              在这里碰头
            </button>
          )}
        </div>
      )}
    </Surface>
  );
}
