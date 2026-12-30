// Invite codes are eight characters without 0/O and 1/I. There is no website to
// link to, so an invite link is a YouTube address the extension recognises. The
// code sits after the #, which browsers never send to YouTube.

const CODE = /^[A-HJ-NP-Z2-9]{8}$/;
const MARKER = 'team-music-room';

export function inviteLink(code: string): string {
  return `https://www.youtube.com/#${MARKER}=${code}`;
}

/** ABCD2345 -> ABCD-2345, which is easier to read out loud. */
export function formatCode(code: string): string {
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

/** The code in an invite link, or null if the address is not one. */
export function codeFromUrl(address: string): string | null {
  if (!URL.canParse(address)) return null;
  const url = new URL(address);
  if (url.hostname !== 'www.youtube.com' && url.hostname !== 'youtube.com') return null;
  return cleanCode(new URLSearchParams(url.hash.slice(1)).get(MARKER) ?? '');
}

/** The code in whatever someone pasted: a link, or a code in any style. */
export function parseInvite(input: string): string | null {
  return codeFromUrl(input.trim()) ?? cleanCode(input);
}

function cleanCode(text: string): string | null {
  const code = text.replace(/[\s-]/g, '').toUpperCase();
  return CODE.test(code) ? code : null;
}
