import { describe, expect, test } from 'bun:test';
import { fitSnapshot } from '@shared/ocr-link';
import {
  validateOcrClaimInput,
  validateOcrCodeInput,
  validateOcrCommandInput,
  validateOcrPublishInput,
  validateOcrReplyInput,
} from './validate';

describe('validate ocrlink', () => {
  test('validateOcrCodeInput dan validateOcrClaimInput', () => {
    expect(validateOcrCodeInput({ computerId: 'pc-1' })).toEqual({ computerId: 'pc-1' });
    expect(() => validateOcrCodeInput({ computerId: 'bad id' })).toThrow();
    expect(validateOcrClaimInput({ code: 'A'.repeat(43) })).toEqual({ code: 'A'.repeat(43) });
    expect(() => validateOcrClaimInput({ code: '' })).toThrow();
  });

  test('validateOcrReplyInput menerima hasil sah dan menolak nilai lain', () => {
    expect(validateOcrReplyInput({ computerId: 'pc-1', commandId: 'c1', result: 'ok' })).toEqual({
      computerId: 'pc-1',
      commandId: 'c1',
      result: 'ok',
    });
    expect(() =>
      validateOcrReplyInput({ computerId: 'pc-1', commandId: 'c1', result: 'unknown' }),
    ).toThrow();
  });

  test('pesan > 64 KB ditolak status 413 tanpa membocorkan nilai', () => {
    const sentinel = ['VAL', 'S3NT', '4411'].join('-');
    let caught: unknown;
    try {
      validateOcrPublishInput({
        computerId: 'pc-1',
        snapshot: {
          session: 's1',
          mode: 'single',
          brandId: 'b1',
          brandName: 'Mikrotik',
          format: { username: '{u}', password: '{p}', charset: 'upper' },
          source: 'phone',
          rows: Array.from({ length: 100 }, (_, i) => ({
            id: i + 1,
            username: 'u'.repeat(128),
            password: sentinel.padEnd(256, 'A'),
            source: 'ocr-phone',
            state: 'waiting',
            original: 'O'.repeat(256),
          })),
          more: 0,
        },
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(Error);
    expect((caught as { status?: number }).status).toBe(413);
    expect(JSON.stringify(caught)).not.toContain(sentinel);
    expect((caught as Error).message).not.toContain(sentinel);
  });

  test('validateOcrCommandInput menolak karakter kontrol tanpa membocorkan nilai', () => {
    const sentinel = ['CMD', 'S3NT', '7722'].join('-');
    let caught: unknown;
    try {
      validateOcrCommandInput({
        computerId: 'pc-1',
        command: {
          id: 'c1',
          type: 'add',
          username: 'op',
          password: `${sentinel}\n`,
          seen: [],
          charset: 'upper',
          picked: false,
        },
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).message).not.toContain(sentinel);
    expect(JSON.stringify((caught as { fields?: unknown }).fields)).not.toContain(sentinel);
  });

  test('validateOcrCommandInput menerima proof opsional string dan menolak tipe lain', () => {
    const ok = validateOcrCommandInput({
      computerId: 'pc-1',
      proof: 'v1.abc.123.def',
      command: { id: 'c1', type: 'camera', open: false },
    });
    expect(ok.proof).toBe('v1.abc.123.def');
    expect(() =>
      validateOcrCommandInput({
        computerId: 'pc-1',
        proof: 123,
        command: { id: 'c1', type: 'camera', open: false },
      }),
    ).toThrow();
  });

  test('hasil fitSnapshot selalu lulus validateOcrPublishInput walau computerId sepanjang 64 karakter', () => {
    const fitted = fitSnapshot({
      session: 's1',
      mode: 'multi',
      brandId: 'b1',
      brandName: 'Mikrotik',
      format: { username: '{username|user}', password: '{password|pass|pw}', charset: 'mixed' },
      source: 'phone',
      rows: Array.from({ length: 100 }, (_, i) => ({
        id: i + 1,
        username: 'u'.repeat(128),
        password: 'P'.repeat(256),
        source: 'ocr-phone',
        state: 'waiting',
        original: 'O'.repeat(256),
        serial: 'S'.repeat(128),
      })),
      more: 0,
    });
    const validated = validateOcrPublishInput({
      computerId: 'c'.repeat(64),
      snapshot: fitted,
    });
    expect(validated.snapshot).toEqual(fitted);
    expect(validated.snapshot.rows.length + validated.snapshot.more).toBe(100);
  });
});
