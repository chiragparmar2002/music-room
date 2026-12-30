// What the service worker and the side panel say to each other.

export interface Person {
  user_id: string;
  display_name: string;
  avatar_url: string | null;
}

export interface RoomSummary {
  id: string;
  name: string;
  member_count: number;
}

export interface Room {
  id: string;
  name: string;
  invite_code: string;
  version: number;
  server_time: string;
  members: Person[];
}

export type Account =
  | { approved: false; email: string }
  | { approved: true; email: string; profile: Person; rooms: RoomSummary[] };

export interface AppState {
  phase: 'loading' | 'signedOut' | 'notApproved' | 'ready';
  signingIn: boolean;
  email: string | null;
  me: Person | null;
  rooms: RoomSummary[];
  /** The open room, or null when showing the list of rooms. */
  room: Room | null;
  /** User IDs of people in the open room who are online, and who has sound on. */
  online: string[];
  soundOn: string[];
  connection: 'live' | 'connecting' | 'offline';
  /** An invite opened before signing in. Used as soon as sign-in finishes. */
  pendingInvite: string | null;
  /** Something that went wrong outside a button press, such as a waiting invite. */
  problem: string | null;
}

export const initialState: AppState = {
  phase: 'loading',
  signingIn: false,
  email: null,
  me: null,
  rooms: [],
  room: null,
  online: [],
  soundOn: [],
  connection: 'connecting',
  pendingInvite: null,
  problem: null,
};

export type Command =
  | { type: 'signIn' }
  | { type: 'signOut' }
  | { type: 'createRoom'; name: string }
  | { type: 'joinRoom'; invite: string }
  | { type: 'openRoom'; roomId: string }
  | { type: 'closeRoom' }
  | { type: 'leaveRoom'; roomId: string };

export type CommandResult =
  | { ok: true; waitingForSignIn?: boolean }
  | { ok: false; error: string };

/** Name of the connection each open side panel keeps to the service worker. */
export const PANEL_PORT = 'panel';
