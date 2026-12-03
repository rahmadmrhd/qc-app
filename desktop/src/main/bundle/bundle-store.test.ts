import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ClManifest } from '@shared/countrylock-bundle';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { removeTempDirSync } from '../../../test-support/safe-rm';
import { type BundleStore, createBundleStore } from './bundle-store';

const SHA_A = 'a'.repeat(64);
const SHA_B = 'b'.repeat(64);
const SHA_C = 'c'.repeat(64);
const SHA_D = 'd'.repeat(64);

function manifestOf(number: number, shas: string[] = [SHA_A]): ClManifest {
  return {
    schema: 2,
    minApp: '0.0.0',
    number,
    computerHash: SHA_C,
    routerHash: SHA_D,
    files: [
      { path: 'settings.json', role: 'settings', sha256: shas[0] ?? SHA_A, size: 3 },
      ...shas.slice(1).map((sha256, index) => ({
        path: `scripts/s${index}.rsc`,
        role: 'script' as const,
        sha256,
        size: 3,
      })),
    ],
    firmwares: [],
  };
}

let dir: string;
let store: BundleStore;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'qc-bundle-'));
  store = createBundleStore(dir);
});
afterEach(() => {
  removeTempDirSync(dir);
});

function putBlob(sha: string, bytes: number[]): void {
  writeFileSync(store.partPath(sha), Uint8Array.from(bytes));
  store.commitPart(sha, bytes.length);
}

describe('state', () => {
  test('folder kosong = semua null', () => {
    expect(store.readState()).toEqual({
      active: null,
      previous: null,
      ready: null,
      etag: null,
      syncedAt: null,
    });
  });

  test('writeState lalu readState konsisten', () => {
    const state = {
      active: 4,
      previous: 3,
      ready: 5,
      etag: '5-abc',
      syncedAt: '2026-11-28T00:00:00.000Z',
    };
    store.writeState(state);
    expect(store.readState()).toEqual(state);
    expect(createBundleStore(dir).readState()).toEqual(state);
  });

  test('state rusak atau berisi nilai tak sah dibaca sebagai bawaan', () => {
    const empty = { active: null, previous: null, ready: null, etag: null, syncedAt: null };
    writeFileSync(join(dir, 'state.json'), '{bukan json', 'utf8');
    expect(store.readState()).toEqual(empty);
    for (const bad of [
      { active: -1, previous: null, ready: null, etag: null, syncedAt: null },
      { active: 1.5, previous: null, ready: null, etag: null, syncedAt: null },
      { active: '1', previous: null, ready: null, etag: null, syncedAt: null },
      { active: 1, previous: 0, ready: null, etag: null, syncedAt: null },
      { active: 1, previous: null, ready: 'x', etag: null, syncedAt: null },
      { active: 1, previous: null, ready: null, etag: 5, syncedAt: null },
      { active: 1, previous: null, ready: null, etag: null, syncedAt: 7 },
      { active: 1e21, previous: null, ready: null, etag: null, syncedAt: null },
      { active: 1, previous: null, ready: 2 ** 53 + 2, etag: null, syncedAt: null },
    ]) {
      writeFileSync(join(dir, 'state.json'), JSON.stringify(bad), 'utf8');
      expect(store.readState()).toEqual(empty);
    }
    writeFileSync(join(dir, 'state.json'), '[]', 'utf8');
    expect(store.readState()).toEqual(empty);
  });

  test('tulis atomik: tak ada berkas sementara tertinggal', () => {
    store.writeState({ active: 1, previous: null, ready: null, etag: null, syncedAt: null });
    store.writeManifest(manifestOf(1));
    const names = [...readdirSync(dir), ...readdirSync(join(dir, 'manifests'))];
    expect(names.some((name) => name.endsWith('.tmp'))).toBe(false);
  });
});

describe('manifest', () => {
  test('writeManifest lalu readManifest kembali sama', () => {
    const manifest = manifestOf(7, [SHA_A, SHA_B]);
    store.writeManifest(manifest);
    expect(store.readManifest(7)).toEqual(manifest);
  });

  test('manifest tak ada, rusak, atau tak lolos pengurai = null', () => {
    expect(store.readManifest(1)).toBeNull();
    mkdirSync(join(dir, 'manifests'), { recursive: true });
    writeFileSync(join(dir, 'manifests', '2.json'), '{rusak', 'utf8');
    expect(store.readManifest(2)).toBeNull();
    writeFileSync(
      join(dir, 'manifests', '3.json'),
      JSON.stringify({ ...manifestOf(3), files: [] }),
      'utf8',
    );
    expect(store.readManifest(3)).toBeNull();
    // skema lama
    writeFileSync(
      join(dir, 'manifests', '4.json'),
      JSON.stringify({ ...manifestOf(4), schema: 1 }),
      'utf8',
    );
    expect(store.readManifest(4)).toBeNull();
  });

  test('nomor di berkas harus sama dengan nama berkas', () => {
    mkdirSync(join(dir, 'manifests'), { recursive: true });
    writeFileSync(join(dir, 'manifests', '9.json'), JSON.stringify(manifestOf(8)), 'utf8');
    expect(store.readManifest(9)).toBeNull();
  });

  test('nomor tak sah tidak membangun jalur', () => {
    expect(store.readManifest(0)).toBeNull();
    expect(store.readManifest(-3)).toBeNull();
    expect(store.readManifest(1.5)).toBeNull();
    expect(store.readManifest(Number.NaN)).toBeNull();
    expect(() => store.writeManifest(manifestOf(0))).toThrow();
  });
});

