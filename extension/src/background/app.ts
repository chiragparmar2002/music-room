import { parseInvite } from '../shared/invite';
import { initialState, type AppState, type Command, type CommandResult, type Room } from '../shared/types';
import * as api from './api';
import { AppError, toAppError } from './errors';

const RETRY_MS = 5_000;
/** Reloading or moving the side panel should not look like leaving. */
const PANEL_CLOSED_MS = 2_000;

/**
 * Everything the extension knows. The side panels only show this state and send
 * commands. Chrome can stop the service worker at any time, so anything that has
 * to survive is in chrome.storage or the database.
 */
export class App {
  #state: AppState = initialState;
  #panels = new Set<chrome.runtime.Port>();
  #disconnect: (() => Promise<void>) | null = null;
  /** Connects and disconnects one after the other, never at the same time. */
  #connecting: Promise<void> = Promise.resolve();
  #retry: ReturnType<typeof setTimeout> | undefined;
  #refreshing = false;
  #refreshAgain = false;
  #connectedTo: string | null = null;
  #loadedAt = 0;
  readonly #started: Promise<void>;

  constructor() {
    api.onSignedOut(() => this.#showSignedOut());
    this.#started = this.#start();
  }

  // Side panels ---------------------------------------------------------------

  addPanel(port: chrome.runtime.Port): void {
    this.#panels.add(port);
    port.postMessage(this.#state);
    port.onDisconnect.addListener(() => {
      this.#panels.delete(port);
      if (this.#panels.size === 0) setTimeout(() => this.#updateConnection(), PANEL_CLOSED_MS);
    });
    if (this.#panels.size === 1) {
      void this.#started.then(() => {
        this.#updateConnection();
        // Rooms or approval may have changed while no panel was open.
        if (Date.now() - this.#loadedAt > RETRY_MS) return this.#loadAccount();
      });
    }
  }

  #set(change: Partial<AppState>): void {
    this.#state = { ...this.#state, ...change };
    for (const port of this.#panels) port.postMessage(this.#state);
  }

  // Commands --------------------------------------------------------------------

  async run(command: Command): Promise<CommandResult> {
    await this.#started;
    if (this.#state.problem) this.#set({ problem: null });
    try {
      return (await this.#execute(command)) ?? { ok: true };
    } catch (failure) {
      const error = toAppError(failure);
      this.#react(error);
      return { ok: false, error: error.message };
    }
  }

  async #execute(command: Command): Promise<CommandResult | void> {
    switch (command.type) {
      case 'signIn':
        if (this.#state.signingIn) return;
        this.#set({ signingIn: true });
        try {
          await api.signIn();
        } finally {
          this.#set({ signingIn: false });
        }
        return this.#loadAccount();
      case 'signOut':
        await api.signOut();
        return this.#showSignedOut();
      case 'createRoom':
        await this.#enterRoom(await api.createRoom(command.name));
        return this.#loadAccount();
      case 'joinRoom': {
        const code = parseInvite(command.invite);
        if (!code) throw new AppError('invalid_invite');
        if (this.#state.phase !== 'ready') {
          await this.#rememberInvite(code);
          return { ok: true, waitingForSignIn: true };
        }
        await this.#enterRoom(await api.joinRoom(code));
        return this.#loadAccount();
      }
      case 'openRoom':
        return this.#enterRoom(await api.getRoom(command.roomId));
      case 'closeRoom':
        return this.#exitRoom();
      case 'leaveRoom':
        await api.leaveRoom(command.roomId);
        await this.#exitRoom();
        return this.#loadAccount();
    }
  }

  // Account -----------------------------------------------------------------------

  async #start(): Promise<void> {
    const { pendingInvite } = await chrome.storage.session.get<{ pendingInvite?: string }>('pendingInvite');
    this.#set({ pendingInvite: pendingInvite ?? null });
    await this.#loadAccount();
  }

  /** Reads who is signed in and their rooms, then reopens the last room. */
  async #loadAccount(): Promise<void> {
    clearTimeout(this.#retry);
    try {
      if (!(await api.hasSession())) return this.#showSignedOut();
      const account = await api.getMyAccount();
      if (!account.approved) {
        this.#set({ ...initialState, phase: 'notApproved', email: account.email });
        return this.#updateConnection();
      }
      this.#loadedAt = Date.now();
      this.#set({ phase: 'ready', email: account.email, me: account.profile, rooms: account.rooms });
      if (!this.#state.room) this.#set({ connection: 'connecting' });

      const invite = this.#state.pendingInvite;
      if (invite) {
        await this.#rememberInvite(null);
        try {
          await this.#execute({ type: 'joinRoom', invite });
        } catch (failure) {
          const error = toAppError(failure);
          this.#react(error);
          this.#set({ problem: error.message });
        }
      } else if (!this.#state.room) {
        const { activeRoomId } = await chrome.storage.local.get<{ activeRoomId?: string }>('activeRoomId');
        if (account.rooms.some((room) => room.id === activeRoomId)) {
          await this.#enterRoom(await api.getRoom(activeRoomId!));
        }
      }
    } catch (failure) {
      this.#react(toAppError(failure));
    }
  }

  async #rememberInvite(code: string | null): Promise<void> {
    await chrome.storage.session.set({ pendingInvite: code });
    this.#set({ pendingInvite: code });
  }

  #showSignedOut(): void {
    this.#set({ ...initialState, phase: 'signedOut', pendingInvite: this.#state.pendingInvite });
    this.#updateConnection();
  }

  /** Some problems change what should be on screen, whoever ran into them. */
  #react(error: AppError): void {
    switch (error.code) {
      case 'signed_out':
        return this.#showSignedOut();
      case 'not_approved':
        // Refused at sign-in: stay on the sign-in screen, which shows the message.
        if (this.#state.phase !== 'signedOut') {
          this.#set({ ...initialState, phase: 'notApproved', email: this.#state.email });
          this.#updateConnection();
        }
        return;
      case 'not_a_member':
        void this.#exitRoom().then(() => this.#loadAccount());
        return;
      case 'offline':
        this.#set({ connection: 'offline' });
        clearTimeout(this.#retry);
        // An open room reconnects by itself, which reloads it.
        if (this.#panels.size > 0 && !this.#state.room && this.#state.phase !== 'signedOut') {
          this.#retry = setTimeout(() => void this.#loadAccount(), RETRY_MS);
        }
        return;
      case 'unknown':
        console.error(error.cause ?? error);
    }
  }

  // The open room --------------------------------------------------------------------

  async #enterRoom(room: Room): Promise<void> {
    await chrome.storage.local.set({ activeRoomId: room.id });
    const sameRoom = this.#state.room?.id === room.id;
    this.#set(sameRoom ? { room } : { room, online: [], soundOn: [], connection: 'connecting' });
    if (!sameRoom) this.#updateConnection();
  }

  async #exitRoom(): Promise<void> {
    await chrome.storage.local.remove('activeRoomId');
    this.#set({ room: null, online: [], soundOn: [], connection: 'connecting' });
    this.#updateConnection();
  }

