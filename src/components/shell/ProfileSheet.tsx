import { useEffect, useId, useRef } from 'react';
import type { ReactNode } from 'react';
import type { Equipment, MaxGrade } from '@/engine/types';
import {
  CheckIcon,
  CloseIcon,
  PisteBadge,
  SkiIcon,
  SnowboardIcon,
} from '@/components/icons/AlpineIcons';

/** Green is not offered: green pistes alone never leave the 1600 side. */
export type SkillCeiling = Exclude<MaxGrade, 'green'>;

/** Field names match RouteOptions, so a profile spreads straight into the router. */
export interface SkiProfile {
  maxGrade: SkillCeiling;
  /** Only ever true together with maxGrade 'black', like the router. */
  includeNatur: boolean;
  equipment: Equipment;
  avoidDragLifts: boolean;
}

export const DEFAULT_PROFILE: SkiProfile = {
  maxGrade: 'blue',
  includeNatur: false,
  equipment: 'ski',
  avoidDragLifts: true,
};

export const CEILING_LABEL: Record<SkillCeiling, string> = {
  blue: '蓝道以内',
  red: '红道以内',
  black: '黑道全山',
};

export const EQUIPMENT_LABEL: Record<Equipment, string> = {
  ski: '双板',
  snowboard: '单板',
};

const CEILINGS: { value: SkillCeiling; detail: string }[] = [
  { value: 'blue', detail: '只走绿道和蓝道。第一次来，从这里开始。' },
  { value: 'red', detail: '加上红道。坡更陡，要能稳稳控制速度。' },
  { value: 'black', detail: '加上黑道。最陡，可能有雪包和硬雪。' },
];

const GEAR: { value: Equipment; Icon: typeof SkiIcon }[] = [
  { value: 'ski', Icon: SkiIcon },
  { value: 'snowboard', Icon: SnowboardIcon },
];

export interface ProfileSheetProps {
  open: boolean;
  profile: SkiProfile;
  /** Called on every tap, so the map and routes follow along. */
  onChange: (next: SkiProfile) => void;
  onClose: () => void;
}

/** Fills its nearest positioned ancestor; the host makes the rest `inert`. */
export function ProfileSheet({ open, ...props }: ProfileSheetProps) {
  return open ? <ProfilePanel {...props} /> : null;
}

