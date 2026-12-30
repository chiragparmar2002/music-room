import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { followState, useAppState } from './client';
import { NotApproved, SignedOut } from './SignIn';
import { RoomList } from './RoomList';
import { RoomView } from './RoomView';
import './styles.css';

function Panel() {
  const state = useAppState();
  switch (state.phase) {
    case 'loading':
      return (
        <main className="centered" aria-busy="true">
          <span className="bars" aria-hidden="true"><i /><i /><i /></span>
          <p className="muted">
            {state.connection === 'offline' ? "Can't connect. Trying again…" : 'Opening your music room…'}
          </p>
        </main>
      );
    case 'signedOut':
      return <SignedOut signingIn={state.signingIn} invited={state.pendingInvite !== null} />;
    case 'notApproved':
      return <NotApproved email={state.email} />;
    case 'ready':
      return state.room && state.me
        ? <RoomView key={state.room.id} state={state} room={state.room} me={state.me} />
        : <RoomList state={state} />;
  }
}

followState();
createRoot(document.getElementById('root')!).render(<StrictMode><Panel /></StrictMode>);