  async #refreshRoom(): Promise<void> {
    if (this.#refreshing) {
      this.#refreshAgain = true;
      return;
    }
    this.#refreshing = true;
    try {
      do {
        this.#refreshAgain = false;
        const id = this.#state.room?.id;
        if (!id) return;
        const room = await api.getRoom(id);
        const current = this.#state.room;
        if (current?.id === id && room.version >= current.version) this.#set({ room });
      } while (this.#refreshAgain);
    } catch (failure) {
      this.#react(toAppError(failure));
    } finally {
      this.#refreshing = false;
    }
  }

  /** Being connected means being shown as online, so only do it with a panel open. */
  #updateConnection(): void {
    const wanted = () => (this.#panels.size > 0 && this.#state.me && this.#state.room?.id) || null;
    this.#connecting = this.#connecting.then(async () => {
      const roomId = wanted();
      if (roomId === this.#connectedTo) return;
      if (this.#state.room) this.#set({ online: [], soundOn: [], connection: 'connecting' });
      await this.#disconnect?.();
      this.#disconnect = null;
      this.#connectedTo = null;
      if (!roomId) return;
      this.#connectedTo = roomId;
      this.#disconnect = await api.connectToRoom(roomId, this.#state.me!.user_id, {
        live: () => {
          this.#set({ connection: 'live' });
          void this.#refreshRoom();
        },
        interrupted: () => {
          this.#set({ connection: 'offline' });
          // If we were removed rather than cut off, this finds out.
          void this.#refreshRoom();
        },
        changed: (version) => {
          if (version > (this.#state.room?.version ?? 0)) void this.#refreshRoom();
        },
        presence: (online, soundOn) => this.#set({ online, soundOn }),
      });
    }).catch((failure: unknown) => {
      this.#connectedTo = null;
      this.#react(toAppError(failure));
    });
  }
}
