import { useState } from 'react';
import type { AppState } from '../shared/types';
import { Avatar, ErrorText, useCommand } from './parts';

export function RoomList({ state }: { state: AppState }) {
  const open = useCommand();
  const create = useCommand();
  const join = useCommand();
  const signOut = useCommand();
  const [name, setName] = useState('');
  const [invite, setInvite] = useState('');

  return (
    <main>
      <header className="bar">
        <h1>Your rooms</h1>
      </header>
      {state.connection === 'offline' && <p className="banner" role="status">Can't connect. Trying again…</p>}
      <ErrorText>{state.problem}</ErrorText>

      {state.rooms.length === 0 ? (
        <p className="empty">No rooms yet. Create one for your team, or join with an invite.</p>
      ) : (
        <ul className="list">
          {state.rooms.map((room) => (
            <li key={room.id}>
              <button className="row" disabled={open.busy} onClick={() => void open.run({ type: 'openRoom', roomId: room.id })}>
                <span className="grow">{room.name}</span>
                <span className="muted">{room.member_count === 1 ? 'Only you' : `${room.member_count} members`}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <ErrorText>{open.error}</ErrorText>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          void create.run({ type: 'createRoom', name });
        }}
      >
        <label htmlFor="name">Create a room</label>
        <div className="field">
          <input id="name" value={name} onChange={(event) => setName(event.target.value)} maxLength={60} placeholder="Design team" autoComplete="off" required />
          <button className="primary" disabled={create.busy}>Create</button>
        </div>
        <ErrorText>{create.error}</ErrorText>
      </form>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          void join.run({ type: 'joinRoom', invite });
        }}
      >
        <label htmlFor="invite">Join with an invite</label>
        <div className="field">
          <input id="invite" value={invite} onChange={(event) => setInvite(event.target.value)} placeholder="Link or code" autoComplete="off" spellCheck={false} required />
          <button disabled={join.busy}>Join</button>
        </div>
        <ErrorText>{join.error}</ErrorText>
      </form>

      {state.me && (
        <footer className="account">
          <Avatar person={state.me} />
          <span className="grow">
            {state.me.display_name}
            <small className="muted">{state.email}</small>
          </span>
          <button className="quiet" disabled={signOut.busy} onClick={() => void signOut.run({ type: 'signOut' })}>Sign out</button>
        </footer>
      )}
      <ErrorText>{signOut.error}</ErrorText>
    </main>
  );
}
