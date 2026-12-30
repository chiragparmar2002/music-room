import { createClient, REALTIME_SUBSCRIBE_STATES } from '@supabase/supabase-js';
import { backend } from '../shared/backend';
import type { Account, Room } from '../shared/types';
import { AppError, toAppError } from './errors';
import { signInWithGoogle } from './google-login';

const supabase = createClient(backend.supabaseUrl, backend.supabasePublishableKey, {
  auth: {
    // Service workers have no localStorage.
    storage: {
      getItem: async (key) => ((await chrome.storage.local.get(key))[key] as string | undefined) ?? null,
      setItem: (key, value) => chrome.storage.local.set({ [key]: value }),
      removeItem: (key) => chrome.storage.local.remove(key),
    },
    detectSessionInUrl: false,
  },
  realtime: {
    // Chrome stops a service worker after 30 quiet seconds. This keeps it awake
    // while a room is open.
    heartbeatIntervalMs: 20_000,
  },
});

/** False when signed out. Throws "offline" when a saved login cannot be renewed yet. */
export async function hasSession(): Promise<boolean> {
  const { data, error } = await supabase.auth.getSession();
  if (error && toAppError(error).code === 'offline') throw toAppError(error);
  return data.session !== null;
}

export async function signIn(): Promise<void> {
  const { idToken, nonce } = await signInWithGoogle(backend);
  const { error } = await supabase.auth.signInWithIdToken({ provider: 'google', token: idToken, nonce });
  if (error) throw toAppError(error);
}

export async function signOut(): Promise<void> {
  const { error } = await supabase.auth.signOut({ scope: 'local' });
  if (error) throw toAppError(error);
}

export function onSignedOut(callback: () => void): void {
  supabase.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_OUT') callback();
  });
}

async function call<T>(name: string, args?: Record<string, unknown>): Promise<T> {
  // Without this, an expired login would be sent as an anonymous request.
  if (!(await hasSession())) throw new AppError('signed_out');
  const result = await supabase.rpc(name, args);
  if (result.error) throw toAppError({ message: result.error.message, status: result.status });
  return result.data as T;
}

export const getMyAccount = () => call<Account>('get_my_account');
export const getRoom = (roomId: string) => call<Room>('get_room', { p_room_id: roomId });
export const createRoom = (name: string) => call<Room>('create_room', { p_name: name });
export const joinRoom = (code: string) => call<Room>('join_room', { p_code: code });
export const leaveRoom = (roomId: string) => call<null>('leave_room', { p_room_id: roomId });

export interface RoomEvents {
  /** Connected, or connected again: anything may have changed in between. */
  live: () => void;
  interrupted: () => void;
  changed: (version: number) => void;
  presence: (online: string[], soundOn: string[]) => void;
}

/** Joins the room's live channel and shows this person as online. Returns a way out. */
export async function connectToRoom(roomId: string, userId: string, events: RoomEvents): Promise<() => Promise<void>> {
  await supabase.realtime.setAuth();
  const channel = supabase.channel(`room:${roomId}`, {
    config: { private: true, presence: { key: userId } },
  });
  let open = true;
  channel
    .on('broadcast', { event: 'room_changed' }, ({ payload }) => {
      if (open) events.changed(Number((payload as { version?: number }).version));
    })
    .on('presence', { event: 'sync' }, () => {
      if (!open) return;
      const people = Object.entries(channel.presenceState<{ sound_on?: boolean }>());
      events.presence(
        people.map(([id]) => id),
        people.filter(([, devices]) => devices.some((device) => device.sound_on)).map(([id]) => id),
      );
    })
    .subscribe((status) => {
      if (!open) return;
      if (status === REALTIME_SUBSCRIBE_STATES.SUBSCRIBED) {
        void channel.track({ sound_on: false });
        events.live();
      } else {
        events.interrupted();
      }
    });
  return async () => {
    open = false;
    await supabase.removeChannel(channel);
    // Lets the service worker sleep. It has to finish before the next connection:
    // the library ignores a connect that arrives while it is still disconnecting.
    await supabase.realtime.disconnect();
  };
}
