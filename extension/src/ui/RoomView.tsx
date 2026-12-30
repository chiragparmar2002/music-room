import { useState } from 'react';
import { formatCode, inviteLink } from '../shared/invite';
import type { AppState, Person, Room } from '../shared/types';
import { Avatar, ErrorText, useCommand } from './parts';

export function RoomView({ state, room, me }: { state: AppState; room: Room; me: Person }) {
  const close = useCommand();
  return (
    <main>
      <header className="bar">
        <button className="quiet back" aria-label="Back to your rooms" title="Back to your rooms" disabled={close.busy} onClick={() => void close.run({ type: 'closeRoom' })}>
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M10 3 5 8l5 5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </button>
        <h1>{room.name}</h1>
      </header>
      {state.connection !== 'live' && (
        <p className="banner" role="status">Connection lost. Reconnecting…</p>
      )}
      <Invite code={room.invite_code} />
      <Members room={room} me={me} online={state.online} soundOn={state.soundOn} />
      <Leave roomId={room.id} />
    </main>
  );
}

function Invite({ code }: { code: string }) {
  const [copied, setCopied] = useState<'link' | 'code' | 'failed' | null>(null);
  async function copy(what: 'link' | 'code') {
    try {
      await navigator.clipboard.writeText(what === 'link' ? inviteLink(code) : formatCode(code));
      setCopied(what);
    } catch {
      setCopied('failed');
    }
    setTimeout(() => setCopied(null), 2000);
  }
  return (
    <section className="invite">
      <h2>Invite people</h2>
      <p className="code">{formatCode(code)}</p>
      <div className="field">
        <button onClick={() => void copy('link')}>{copied === 'link' ? 'Link copied' : 'Copy link'}</button>
        <button onClick={() => void copy('code')}>{copied === 'code' ? 'Code copied' : 'Copy code'}</button>
      </div>
      <ErrorText>{copied === 'failed' ? "Couldn't copy. Select the code above instead." : null}</ErrorText>
      <p className="muted">The link works for teammates who have this extension.</p>
    </section>
  );
}

function Members({ room, me, online, soundOn }: { room: Room; me: Person; online: string[]; soundOn: string[] }) {
  const isOnline = (person: Person) => online.includes(person.user_id);
  // Members arrive sorted by name, and sorting keeps that order within each group.
  const members = [...room.members].sort((a, b) => Number(isOnline(b)) - Number(isOnline(a)));
  return (
    <section>
      <h2>Members <span className="muted">{members.filter(isOnline).length} of {members.length} online</span></h2>
      <ul className="list">
        {members.map((person) => (
          <li key={person.user_id} className={isOnline(person) ? 'row' : 'row away'}>
            <Avatar person={person} />
            <span className="grow">{person.display_name}{person.user_id === me.user_id && <span className="muted"> (you)</span>}</span>
            <span className="status">
              {soundOn.includes(person.user_id) ? 'Sound on' : isOnline(person) ? 'Online' : 'Offline'}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Leave({ roomId }: { roomId: string }) {
  const [asking, setAsking] = useState(false);
  const { busy, error, run } = useCommand();
  if (!asking) return <button className="quiet leave" onClick={() => setAsking(true)}>Leave room</button>;
  return (
    <section className="leave">
      <p>Leave this room? You can come back with its invite code.</p>
      <div className="field">
        <button className="danger" disabled={busy} onClick={() => void run({ type: 'leaveRoom', roomId })}>Leave</button>
        <button disabled={busy} onClick={() => setAsking(false)}>Stay</button>
      </div>
      <ErrorText>{error}</ErrorText>
    </section>
  );
}
