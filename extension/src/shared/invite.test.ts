import { describe, expect, it } from 'vitest';
import { codeFromUrl, formatCode, inviteLink, parseInvite } from './invite';

describe('invites', () => {
  it('reads back its own link', () => {
    expect(codeFromUrl(inviteLink('ABCD2345'))).toBe('ABCD2345');
    expect(parseInvite(`  ${inviteLink('ABCD2345')}\n`)).toBe('ABCD2345');
  });

  it.each(['ABCD2345', 'abcd2345', 'ABCD-2345', ' abcd 2345 ', formatCode('ABCD2345')])(
    'accepts the code typed as "%s"',
    (typed) => expect(parseInvite(typed)).toBe('ABCD2345'),
  );

  it.each(['', 'hello', 'ABCD234', 'ABCD23456', 'ABCD234O', 'ABCD2341', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'])(
    'refuses "%s"',
    (typed) => expect(parseInvite(typed)).toBeNull(),
  );

  it('ignores the marker on other sites', () => {
    expect(codeFromUrl('https://example.com/#team-music-room=ABCD2345')).toBeNull();
    expect(codeFromUrl('https://www.youtube.com.evil.com/#team-music-room=ABCD2345')).toBeNull();
  });
});
