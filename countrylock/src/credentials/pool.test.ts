import { describe, expect, test } from 'bun:test';
import {
  CREDENTIAL_TTL_MS,
  candidateCredentials,
  createCredentialStore,
  type QueuedCredential,
  removeCredential,
  updateCredential,
} from './pool';

const MIN = 60_000;

describe('createCredentialStore', () => {
  test('add memberi ID berurutan mulai 1; pasangan yang sama memakai ID lama; kosong ditolak (0)', () => {
    const s = createCredentialStore();
    expect(s.add({ username: 'a', password: 'x' }, 0)).toBe(1);
    expect(s.add({ username: 'b', password: 'y' }, 0)).toBe(2);
    expect(s.add({ username: 'a', password: 'x' }, 5)).toBe(1);
    expect(s.add({ username: '', password: 'x' }, 0)).toBe(0);
    expect(s.add({ username: 'c', password: '' }, 0)).toBe(0);
    expect(s.entries().map((e) => e.id)).toEqual([1, 2]);
    // Pasangan sama hanya menyegarkan waktu; ID berikutnya tidak terpakai.
    expect(s.add({ username: 'c', password: 'z' }, 0)).toBe(3);
  });

  test('entries mengembalikan salinan: mengubahnya tak mengubah kolam', () => {
    const s = createCredentialStore();
    s.add({ username: 'a', password: 'x' }, 0);
    (s.entries() as unknown[]).length = 0;
    expect(s.entries()).toHaveLength(1);
  });

  test('prune membuang entri kedaluwarsa kecuali yang dipegang; touch memperpanjang', () => {
    const s = createCredentialStore();
    s.add({ username: 'a', password: 'x' }, 0); // 1
    s.add({ username: 'b', password: 'y' }, 0); // 2
    s.add({ username: 'c', password: 'z' }, 0); // 3
    s.touch(2, 20 * MIN);
    expect(s.prune(new Set([3]), CREDENTIAL_TTL_MS)).toBe(true);
    expect(s.entries().map((e) => e.id)).toEqual([2, 3]);
    // Tak ada yang berubah = false.
    expect(s.prune(new Set([3]), CREDENTIAL_TTL_MS)).toBe(false);
    // Entri 2 (dipakai menit 20) baru kedaluwarsa di menit 50; entri 3 yang tak lagi dipegang ikut terbuang.
    expect(s.prune(new Set([3]), 49 * MIN)).toBe(false);
    expect(s.prune(new Set(), 50 * MIN)).toBe(true);
    expect(s.entries()).toEqual([]);
  });

  test('ID tak dipakai ulang sesudah entri dibuang atau clear', () => {
    const s = createCredentialStore();
    s.add({ username: 'a', password: 'x' }, 0);
    s.prune(new Set(), CREDENTIAL_TTL_MS);
    expect(s.add({ username: 'b', password: 'y' }, CREDENTIAL_TTL_MS)).toBe(2);
    s.clear();
    expect(s.entries()).toEqual([]);
    expect(s.add({ username: 'c', password: 'z' }, 0)).toBe(3);
  });

  test('count menghitung hanya yang berlaku (jam kolam atau now eksplisit), tanpa mengubah isi', () => {
    let clock = 0;
    const s = createCredentialStore(() => clock);
    s.add({ username: 'a', password: 'x' }, 0);
    s.add({ username: 'b', password: 'y' }, 10 * MIN);
    expect(s.count()).toBe(2);
    clock = 30 * MIN;
    expect(s.count()).toBe(1);
    expect(s.count({ held: new Set([1]) })).toBe(2);
    expect(s.count({ now: 0 })).toBe(2);
    expect(s.entries()).toHaveLength(2);
  });

  test('retain hanya menyisakan ID yang diminta', () => {
    const s = createCredentialStore();
    s.add({ username: 'a', password: 'x' }, 0);
    s.add({ username: 'b', password: 'y' }, 0);
    s.retain(new Set([2]));
    expect(s.entries().map((e) => e.id)).toEqual([2]);
  });
});

describe('removeCredential (Task 15)', () => {
  test('membuang entri ber-id; tidak menggeser id entri lain', () => {
    const s = createCredentialStore();
    s.add({ username: 'a', password: 'x' }, 0); // 1
    s.add({ username: 'b', password: 'y' }, 0); // 2
    s.add({ username: 'c', password: 'z' }, 0); // 3
    const next = removeCredential(s.entries(), 2, new Set());
    expect(next.map((e) => e.id)).toEqual([1, 3]);
  });

  test('array SAMA (referensi) bila id tak ada', () => {
    const s = createCredentialStore();
    s.add({ username: 'a', password: 'x' }, 0);
    const queue = s.entries() as QueuedCredential[];
    expect(removeCredential(queue, 99, new Set())).toBe(queue);
  });

  test('array SAMA (referensi) bila id dipegang', () => {
    const s = createCredentialStore();
    s.add({ username: 'a', password: 'x' }, 0); // 1
    const queue = s.entries() as QueuedCredential[];
    expect(removeCredential(queue, 1, new Set([1]))).toBe(queue);
  });
});

