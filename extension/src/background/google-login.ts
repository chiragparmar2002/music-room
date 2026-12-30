import type { BackendConfig } from '../../manifest';
import { AppError } from './errors';

/** Opens Google's sign-in window and returns proof of who signed in. */
export async function signInWithGoogle(config: BackendConfig): Promise<{ idToken: string; nonce: string }> {
  if (!config.googleClientId) throw new AppError('google_not_set_up');
  const nonce = randomToken();
  const state = randomToken();
  const url = authUrl(config, chrome.identity.getRedirectURL(), await sha256(nonce), state);

  let redirect: string | undefined;
  try {
    redirect = await chrome.identity.launchWebAuthFlow({ url, interactive: true });
  } catch (error) {
    const closed = /did not approve|cancel/i.test(String(error));
    throw new AppError(closed ? 'sign_in_cancelled' : 'offline', error);
  }
  return { idToken: readIdToken(redirect ?? '', state), nonce };
}

/** Google gets only the hash. Supabase later checks it against the original. */
export function authUrl(config: BackendConfig, redirectUri: string, hashedNonce: string, state: string): string {
  const url = new URL(config.googleAuthUrl);
  url.search = new URLSearchParams({
    client_id: config.googleClientId,
    response_type: 'id_token',
    redirect_uri: redirectUri,
    scope: 'openid email profile',
    prompt: 'select_account',
    nonce: hashedNonce,
    state,
  }).toString();
  return url.href;
}

export function readIdToken(redirect: string, state: string): string {
  const answer = new URLSearchParams(redirect.split('#')[1] ?? '');
  if (answer.get('error') === 'access_denied') throw new AppError('sign_in_cancelled');
  const idToken = answer.get('id_token');
  if (!idToken || answer.get('state') !== state) {
    throw new AppError('unknown', new Error(`Google sign-in failed: ${answer.get('error') ?? 'unexpected answer'}`));
  }
  return idToken;
}

export async function sha256(text: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function randomToken(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(24)), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
