import { ErrorText, useCommand } from './parts';

export function SignedOut({ signingIn, invited }: { signingIn: boolean; invited: boolean }) {
  const { busy, error, run } = useCommand();
  const waiting = busy || signingIn;
  return (
    <main className="centered">
      <img src="/icons/128.png" alt="" width="56" height="56" />
      <h1>Team Music Room</h1>
      <p className="muted">
        {invited ? 'Sign in to join the room you were invited to.' : 'One shared YouTube queue for the whole team.'}
      </p>
      <button className="primary" disabled={waiting} onClick={() => void run({ type: 'signIn' })}>
        {waiting ? 'Waiting for Google…' : 'Continue with Google'}
      </button>
      <ErrorText>{error}</ErrorText>
    </main>
  );
}

export function NotApproved({ email }: { email: string | null }) {
  const { busy, error, run } = useCommand();
  return (
    <main className="centered">
      <h1>You're not on the list yet</h1>
      <p className="muted">
        Ask whoever runs Team Music Room to approve {email ? <strong>{email}</strong> : 'your account'}, then open this panel again.
      </p>
      <button disabled={busy} onClick={() => void run({ type: 'signOut' })}>Use another account</button>
      <ErrorText>{error}</ErrorText>
    </main>
  );
}
