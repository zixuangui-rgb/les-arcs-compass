/**
 * Cartographic symbols on a 24 x 24 grid, 1.75 stroke, butt caps, mitred joins.
 * Icons are decorative by default; pass `title` when one stands without text.
 */
import type { ReactNode, SVGProps } from 'react';
import type { LiftType, PisteGrade } from '@/engine/types';

export interface AlpineIconProps extends Omit<SVGProps<SVGSVGElement>, 'children'> {
  size?: number;
  title?: string;
}

function a11y(title: string | undefined) {
  return title ? ({ role: 'img', 'aria-label': title } as const) : ({ 'aria-hidden': true } as const);
}

function Icon({ size = 24, title, children, ...rest }: AlpineIconProps & { children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="butt"
      strokeLinejoin="miter"
      overflow="visible"
      focusable="false"
      {...a11y(title)}
      {...rest}
    >
      {children}
    </svg>
  );
}

/* ---------- Mountain ---------- */

/** Aiguille Rouge: one leaning needle, a lower west shoulder, a shaded face. */
export function PeakMarkIcon(props: AlpineIconProps) {
  return (
    <Icon {...props}>
      <path d="M1.5 20.5L7.5 11.5L9.5 13.5L14 4L16.5 9.5L18 8.5L22.5 20.5Z" />
      <path d="M14 4L12.5 10.5L14.5 13L13 17" />
    </Icon>
  );
}

/* ---------- Lifts ---------- */

/** Télécabine: small closed cabin on a single rope. */
export function GondolaIcon(props: AlpineIconProps) {
  return (
    <Icon {...props}>
      <path d="M3 5.5L21 2.5" />
      <path d="M12 4V9" />
      <path d="M7 9H17L18.5 14.5L17 20.5H7L5.5 14.5Z" />
      <path d="M5.5 14.5H18.5M12 9V14.5" />
    </Icon>
  );
}

/** Téléphérique: large cabin and a carriage on a track rope. */
export function CableCarIcon(props: AlpineIconProps) {
  return (
    <Icon {...props}>
      <path d="M2 3H22" />
      <path d="M8 5.75H16" />
      <path d="M12 5.75V10" />
      <path d="M3 10H21V20.5H3Z" />
      <path d="M3 15H21M9 10V15M15 10V15" />
    </Icon>
  );
}

/** Télésiège: open chair seen from the side. */
export function ChairLiftIcon(props: AlpineIconProps) {
  return (
    <Icon {...props}>
      <path d="M3 3H21" />
      <path d="M12 3V7L8 10V16.5H17V20.5H20.5" />
      <path d="M8 12.5H15.5" />
    </Icon>
  );
}

/** Téléski: a T-bar that pulls you while your feet stay on the slope. */
export function DragLiftIcon(props: AlpineIconProps) {
  return (
    <Icon {...props}>
      <path d="M3 3H21" />
      <path d="M10 3L14 13.5" />
      <path d="M10.5 14.8L17.5 12.2" />
      <path d="M3 21L21 15.5" />
    </Icon>
  );
}

/** Funiculaire: stepped carriage on an inclined rail. */
export function FunicularIcon(props: AlpineIconProps) {
  return (
    <Icon {...props}>
      <path d="M5 16.5L17 10.5V4.5L5 10.5Z" />
      <path d="M9 14.5V8.5M13 12.5V6.5" />
      <circle cx="8" cy="16.5" r="1.4" />
      <circle cx="14" cy="13.5" r="1.4" />
      <path d="M2 21L22 11" />
    </Icon>
  );
}

/** Télémix: a cabin and an open chair on the same rope. */
export function MixedLiftIcon(props: AlpineIconProps) {
  return (
    <Icon {...props}>
      <path d="M1.5 3H22.5" />
      <path d="M6.5 3V8M2.5 8H10.5V18H2.5ZM2.5 13H10.5" />
      <path d="M18 3V7L14.5 9.5V15.5H20V19H22.5" />
    </Icon>
  );
}

