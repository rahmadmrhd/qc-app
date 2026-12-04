import { describe, expect, test } from 'bun:test';
import {
  addCredential,
  CREDENTIAL_SWEEP_MS,
  CREDENTIAL_TTL_MS,
  credentialById,
  credentialSource,
  nextCredentialId,
  pruneCredentials,
  type QueuedCredential,
  touchCredentials,
} from './credentials';
import type { Credential } from './types';

const MIN = 60_000;
const base: Credential = { username: 'ubnt', password: 'ubnt' };
const q = (id: number, password: string, usedAt: number): QueuedCredential => ({
  id,
  username: 'admin',
  password,
  usedAt,
});

test('masa berlaku 30 menit, pembersihan tiap 1 menit', () => {
  expect(CREDENTIAL_TTL_MS).toBe(30 * MIN);
  expect(CREDENTIAL_SWEEP_MS).toBe(MIN);
});

describe('credentialById dan nextCredentialId', () => {
  test('ID tetap: entri yang hilang = null, berikutnya = ID terkecil yang lebih besar', () => {
    const queue = [q(2, 'b', 0), q(5, 'e', 0)];
    expect(credentialById(0, base, queue)).toEqual(base);
    expect(credentialById(5, base, queue)).toEqual({ username: 'admin', password: 'e' });
    expect(credentialById(1, base, queue)).toBeNull();
    expect(nextCredentialId(0, queue)).toBe(2);
    expect(nextCredentialId(3, queue)).toBe(5);
    expect(nextCredentialId(5, queue)).toBeNull();
    expect(nextCredentialId(0, [])).toBeNull();
  });
});

describe('credentialSource', () => {
  test('Default atau Antrian #ID', () => {
    expect(credentialSource(0)).toBe('Default');
    expect(credentialSource(1)).toBe('Antrian #1');
    expect(credentialSource(4)).toBe('Antrian #4');
  });
});

describe('addCredential', () => {
  test('menambah ke ujung dengan ID dan waktu, tanpa mengubah antrean masukan', () => {
    const queue = [q(1, 'a', 0)];
    const next = addCredential(queue, { username: 'admin', password: 'b' }, 7, MIN);
    expect(next).toEqual([q(1, 'a', 0), q(7, 'b', MIN)]);
    expect(queue).toEqual([q(1, 'a', 0)]);
  });

  test('pasangan kembar menyegarkan waktu tanpa entri baru', () => {
    const queue = [q(1, 'a', 0)];
    expect(addCredential(queue, { username: 'admin', password: 'a' }, 9, 5 * MIN)).toEqual([
      q(1, 'a', 5 * MIN),
    ]);
    expect(queue).toEqual([q(1, 'a', 0)]);
  });

  test('sama dengan kredensial default tidak dianggap kembar (default dicoba lebih dulu)', () => {
    expect(addCredential([], base, 1, 0)).toEqual([{ ...base, id: 1, usedAt: 0 }]);
  });

  test('username atau sandi kosong ditolak (antrean yang sama dikembalikan)', () => {
    const queue = [q(1, 'a', 0)];
    expect(addCredential(queue, { username: '', password: 'x' }, 2, 0)).toBe(queue);
    expect(addCredential(queue, { username: '   ', password: 'x' }, 2, 0)).toBe(queue);
    expect(addCredential(queue, { username: 'x', password: '' }, 2, 0)).toBe(queue);
  });
});

describe('touchCredentials', () => {
  test('menyegarkan hanya ID yang disebut, tanpa mengubah antrean masukan', () => {
    const queue = [q(1, 'a', 0), q(2, 'b', 0)];
    expect(touchCredentials(queue, new Set([2]), MIN)).toEqual([q(1, 'a', 0), q(2, 'b', MIN)]);
    expect(queue).toEqual([q(1, 'a', 0), q(2, 'b', 0)]);
  });
});

describe('pruneCredentials', () => {
  test('buang tepat pada 30 menit, kecuali yang dipegang', () => {
    const queue = [q(1, 'a', 0), q(2, 'b', 0), q(3, 'c', MIN)];
    expect(pruneCredentials(queue, new Set(), CREDENTIAL_TTL_MS - 1)).toBe(queue);
    expect(pruneCredentials(queue, new Set([2]), CREDENTIAL_TTL_MS).map((e) => e.id)).toEqual([
      2, 3,
    ]);
  });

  test('waktu pakai di masa depan (jam dimundurkan) diperlakukan sebagai sekarang', () => {
    const queue = [q(1, 'a', 10 * MIN)];
    expect(pruneCredentials(queue, new Set(), 0)).toEqual([q(1, 'a', 0)]);
    expect(pruneCredentials(queue, new Set([1]), 0)).toEqual([q(1, 'a', 0)]);
    expect(queue).toEqual([q(1, 'a', 10 * MIN)]);
  });
});
