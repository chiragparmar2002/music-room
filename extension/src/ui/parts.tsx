import { useState } from 'react';
import type { Command, Person } from '../shared/types';
import { send } from './client';

/** Runs a command, remembering whether it is still going and what went wrong. */
export function useCommand() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run(command: Command): Promise<void> {
    setBusy(true);
    setError(null);
    const result = await send(command);
    setBusy(false);
    if (!result.ok) setError(result.error);
  }
  return { busy, error, run };
}

export function ErrorText({ children }: { children: string | null }) {
  return children ? <p className="error" role="alert">{children}</p> : null;
}

export function Avatar({ person }: { person: Person }) {
  const [broken, setBroken] = useState(false);
  return person.avatar_url && !broken ? (
    <img className="avatar" src={person.avatar_url} alt="" referrerPolicy="no-referrer" onError={() => setBroken(true)} />
  ) : (
    <span className="avatar" aria-hidden="true">{[...person.display_name][0]?.toUpperCase()}</span>
  );
}
