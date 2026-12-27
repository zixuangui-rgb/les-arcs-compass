import type { ReactNode } from 'react';
import type { CuratedInfo, PisteGrade } from '@/engine/types';
import { telHref } from '@/state/sosFormat';

const BAR: Record<PisteGrade, string> = {
  green: 'bg-piste-green',
  blue: 'bg-piste-blue',
  red: 'bg-piste-red',
  black: 'bg-piste-black',
  natur: 'bg-piste-natur',
  unknown: 'bg-piste-unknown',
};

/** The colour of the sign. The word for it always stands beside it. */
export const GradeBar = ({ grade }: { grade: PisteGrade }) => <span aria-hidden="true" className={`grade-bar ${BAR[grade]}`} />;

/** A cable between two stations. */
export const LiftMark = () => (
  <svg width="4" height="18" viewBox="0 0 4 18" aria-hidden="true" className="flex-none">
    <path d="M2 2v14" stroke="currentColor" strokeWidth="1" />
    <path d="M0 0h4v4H0zM0 14h4v4H0z" fill="currentColor" />
  </svg>
);

export const SignIcon = () => (
  <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true" className="flex-none">
    <path d="M5 17V1M5 2.5h8l3 3-3 3H5" stroke="currentColor" strokeWidth="1.6" />
  </svg>
);

export const Cross = () => (
  <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true" className="flex-none">
    <path d="M1 1l12 12M13 1 1 13" stroke="currentColor" strokeWidth="1.6" />
  </svg>
);

export function Toggle({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="toggle">
      <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

export const Section = ({ title, id, children }: { title: string; id?: string; children: ReactNode }) => (
  <section id={id} className="sidebar-section" aria-label={title}>
    {children}
  </section>
);

const Call = ({ label, phone }: { label: string; phone: string }) => (
  <a href={telHref(phone)} className="call-link">
    <span className="text-note text-ink-2">{label}</span>
    <span className="font-bold whitespace-nowrap underline">{phone.replace('(0)', '').replace(/\s+/g, ' ')}</span>
  </a>
);

/** Both numbers. The page that works without this one is a line in the foot of the drawer, always in sight. */
export const Rescue = ({ info }: { info: Pick<CuratedInfo, 'pisteRescuePhone' | 'emergencyPhone'> }) => (
  <div className="flex flex-wrap gap-x-6">
    <Call label="雪道救援" phone={info.pisteRescuePhone} />
    <Call label="欧洲急救" phone={info.emergencyPhone} />
  </div>
);
