/**
 * One union, one switch, one surface. Two sheets on top of each other cannot be written down in here.
 */
import type { DecodeResult } from '@/engine/types';
import type { PickHit } from '@/world/types';
import type { TicketView } from './meetupModel';
import type { Origin } from './routeModel';

/** One line on the mist. It stays until the next tap; nothing here runs on a timer. */
export interface Notice {
  text: string | null;
  action?:
    | { label: '改' }
    | { label: '撤销'; edgeIds: readonly string[]; origin?: Origin | null }
    | { label: '这里关了'; edgeIds: readonly string[]; name: string };
  /** Two lines under one finger: ask, do not guess. */
  choices?: readonly PickHit[];
}

export type ReceivedMeetup = Extract<DecodeResult, { ok: true }>;

/** `locate`: the start is unknown, the phone may answer. `choose`: somebody wants another start and decides alone. */
export type Ask = 'locate' | 'choose' | null;

export type UiState =
  | { kind: 'idle'; notice: Notice | null }
  | { kind: 'skill'; resume: Resumable }
  | { kind: 'place'; hubId: string }
  | { kind: 'route'; goal: string; ask: Ask; notice: Notice | null }
  | { kind: 'meetup'; hubId: string; editing: boolean; received: ReceivedMeetup | null }
  | { kind: 'ticket'; ticket: TicketView }
  | { kind: 'about' };

export type Resumable = Extract<UiState, { kind: 'idle' | 'route' | 'meetup' }>;

export const IDLE: UiState = { kind: 'idle', notice: null };

/** How many opaque sheets a state may put on the picture while the 3D mist is there to stand on. */
export const SOLID_SURFACES: Record<UiState['kind'], 0 | 1> = { idle: 0, skill: 0, place: 1, route: 0, meetup: 0, ticket: 1, about: 1 };

export const resumable = (state: UiState): Resumable =>
  state.kind === 'idle' || state.kind === 'route' || state.kind === 'meetup' ? state : { kind: 'idle', notice: null };

/** A tap on the sky or on blank snow, and Escape. A ticket goes only through its own `关闭`. */
export function dismiss(state: UiState, by: 'tap' | 'key'): UiState {
  switch (state.kind) {
    case 'skill':
      return state.resume;
    case 'ticket':
      return by === 'key' ? IDLE : state;
    case 'meetup':
      // A friend's appointment is not lost to a glove brushing the screen.
      return state.received && by === 'tap' ? state : state.editing ? { ...state, editing: false } : IDLE;
    case 'route':
      return state.notice ? { ...state, notice: null } : IDLE;
    default:
      return IDLE;
  }
}
