// Bagian murni bukti pencatat (tanpa basis data): tanda tangan, kedaluwarsa, pemisahan kunci, dan `savedByData`.
import { describe, expect, test } from 'bun:test';
import type { Env } from '@server/core/env';
import { verifyDesktopToken, verifySessionToken } from '@server/core/session';
import type { UserContext } from '@server/modules/access/context';
import { signReportToken, verifyReportToken } from './public-link';
import { RecorderResolver, recorderProof, savedByData } from './recorder';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = Date.parse('2026-11-14T03:00:00.000Z');

/** Tanpa `DB`: cabang yang menolak bukti tidak boleh menyentuh basis data (kalau menyentuh, tes melempar). */
const envAt = (now: number): Env =>
  ({ SESSION_SECRET: 'rahasia-uji-rahasia-uji-rahasia-uji', NOW: () => now }) as unknown as Env;
const person = (email: string, userId: string | null = 'u-a'): UserContext =>
  ({ email, name: email.split('@')[0], userId, businessUnits: {} }) as unknown as UserContext;

const A = person('ani@x.com');
const B = person('budi@x.com', 'u-b');

describe('recorderProof', () => {
  test('sama sepanjang hari UTC yang sama dan berlaku 30 hari sejak awal hari itu', async () => {
    const first = await recorderProof(envAt(NOW), A);
    expect(await recorderProof(envAt(NOW + 20 * HOUR), A)).toBe(first as string);
    expect(await recorderProof(envAt(NOW + DAY), A)).not.toBe(first as string);
    expect(Number(first?.split('.')[2])).toBe(Date.parse('2026-12-14T00:00:00.000Z') / 1000);
  });

  test('akun tanpa baris pengguna tidak mendapat bukti', async () => {
    expect(await recorderProof(envAt(NOW), person('admin@x.com', null))).toBeUndefined();
  });

  test('bukan sesi dan bukan tautan laporan, begitu pula sebaliknya', async () => {
    const env = envAt(NOW);
    const proof = (await recorderProof(env, A)) as string;
    expect(await verifySessionToken(env, proof, NOW)).toBeNull();
    expect(await verifyDesktopToken(env, proof, NOW)).toBeNull();
    expect(await verifyReportToken(env.SESSION_SECRET, proof, NOW)).toBeNull();
  });
});

describe('RecorderResolver tanpa bukti yang sah', () => {
  test.each([
    ['tanpa bukti', async () => undefined],
    ['tanda tangan diubah', async () => `${(await recorderProof(envAt(NOW), A))?.slice(0, -2)}AA`],
    ['kedaluwarsa', async () => recorderProof(envAt(NOW - 31 * DAY), A)],
    [
      'token tautan laporan',
      async () => signReportToken(envAt(NOW).SESSION_SECRET, 'u-a', NOW + DAY),
    ],
    ['teks acak', async () => 'bukan-bukti'],
  ] as [string, () => Promise<string | undefined>][])(
    '%s: penyimpan menjadi pelaku',
    async (_name, proof) => {
      const actor = await new RecorderResolver(envAt(NOW), B).actorFor(await proof(), 'bu-a');
      expect(actor).toEqual({ effective: B, saver: B });
    },
  );
});

test('savedByData hanya terisi bila penyimpan berbeda', () => {
  expect(savedByData({ effective: A, saver: A })).toEqual({});
  expect(savedByData({ effective: A, saver: B })).toEqual({ savedBy: 'budi' });
});