/** Tapis roulant: a belt running up the slope on its rollers. */
export function MagicCarpetIcon(props: AlpineIconProps) {
  return (
    <Icon {...props}>
      <path d="M2.5 16L20.5 8L22 11.5L4 19.5Z" />
      <path d="M8 13.55L9.5 17.05M14 10.9L15.5 14.4" />
      <path d="M7 8.5L13.5 5.6M10.9 4L13.5 5.6L12.6 8.5" />
    </Icon>
  );
}

/** A cabin outline we cannot fill in. */
export function UnknownLiftIcon(props: AlpineIconProps) {
  return (
    <Icon {...props}>
      <path d="M3 3H21M12 3V7" />
      <path d="M4.5 7H19.5V21.5H4.5Z" strokeDasharray="3 2" />
      <path d="M9.75 12.25C9.75 9.5 14.25 9.5 14.25 12.25C14.25 14 12 14 12 16M12 17.25V19" />
    </Icon>
  );
}

const LIFT_ICON: Record<LiftType, typeof GondolaIcon> = {
  gondola: GondolaIcon,
  cable_car: CableCarIcon,
  chair_lift: ChairLiftIcon,
  mixed_lift: MixedLiftIcon,
  funicular: FunicularIcon,
  drag_lift: DragLiftIcon,
  magic_carpet: MagicCarpetIcon,
  unknown: UnknownLiftIcon,
};

export function LiftTypeIcon({ liftType, ...props }: AlpineIconProps & { liftType: LiftType }) {
  const Lift = LIFT_ICON[liftType];
  return <Lift {...props} />;
}

/** Navette: the free village bus. */
export function NavetteBusIcon(props: AlpineIconProps) {
  return (
    <Icon {...props}>
      <path d="M5 18H3V5H21V18H19M9 18H15" />
      <path d="M3 11.5H21M9 5V11.5M15 5V11.5" />
      <circle cx="7" cy="18" r="2" />
      <circle cx="17" cy="18" r="2" />
    </Icon>
  );
}

/* ---------- Home and gear ---------- */

/** UCPA 1600: A-frame chalet with crossed rafters. */
export function UcpaChaletIcon(props: AlpineIconProps) {
  return (
    <Icon {...props}>
      <path d="M13 2L3 20.5M11 2L21 20.5" />
      <path d="M1.5 20.5H22.5" />
      <path d="M9.75 20.5V14.5H14.25V20.5" />
    </Icon>
  );
}

export function SkiIcon(props: AlpineIconProps) {
  return (
    <Icon {...props}>
      <path d="M5 21.5L17 5.5C17.8 4.4 18.8 3.7 20.5 3.5" />
      <path d="M19 21.5L7 5.5C6.2 4.4 5.2 3.7 3.5 3.5" />
      <path d="M6.6 16L9.6 18.2M17.4 16L14.4 18.2" />
    </Icon>
  );
}

export function SnowboardIcon(props: AlpineIconProps) {
  return (
    <Icon {...props}>
      <g transform="rotate(35 12 12)">
        <rect x="8.5" y="1.5" width="7" height="21" rx="3.5" />
        <path d="M8.5 8.5H15.5M8.5 15.5H15.5" />
      </g>
    </Icon>
  );
}

/* ---------- Tabs and controls ---------- */

export function RouteIcon(props: AlpineIconProps) {
  return (
    <Icon {...props}>
      <circle cx="6" cy="19" r="2" />
      <path d="M8 19H14.5L17 14.5L9 10L11.5 5.5H15.5" />
      <circle cx="17.5" cy="5.5" r="2" />
    </Icon>
  );
}

/** Two lines coming down to one post. */
export function MeetupIcon(props: AlpineIconProps) {
  return (
    <Icon {...props}>
      <path d="M4 4L10.34 11.13M20 4L13.66 11.13" />
      <circle cx="12" cy="13" r="2.5" />
      <path d="M12 15.5V21M8 21H16" />
    </Icon>
  );
}

