import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { formatCode, parseInvite } from '../shared/invite';
import { send } from './client';
import { ErrorText } from './parts';
import './styles.css';

const code = parseInvite(location.hash.slice(1));
const { id: windowId } = await chrome.windows.getCurrent();

function JoinPage() {
  const [step, setStep] = useState<'ready' | 'joining' | 'joined' | 'signIn'>('ready');
  const [error, setError] = useState<string | null>(null);

  async function join(invite: string) {
    setStep('joining');
    setError(null);
    // Chrome only opens the side panel straight after a click, so this goes first.
    const opened = chrome.sidePanel.open({ windowId: windowId! }).then(() => true, () => false);
    const result = await send({ type: 'joinRoom', invite });
    if (!result.ok) {
      setError(result.error);
      setStep('ready');
      return;
    }
    if (!(await opened)) setError('Click the Team Music Room icon in the toolbar to open the side panel.');
    setStep(result.waitingForSignIn ? 'signIn' : 'joined');
  }

  if (!code) return <main className="centered"><h1>This invite link is incomplete</h1><p className="muted">Ask for a new one.</p></main>;
  return (
    <main className="centered">
      <img src="/icons/128.png" alt="" width="56" height="56" />
      {step === 'joined' || step === 'signIn' ? (
        <>
          <h1>{step === 'joined' ? "You're in" : 'One more step'}</h1>
          <p className="muted">
            {step === 'joined' ? 'The room is open in the side panel. You can close this tab.' : 'Sign in from the side panel and you will join the room.'}
          </p>
        </>
      ) : (
        <>
          <h1>Join a music room</h1>
          <p className="muted">You were invited with the code {formatCode(code)}.</p>
          <button className="primary" disabled={step === 'joining'} onClick={() => void join(code)}>
            {step === 'joining' ? 'Joining…' : 'Join room'}
          </button>
        </>
      )}
      <ErrorText>{error}</ErrorText>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><JoinPage /></StrictMode>);
