import { lineName } from '@/copy/screen';
import type { PickHit } from '@/world/types';
import type { Notice } from './uiState';

/** One line about what was just touched, with at most one thing to do about it. */
export function NoticeLine({ notice, onAction, onChoose }: { notice: Notice; onAction: () => void; onChoose: (hit: PickHit) => void }) {
  return (
    <div role="status" className="-my-4 flex min-h-14 items-center gap-x-2 text-body">
      {notice.text !== null && <p className="min-w-0">{notice.text}</p>}
      {notice.action && (
        <>
          <span aria-hidden="true">·</span>
          <button type="button" className="hit font-bold" onClick={onAction}>
            {notice.action.label}
          </button>
        </>
      )}
      {notice.choices && (
        <div className="live flex gap-x-6 overflow-x-auto">
          {notice.choices.map((hit) => (
            <button key={hit.id} type="button" className="hit" onClick={() => onChoose(hit)}>
              {hit.kind === 'hub' ? hit.name : lineName(hit.kind, hit.name, hit.grade)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
