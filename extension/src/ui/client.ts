import { useSyncExternalStore } from 'react';
import { initialState, PANEL_PORT, type AppState, type Command, type CommandResult } from '../shared/types';

let state = initialState;
const listeners = new Set<() => void>();

/** Follows the service worker's state, and reconnects whenever Chrome restarts it. */
export function followState(): void {
  const port = chrome.runtime.connect({ name: PANEL_PORT });
  port.onMessage.addListener((next: AppState) => {
    // A restarted service worker starts empty. Keep showing what we had meanwhile.
    if (next.phase === 'loading' && state.phase !== 'loading') return;
    state = next;
    listeners.forEach((listener) => listener());
  });
  port.onDisconnect.addListener(() => setTimeout(followState, 250));
}

export function useAppState(): AppState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
  );
}

export async function send(command: Command): Promise<CommandResult> {
  try {
    return await chrome.runtime.sendMessage<Command, CommandResult>(command);
  } catch {
    return { ok: false, error: 'Something went wrong. Try again.' };
  }
}