/** The cross on a first-aid hut. Takes the text colour, never red. */
export function RescueCrossIcon(props: AlpineIconProps) {
  return (
    <Icon {...props}>
      <path d="M9 3H15V9H21V15H15V21H9V15H3V9H9Z" />
    </Icon>
  );
}

/** @deprecated Use RescueCrossIcon. */
export const HelpRingIcon = RescueCrossIcon;

/** On foot, with one pole. */
export function WalkIcon(props: AlpineIconProps) {
  return (
    <Icon {...props}>
      <circle cx="13.5" cy="4" r="1.9" />
      <path d="M12.5 7.5L10.5 14L14 16.5L14.5 21.5" />
      <path d="M10.5 14L9 17.5L5.5 21" />
      <path d="M12.3 8.2L15 11.5L18.5 12" />
      <path d="M18.3 10L19.5 21.5" />
    </Icon>
  );
}

export function LocateIcon(props: AlpineIconProps) {
  return (
    <Icon {...props}>
      <circle cx="12" cy="12" r="6.5" />
      <circle cx="12" cy="12" r="2" fill="currentColor" stroke="none" />
      <path d="M12 1.5V5.5M12 18.5V22.5M1.5 12H5.5M18.5 12H22.5" />
    </Icon>
  );
}

export function PhoneIcon(props: AlpineIconProps) {
  return (
    <Icon {...props}>
      <path d="M3 3H9L11 8.5L8.5 10.5C9.6 12.7 11.3 14.4 13.5 15.5L15.5 13L21 15V21C11 21 3 13 3 3Z" />
    </Icon>
  );
}

export function LayersIcon(props: AlpineIconProps) {
  return (
    <Icon {...props}>
      <path d="M12 2.5L22 8L12 13.5L2 8Z" />
      <path d="M2 12L12 17.5L22 12" />
      <path d="M2 16L12 21.5L22 16" />
    </Icon>
  );
}

export function ShareIcon(props: AlpineIconProps) {
  return (
    <Icon {...props}>
      <path d="M8 9.5H4.5V21H19.5V9.5H16" />
      <path d="M12 15.5V3" />
      <path d="M7.5 7.5L12 3L16.5 7.5" />
    </Icon>
  );
}

export function WarningTriangleIcon(props: AlpineIconProps) {
  return (
    <Icon {...props}>
      <path d="M12 3.5L21.5 20.5H2.5Z" />
      <path d="M12 9.5V14.5M12 16V18" />
    </Icon>
  );
}

/** The name used in the Gate 3 synthesis. */
export const AlertIcon = WarningTriangleIcon;

/** Swap start and destination. */
export function SwapIcon(props: AlpineIconProps) {
  return (
    <Icon {...props}>
      <path d="M7 20V4M3 8.5L7 4.5L11 8.5" />
      <path d="M17 4V20M13 15.5L17 19.5L21 15.5" />
    </Icon>
  );
}

const CHEVRON = {
  up: 'M5 15L12 8L19 15',
  down: 'M5 9L12 16L19 9',
  right: 'M9 5L16 12L9 19',
} as const;

export function ChevronIcon({
  direction = 'down',
  ...props
}: AlpineIconProps & { direction?: keyof typeof CHEVRON }) {
  return (
    <Icon {...props}>
      <path d={CHEVRON[direction]} />
    </Icon>
  );
}

export function ChevronRightIcon(props: AlpineIconProps) {
  return <ChevronIcon {...props} direction="right" />;
}

export function CloseIcon(props: AlpineIconProps) {
  return (
    <Icon {...props}>
      <path d="M5 5L19 19M19 5L5 19" />
    </Icon>
  );
}

export function CheckIcon(props: AlpineIconProps) {
  return (
    <Icon {...props}>
      <path d="M4 12.5L9.5 18L20 6.5" />
    </Icon>
  );
}