describe('updateCredential (Task 15)', () => {
  test('mengganti username/password entri ber-id dan menyegarkan usedAt', () => {
    const s = createCredentialStore();
    s.add({ username: 'a', password: 'x' }, 0); // 1
    const next = updateCredential(
      s.entries(),
      1,
      { username: 'a2', password: 'y2' },
      5 * 60_000,
      new Set(),
    );
    expect(next).toEqual([{ id: 1, username: 'a2', password: 'y2', usedAt: 5 * 60_000 }]);
  });

  test('array SAMA (referensi) bila id tak ada, dipegang, atau kredensial kosong', () => {
    const s = createCredentialStore();
    s.add({ username: 'a', password: 'x' }, 0); // 1
    const queue = s.entries() as QueuedCredential[];
    expect(updateCredential(queue, 99, { username: 'b', password: 'y' }, 0, new Set())).toBe(queue);
    expect(updateCredential(queue, 1, { username: 'b', password: 'y' }, 0, new Set([1]))).toBe(
      queue,
    );
    expect(updateCredential(queue, 1, { username: '', password: 'y' }, 0, new Set())).toBe(queue);
    expect(updateCredential(queue, 1, { username: 'b', password: '' }, 0, new Set())).toBe(queue);
  });
});

describe('CredentialStore.remove/update (Task 15)', () => {
  test('remove meneruskan ke removeCredential: true bila dihapus, false bila tak ada atau dipegang', () => {
    const s = createCredentialStore();
    s.add({ username: 'a', password: 'x' }, 0); // 1
    s.add({ username: 'b', password: 'y' }, 0); // 2
    expect(s.remove(99)).toBe(false);
    expect(s.remove(2, new Set([2]))).toBe(false);
    expect(s.entries().map((e) => e.id)).toEqual([1, 2]);
    expect(s.remove(2)).toBe(true);
    expect(s.entries().map((e) => e.id)).toEqual([1]);
  });

  test('update meneruskan ke updateCredential: true bila diubah, false bila tak ada, dipegang, atau kosong', () => {
    const s = createCredentialStore();
    s.add({ username: 'a', password: 'x' }, 0); // 1
    expect(s.update(99, { username: 'b', password: 'y' }, 0)).toBe(false);
    expect(s.update(1, { username: 'b', password: 'y' }, 0, new Set([1]))).toBe(false);
    expect(s.update(1, { username: '', password: 'y' }, 0)).toBe(false);
    expect(s.update(1, { username: 'a2', password: 'z2' }, 10)).toBe(true);
    expect(s.entries()).toEqual([{ id: 1, username: 'a2', password: 'z2', usedAt: 10 }]);
  });
});

describe('candidateCredentials', () => {
  test('bawaan (id 0) lebih dulu, lalu antrean urut; tanpa bawaan hanya antrean', () => {
    const s = createCredentialStore();
    s.add({ username: 'a', password: 'x' }, 0);
    s.add({ username: 'b', password: 'y' }, 0);
    expect(candidateCredentials({ username: 'ubnt', password: 'ubnt' }, s)).toEqual([
      { id: 0, username: 'ubnt', password: 'ubnt' },
      { id: 1, username: 'a', password: 'x' },
      { id: 2, username: 'b', password: 'y' },
    ]);
    expect(candidateCredentials(null, s).map((c) => c.id)).toEqual([1, 2]);
    expect(candidateCredentials(null, createCredentialStore())).toEqual([]);
  });

  test('dengan now: entri yang sudah lewat 30 menit tak ikut dicoba (tanpa menghapusnya); waktu masa depan dianggap segar', () => {
    const s = createCredentialStore();
    s.add({ username: 'a', password: 'x' }, 0); // 1
    s.add({ username: 'b', password: 'y' }, 10 * MIN); // 2
    s.add({ username: 'c', password: 'z' }, 90 * MIN); // 3 (masa depan)
    expect(candidateCredentials(null, s, 30 * MIN).map((c) => c.id)).toEqual([2, 3]);
    expect(candidateCredentials(null, s, 40 * MIN).map((c) => c.id)).toEqual([3]);
    expect(s.entries()).toHaveLength(3);
  });
});
