import { describe, expect, it } from 'vitest';
import { authUrl, readIdToken, sha256 } from './google-login';

const config = {
  supabaseUrl: 'https://project.supabase.co',
  supabasePublishableKey: 'key',
  googleClientId: 'client.apps.googleusercontent.com',
  googleAuthUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
};

describe('Google sign-in', () => {
  it('asks Google for an ID token with the hashed nonce', () => {
    const url = new URL(authUrl(config, 'https://abc.chromiumapp.org/', 'hashed', 'state1'));
    expect(url.origin + url.pathname).toBe(config.googleAuthUrl);
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: config.googleClientId,
      response_type: 'id_token',
      redirect_uri: 'https://abc.chromiumapp.org/',
      nonce: 'hashed',
      state: 'state1',
    });
  });

  it('hashes the way Supabase does: SHA-256 in lower-case hex', async () => {
    expect(await sha256('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('reads the token from the answer', () => {
    expect(readIdToken('https://abc.chromiumapp.org/#state=s&id_token=a.b.c', 's')).toBe('a.b.c');
  });

  it('refuses an answer to a different request', () => {
    expect(() => readIdToken('https://abc.chromiumapp.org/#state=other&id_token=a.b.c', 's')).toThrow();
  });

  it('treats a declined sign-in as cancelled', () => {
    expect(() => readIdToken('https://abc.chromiumapp.org/#error=access_denied&state=s', 's')).toThrow(/closed/);
  });
});
