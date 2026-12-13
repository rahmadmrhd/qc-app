import { describe, expect, test } from 'bun:test';
import { isCredentialFailure } from './credential-failure';

describe('isCredentialFailure', () => {
  test.each(['Permission denied', 'Invalid username', 'Perangkat menolak kredensial'])(
    'meminta kredensial baru: %s',
    (message) => {
      expect(isCredentialFailure(message)).toBe(true);
    },
  );

  test.each(['connect ETIMEDOUT', 'Sambungan terputus', ''])(
    'bukan soal kredensial: %j',
    (message) => {
      expect(isCredentialFailure(message)).toBe(false);
    },
  );
});
