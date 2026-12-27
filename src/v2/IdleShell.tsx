import type { SkiProfile } from '@/state/profile';
import type { ViewpointId } from '@/world/types';
import { BottomAnchors } from './BottomAnchors';
import { MistStrip } from './MistStrip';
import { TopBar } from './TopBar';

const nothing = () => {};

/** Second 0: the final picture and its three words, before a single byte of piste data has arrived. */
export function IdleShell({ profile, viewpoint, failed, onRetry, onViewpoint, onHome }: {
  profile: SkiProfile;
  viewpoint: ViewpointId;
  failed: boolean;
  onRetry: () => void;
  onViewpoint: (id: ViewpointId) => void;
  onHome: () => void;
}) {
  return (
    <div className="overlay">
      <TopBar profile={profile} open={false} viewpoint={viewpoint} onOpen={nothing} onProfile={nothing} onViewpoint={onViewpoint} />
      {failed && (
        <MistStrip solid label="提示">
          <p role="alert">
            雪道数据没加载出来。
            <button type="button" className="hit font-bold" onClick={onRetry}>
              再试一次
            </button>
          </p>
        </MistStrip>
      )}
      <BottomAnchors deadline={null} footnote={null} onHome={onHome} onSos={nothing} onAbout={null} />
    </div>
  );
}