describe('blob', () => {
  test('sha256 tak sah ditolak semua metode blob', () => {
    for (const bad of [
      '',
      'a'.repeat(63),
      'A'.repeat(64),
      '../etc',
      `${'a'.repeat(63)}/`,
      'g'.repeat(64),
    ]) {
      expect(store.hasBlob(bad, 1)).toBe(false);
      expect(store.readBlob(bad)).toBeNull();
      expect(store.partSize(bad)).toBe(0);
      expect(() => store.partPath(bad)).toThrow();
      expect(() => store.commitPart(bad, 1)).toThrow();
      expect(() => store.removePart(bad)).not.toThrow();
    }
  });

  test('commitPart memindahkan .part ke blobs/<sha256> bila ukuran persis', () => {
    writeFileSync(store.partPath(SHA_A), Uint8Array.from([1, 2, 3]));
    expect(store.partSize(SHA_A)).toBe(3);
    store.commitPart(SHA_A, 3);
    expect(store.partSize(SHA_A)).toBe(0);
    expect(existsSync(store.partPath(SHA_A))).toBe(false);
    expect(store.hasBlob(SHA_A, 3)).toBe(true);
    expect([...(store.readBlob(SHA_A) ?? [])]).toEqual([1, 2, 3]);
    expect(statSync(join(dir, 'blobs', SHA_A)).isFile()).toBe(true);
  });

  test('commitPart dengan ukuran salah melempar dan .part tetap', () => {
    writeFileSync(store.partPath(SHA_A), Uint8Array.from([1, 2, 3]));
    expect(() => store.commitPart(SHA_A, 4)).toThrow();
    expect(store.partSize(SHA_A)).toBe(3);
    expect(store.hasBlob(SHA_A, 3)).toBe(false);
  });

  test('commitPart tanpa .part melempar', () => {
    expect(() => store.commitPart(SHA_B, 0)).toThrow();
  });

  test('hasBlob dengan ukuran salah = false; blob tak ada = false', () => {
    putBlob(SHA_A, [1, 2, 3]);
    expect(store.hasBlob(SHA_A, 2)).toBe(false);
    expect(store.hasBlob(SHA_B, 3)).toBe(false);
    expect(store.readBlob(SHA_B)).toBeNull();
  });

  test('removePart membuang .part dan tak melempar bila tak ada', () => {
    writeFileSync(store.partPath(SHA_A), Uint8Array.from([9]));
    store.removePart(SHA_A);
    expect(store.partSize(SHA_A)).toBe(0);
    expect(() => store.removePart(SHA_A)).not.toThrow();
  });

  test('removeBlob membuang blob utuh (tanpa menyentuh .part), diam bila tak ada atau sha tak sah', () => {
    putBlob(SHA_A, [1, 2, 3]);
    writeFileSync(store.partPath(SHA_B), Uint8Array.from([7]));
    store.removeBlob(SHA_A);
    expect(store.hasBlob(SHA_A, 3)).toBe(false);
    expect(store.readBlob(SHA_A)).toBeNull();
    expect(store.partSize(SHA_B)).toBe(1);
    expect(() => store.removeBlob(SHA_A)).not.toThrow();
    for (const bad of ['', 'xyz', '../../x', `${SHA_A}.part`]) {
      expect(() => store.removeBlob(bad)).not.toThrow();
    }
  });

  test('byte disimpan apa adanya (BOM, CRLF, non-ASCII)', () => {
    const bytes = Buffer.from('﻿a\r\nb\r\nä€\n', 'utf8');
    writeFileSync(store.partPath(SHA_B), bytes);
    store.commitPart(SHA_B, bytes.length);
    expect(readFileSync(join(dir, 'blobs', SHA_B)).equals(bytes)).toBe(true);
    expect(store.readBlob(SHA_B)?.equals(bytes)).toBe(true);
  });
});

describe('prune', () => {
  test('membuang manifest di luar daftar, blob tak dirujuk, dan .part yatim', () => {
    store.writeManifest(manifestOf(4, [SHA_A, SHA_B]));
    store.writeManifest(manifestOf(5, [SHA_B, SHA_C]));
    putBlob(SHA_A, [1]);
    putBlob(SHA_B, [2, 3]);
    putBlob(SHA_C, [4]);
    putBlob(SHA_D, [5]);
    writeFileSync(store.partPath('e'.repeat(64)), Uint8Array.from([7]));
    writeFileSync(join(dir, 'blobs', 'sisa.tmp'), 'x');

    store.prune([5]);

    expect(store.readManifest(4)).toBeNull();
    expect(store.readManifest(5)).not.toBeNull();
    expect(readdirSync(join(dir, 'manifests'))).toEqual(['5.json']);
    expect(store.hasBlob(SHA_A, 1)).toBe(false);
    expect(store.hasBlob(SHA_B, 2)).toBe(true);
    expect(store.hasBlob(SHA_C, 1)).toBe(true);
    expect(store.hasBlob(SHA_D, 1)).toBe(false);
    expect(readdirSync(join(dir, 'blobs')).sort()).toEqual([SHA_B, SHA_C].sort());
  });

  test('beberapa nomor dijaga bersama blob gabungannya', () => {
    store.writeManifest(manifestOf(1, [SHA_A]));
    store.writeManifest(manifestOf(2, [SHA_B]));
    store.writeManifest(manifestOf(3, [SHA_C]));
    putBlob(SHA_A, [1]);
    putBlob(SHA_B, [1]);
    putBlob(SHA_C, [1]);
    store.prune([2, 3]);
    expect(readdirSync(join(dir, 'manifests')).sort()).toEqual(['2.json', '3.json']);
    expect(store.hasBlob(SHA_A, 1)).toBe(false);
    expect(store.hasBlob(SHA_B, 1)).toBe(true);
    expect(store.hasBlob(SHA_C, 1)).toBe(true);
  });

  test('folder kosong tidak melempar', () => {
    expect(() => store.prune([1])).not.toThrow();
  });
});
