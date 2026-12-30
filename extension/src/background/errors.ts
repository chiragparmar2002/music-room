// Turns whatever Supabase, Google or the network throws into one short code, and
// each code into a sentence people can act on.

const messages = {
  offline: "Can't reach the music room. Check your internet connection and try again.",
  signed_out: 'You were signed out. Sign in again to continue.',
  not_approved: "This Google account isn't on the approved list. Ask whoever runs Team Music Room to add it.",
  google_only: 'Only Google sign-in is allowed.',
  google_not_set_up: 'Google sign-in is not set up in this version yet. See docs/setup.md.',
  sign_in_cancelled: 'Sign-in was closed before it finished.',
  not_a_member: "You're not in that room any more.",
  room_not_found: 'No room uses that code. Check it, or ask for a new link.',
  invalid_invite: "That doesn't look like an invite. Paste the link, or the 8-character code.",
  invalid_room_name: 'Give the room a name of 1 to 60 characters.',
  unknown: 'Something went wrong. Try again.',
} as const;

export type ErrorCode = keyof typeof messages;

export class AppError extends Error {
  constructor(readonly code: ErrorCode, cause?: unknown) {
    super(messages[code], { cause });
  }
}

interface Failure {
  name?: string;
  message?: string;
  status?: number;
}

export function toAppError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  const { name, message = '', status } = (error ?? {}) as Failure;
  // Our database functions and the signup hook put the code in the message.
  if (Object.hasOwn(messages, message)) return new AppError(message as ErrorCode, error);
  // What Supabase says when the signup rule in the database refuses someone.
  if (/database error saving new user/i.test(message)) return new AppError('not_approved', error);
  if (name === 'AuthRetryableFetchError' || status === 0 || /failed to fetch|networkerror/i.test(message)) {
    return new AppError('offline', error);
  }
  if (status === 401 || message === 'not_signed_in') return new AppError('signed_out', error);
  return new AppError('unknown', error);
}
