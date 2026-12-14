import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { removeTempDirSync } from '../../../test-support/safe-rm';
import { openRotationStore } from './rotation-store';

let dir: string;
let file: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'qc-rotation-'));
  file = join(dir, 'rotation.db');
});
afterEach(() => {
  removeTempDirSync(dir);
});

describe('openRotationStore: candidates', () => {
  test('candidates.get: null untuk router yang belum pernah disimpan', () => {
    const store = openRotationStore(file);
    expect(store.candidates.get('192.168.88.1')).toBeNull();
    store.close();
  });

  test('candidates.set lalu get: mengembalikan daftar yang sama', () => {
    const store = openRotationStore(file);
    store.candidates.set('192.168.88.1', ['ether2', 'ether3', 'ether4']);
    expect(store.candidates.get('192.168.88.1')).toEqual(['ether2', 'ether3', 'ether4']);
    store.close();
  });

  test('candidates.set menimpa nilai sebelumnya untuk kunci yang sama', () => {
    const store = openRotationStore(file);
    store.candidates.set('192.168.88.1', ['ether2']);
    store.candidates.set('192.168.88.1', ['ether3', 'ether4']);
    expect(store.candidates.get('192.168.88.1')).toEqual(['ether3', 'ether4']);
    store.close();
  });

  test('kunci router berbeda tersimpan terpisah', () => {
    const store = openRotationStore(file);
    store.candidates.set('192.168.88.1', ['ether2']);
    store.candidates.set('192.168.88.2', ['ether3']);
    expect(store.candidates.get('192.168.88.1')).toEqual(['ether2']);
    expect(store.candidates.get('192.168.88.2')).toEqual(['ether3']);
    store.close();
  });

  test('JSON tersimpan rusak diperlakukan sebagai belum ada, bukan melempar', () => {
    const store = openRotationStore(file);
    store.close();
    const raw = new DatabaseSync(file);
    raw.exec(
      `INSERT INTO router_interface_candidates (router_key, json, updated_at) VALUES ('192.168.88.1', '{bukan json sah', '2026-12-13T00:00:00.000Z')`,
    );
    raw.close();
    const reopened = openRotationStore(file);
    expect(reopened.candidates.get('192.168.88.1')).toBeNull();
    reopened.close();
  });
});

describe('openRotationStore: journal', () => {
  test('journal.get: null untuk router tanpa transaksi berjalan', () => {
    const store = openRotationStore(file);
    expect(store.journal.get('192.168.88.1')).toBeNull();
    store.close();
  });

  test('journal.set lalu get: mengembalikan nilai sama', () => {
    const store = openRotationStore(file);
    const entry = {
      from: 'ether2',
      to: 'ether3',
      bridge: 'BridgeAll',
      startedAt: '2026-12-13T00:00:00.000Z',
    };
    store.journal.set('192.168.88.1', entry);
    expect(store.journal.get('192.168.88.1')).toEqual(entry);
    store.close();
  });

  test('journal.clear: menghapus jurnal', () => {
    const store = openRotationStore(file);
    store.journal.set('192.168.88.1', {
      from: 'ether2',
      to: 'ether3',
      bridge: 'BridgeAll',
      startedAt: '2026-12-13T00:00:00.000Z',
    });
    store.journal.clear('192.168.88.1');
    expect(store.journal.get('192.168.88.1')).toBeNull();
    store.close();
  });

  test('journal bertahan lewat buka-tutup ulang berkas yang sama (simulasi restart aplikasi)', () => {
    const entry = {
      from: 'ether2',
      to: 'ether3',
      bridge: 'BridgeAll',
      startedAt: '2026-12-13T00:00:00.000Z',
    };
    const first = openRotationStore(file);
    first.journal.set('192.168.88.1', entry);
    first.close();
    const second = openRotationStore(file); // berkas yang SAMA, instance BARU -- mensimulasikan restart
    expect(second.journal.get('192.168.88.1')).toEqual(entry);
    second.close();
  });
});
