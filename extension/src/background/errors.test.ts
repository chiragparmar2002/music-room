import { describe, expect, it } from 'vitest';
import { AppError, toAppError } from './errors';

describe('toAppError', () => {
  it.each([
    [{ message: 'room_not_found', code: 'P0002', status: 400 }, 'room_not_found'],
    [{ message: 'not_approved', status: 403 }, 'not_approved'],
    [{ message: 'Database error saving new user', status: 500 }, 'not_approved'],
    [{ message: 'TypeError: Failed to fetch', status: 0 }, 'offline'],
    [{ name: 'AuthRetryableFetchError', message: '{}', status: 503 }, 'offline'],
    [{ message: 'JWT expired', status: 401 }, 'signed_out'],
    [{ message: 'toString' }, 'unknown'],
    [undefined, 'unknown'],
  ])('%o becomes %s', (failure, code) => expect(toAppError(failure).code).toBe(code));

  it('keeps an error that is already ours', () => {
    const error = new AppError('invalid_invite');
    expect(toAppError(error)).toBe(error);
  });
});