function ProfilePanel({ profile, onChange, onClose }: Omit<ProfileSheetProps, 'open'>) {
  const id = useId();
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    panelRef.current?.focus({ preventScroll: true });
  }, []);

  const setCeiling = (maxGrade: SkillCeiling) =>
    onChange({ ...profile, maxGrade, includeNatur: maxGrade === 'black' && profile.includeNatur });

  const setEquipment = (equipment: Equipment) =>
    onChange({
      ...profile,
      equipment,
      avoidDragLifts: equipment === 'snowboard' ? true : profile.avoidDragLifts,
    });

  return (
    <div className="absolute inset-0 z-40 flex flex-col justify-end">
      <div aria-hidden="true" className="fade-in absolute inset-0 bg-ink/40" onClick={onClose} />

      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        tabIndex={-1}
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return;
          event.preventDefault(); // Handled here: the tab sheet below stays open.
          onClose();
        }}
        className="paper-sheet sheet-rise safe-x relative flex flex-col outline-none"
        style={{ maxHeight: 'calc(100% - 1.5rem - env(safe-area-inset-top, 0px))' }}
      >
        <header className="flex h-14 flex-none items-center justify-between pl-4 pr-1">
          <h2 id={`${id}-title`} className="text-title font-semibold">
            今天滑到哪一级？
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="press grid size-12 place-items-center rounded-paper active:bg-sunken"
          >
            <CloseIcon size={22} />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4">
          <fieldset className="m-0 border-0 p-0">
            <legend className="sr-only">最难滑到哪一级</legend>
            <div className="flex flex-col gap-2">
              {CEILINGS.map(({ value, detail }) => {
                const selected = profile.maxGrade === value;
                return (
                  <label
                    key={value}
                    className="press relative flex min-h-16 items-center gap-3 rounded-paper border border-line-strong bg-surface px-3 py-2 has-checked:border-pine has-checked:bg-pine-wash has-checked:ring-1 has-checked:ring-pine has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-ink"
                  >
                    <input
                      type="radio"
                      name={`${id}-ceiling`}
                      value={value}
                      checked={selected}
                      onChange={() => setCeiling(value)}
                      className="sr-only"
                    />
                    <PisteBadge grade={value} size={26} decorative className="flex-none" />
                    <span className="min-w-0 flex-1">
                      <span className="block text-body font-semibold">{CEILING_LABEL[value]}</span>
                      <span className="block text-label text-granite">{detail}</span>
                    </span>
                    {/* Always takes its space, so the text never rewraps on selection. */}
                    <CheckIcon
                      size={22}
                      className={`flex-none text-pine ${selected ? '' : 'invisible'}`}
                    />
                  </label>
                );
              })}
            </div>
          </fieldset>

          {profile.maxGrade === 'black' && (
            <SwitchRow
              checked={profile.includeNatur}
              onChange={(includeNatur) => onChange({ ...profile, includeNatur })}
              title={
                <>
                  含未压雪 <span lang="fr">Natur&apos;</span>
                </>
              }
              detail="压雪车不进去，雪面随天气变。至少两个人一起滑。"
            />
          )}

          <fieldset className="m-0 mt-5 border-0 p-0">
            <legend className="mb-2 p-0 text-body font-semibold">脚下踩的是</legend>
            <div className="grid grid-cols-2 gap-2">
              {GEAR.map(({ value, Icon }) => (
                <label
                  key={value}
                  className="press relative flex h-14 items-center justify-center gap-2 rounded-paper border border-line-strong bg-surface text-body font-semibold has-checked:border-pine has-checked:bg-pine-wash has-checked:ring-1 has-checked:ring-pine has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-ink"
                >
                  <input
                    type="radio"
                    name={`${id}-gear`}
                    value={value}
                    checked={profile.equipment === value}
                    onChange={() => setEquipment(value)}
                    className="sr-only"
                  />
                  <Icon size={24} />
                  {EQUIPMENT_LABEL[value]}
                  <CheckIcon
                    size={18}
                    className={`flex-none text-pine ${profile.equipment === value ? '' : 'invisible'}`}
                  />
                </label>
              ))}
            </div>
          </fieldset>

          <SwitchRow
            checked={profile.avoidDragLifts}
            onChange={(avoidDragLifts) => onChange({ ...profile, avoidDragLifts })}
            title={
              <>
                避开拖牵 <span lang="fr">Téléski</span>
              </>
            }
            detail={
              profile.equipment === 'snowboard'
                ? '选单板时自动打开。侧身被拖着走，新手很容易摔。'
                : '不走需要站着被拖上坡的缆车。会坐的话可以关掉。'
            }
          />

          <section className="mt-5 border-t border-line pt-4">
            <h3 className="text-body font-semibold">为什么初学也从蓝道开始</h3>
            <p className="tnum mt-1 text-label text-granite">
              Les Arcs 的绿道很少，一共约 5 km，从 UCPA 出发只能在 1600 附近打转。把
              1600、1800、1950 和 2000 连起来的是蓝道，约 108 km。
            </p>
            <p className="mt-2 text-label">
              还不会刹车和转弯？先跟教练在练习区学，学会了再上蓝道。
            </p>
            <p className="tnum mt-2 text-micro text-granite">
              里程按 OpenStreetMap 2026 年 12 月的数据估算。难度以现场标识为准。
            </p>
          </section>
        </div>

        <footer className="safe-bottom flex-none border-t border-line bg-surface">
          <div className="px-4 py-2">
            <button
              type="button"
              onClick={onClose}
              className="press h-14 w-full rounded-paper bg-ink text-title font-semibold text-white"
            >
              完成
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}

interface SwitchRowProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  title: ReactNode;
  detail: string;
}

function SwitchRow({ checked, onChange, title, detail }: SwitchRowProps) {
  const id = useId();
  return (
    <label className="mt-2 flex min-h-14 items-center gap-3 py-1">
      <span className="min-w-0 flex-1">
        <span id={`${id}-title`} className="block text-body font-semibold">
          {title}
        </span>
        <span id={`${id}-detail`} className="block text-label text-granite">
          {detail}
        </span>
      </span>
      <input
        type="checkbox"
        role="switch"
        className="switch"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-detail`}
      />
    </label>
  );
}