/* ---------- Piste badge ---------- */

export const PISTE_LABEL: Record<PisteGrade, string> = {
  green: '绿道',
  blue: '蓝道',
  red: '红道',
  black: '黑道',
  natur: "未压雪 Natur'",
  unknown: '难度未知',
};

/** Shape carries the grade on its own; colour only repeats it. */
const PISTE_SHAPE: Record<PisteGrade, ReactNode> = {
  green: <circle cx="12" cy="12" r="8.75" fill="var(--color-piste-green)" />,
  blue: <rect x="3.75" y="3.75" width="16.5" height="16.5" rx="3.5" fill="var(--color-piste-blue)" />,
  red: <path d="M12 3L21.5 20H2.5Z" fill="var(--color-piste-red)" />,
  black: <path d="M12 2.5L21.5 12L12 21.5L2.5 12Z" fill="var(--color-piste-black)" />,
  natur: (
    <>
      <path d="M12 2.5L21.5 12L12 21.5L2.5 12Z" fill="var(--color-piste-casing)" />
      <path
        d="M12 3L21 12L12 21L3 12Z"
        fill="none"
        stroke="var(--color-piste-natur)"
        strokeWidth={2.5}
        strokeDasharray="4.2 2.164"
        strokeDashoffset={2.1}
      />
    </>
  ),
  unknown: (
    <>
      <circle
        cx="12"
        cy="12"
        r="8.75"
        fill="var(--color-piste-casing)"
        stroke="var(--color-granite)"
        strokeWidth={2}
      />
      <path
        d="M9.25 9.75C9.25 6.5 14.75 6.5 14.75 9.75C14.75 12 12 11.75 12 14M12 15.5V17.5"
        fill="none"
        stroke="var(--color-granite)"
        strokeWidth={2}
      />
    </>
  ),
};

export interface PisteBadgeProps extends AlpineIconProps {
  grade: PisteGrade;
  /** Set when the grade is already written next to the badge. */
  decorative?: boolean;
}

export function PisteBadge({
  grade,
  decorative = false,
  size = 20,
  title,
  ...rest
}: PisteBadgeProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      stroke="var(--color-piste-casing)"
      strokeWidth={2.5}
      strokeLinejoin="round"
      paintOrder="stroke"
      focusable="false"
      {...a11y(decorative ? undefined : (title ?? PISTE_LABEL[grade]))}
      {...rest}
    >
      {PISTE_SHAPE[grade]}
    </svg>
  );
}

/** @deprecated Use PisteBadge. Only one of the shapes is a diamond. */
export const PisteDiamondBadge = PisteBadge;
/** @deprecated Use PisteBadgeProps. */
export type PisteDiamondBadgeProps = PisteBadgeProps;

/* ---------- Map corner ---------- */

/** North arrow. The base map is north-up, so it never rotates. */
export function CompassRoseSvg({ size = 56, title = '上方是北', ...rest }: AlpineIconProps) {
  return (
    <svg
      viewBox="0 0 64 64"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1}
      focusable="false"
      {...a11y(title)}
      {...rest}
    >
      <circle cx="32" cy="38" r="19" />
      <circle cx="32" cy="38" r="16.5" strokeWidth={0.5} />
      <path d="M51 38H46M13 38H18M32 57V52" />
      <path d="M45.44 24.56L43.67 26.33M18.56 24.56L20.33 26.33M45.44 51.44L43.67 49.67M18.56 51.44L20.33 49.67" />
      <path d="M32 16L37 38H32Z" fill="currentColor" />
      <path d="M32 16L27 38H32Z" fill="var(--color-surface)" />
      <path d="M27 38L32 50L37 38" fill="var(--color-surface)" />
      <path d="M28.5 12V3L35.5 12V3" strokeWidth={1.75} strokeLinejoin="bevel" />
    </svg>
  );
}
