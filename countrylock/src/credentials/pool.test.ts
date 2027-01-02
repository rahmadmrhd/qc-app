import { describe, expect, test } from 'bun:test';
import { pairKey } from './attempt-memory';
import {
  CREDENTIAL_TTL_MS,
  candidateCredentials,
  createCredentialStore,
  type QueuedCredential,
  removeCredential,
  type ScanEntry,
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

const scan = (patch: Partial<ScanEntry> = {}): ScanEntry => ({
  username: 'admin',
  password: 'A0',
  seen: [],
  charset: 'upper',
  source: 'ocr-computer',
  ...patch,
});

describe('OCR scan dan huruf mirip (Task 5)', () => {
  test('addScan menambah baris baru dengan alternatif; jumlah list/count/candidates tidak berubah oleh alternatif', () => {
    const s = createCredentialStore(() => 10);
    const res = s.addScan(scan({ password: 'A01', seen: ['A0I'] }), 10);
    expect(res).toEqual({ outcome: 'added', id: 1 });
    expect(s.count()).toBe(1);
    expect(candidateCredentials(null, s)).toHaveLength(1);
    expect(s.entries()).toEqual([
      {
        id: 1,
        username: 'admin',
        password: 'A01',
        usedAt: 10,
        source: 'ocr-computer',
        charset: 'upper',
        alternatives: ['A0I', 'AO1'],
        rejected: [],
        state: 'waiting',
      },
    ]);
  });

  test('addScan menolak username kosong atau password kosong dengan invalid', () => {
    const s = createCredentialStore();
    expect(s.addScan(scan({ username: '   ' }), 0)).toEqual({ outcome: 'invalid', id: 0 });
    expect(s.addScan(scan({ password: '' }), 0)).toEqual({ outcome: 'invalid', id: 0 });
    expect(s.entries()).toEqual([]);
  });

  test('addScan menerima sumber ocr-phone dan menolak sumber lain', () => {
    const s = createCredentialStore(() => 10);
    const res = s.addScan(scan({ password: 'B02', source: 'ocr-phone' }), 10);
    expect(res).toEqual({ outcome: 'added', id: 1 });
    expect(s.entries()[0]?.source).toBe('ocr-phone');
    expect(s.addScan(scan({ password: 'C03', source: 'manual' as never }), 10)).toEqual({
      outcome: 'invalid',
      id: 0,
    });
    expect(s.addScan(scan({ password: 'D04', source: 'lain' as never }), 10)).toEqual({
      outcome: 'invalid',
      id: 0,
    });
    expect(s.entries()).toHaveLength(1);
  });

  test('addScan exists: baris sama up to similar tidak ditambah; bacaan beda menjadi alternatives[0] kecuali bila sudah success', () => {
    const s = createCredentialStore(() => 10);
    const first = s.addScan(scan({ password: 'A01' }), 0);
    // Bacaan sama persis
    expect(s.addScan(scan({ password: 'A01' }), 5)).toEqual({ outcome: 'exists', id: first.id });
    expect(s.entries()[0]?.alternatives).toEqual(['AO1', 'A0I']);
    // Bacaan mirip baru menjadi alternatives[0]
    expect(s.addScan(scan({ password: 'AOI' }), 10)).toEqual({ outcome: 'exists', id: first.id });
    expect(s.entries()[0]?.alternatives).toEqual(['AOI', 'AO1', 'A0I']);
    expect(s.count()).toBe(1);

    // Setelah success, bacaan mirip tidak mengubah alternatives
    expect(s.report(first.id, 'A01', 'success', 'SN1')).toBe(true);
    expect(s.addScan(scan({ password: 'AOI' }), 15)).toEqual({ outcome: 'exists', id: first.id });
    expect(s.entries()[0]?.alternatives).toEqual([]);
    expect(s.entries()[0]?.state).toBe('success');
  });

  test('sesudah semua password ditolak, addScan password sama -> already-rejected dan state tetap rejected', () => {
    const s = createCredentialStore();
    const { id } = s.addScan(scan({ password: 'A0' }), 0);
    // Alternatif upper dari 'A0' hanya ['AO']
    expect(s.report(id, 'A0', 'trying')).toBe(true);
    expect(s.entries()[0]?.state).toBe('trying');
    expect(s.report(id, 'A0', 'rejected')).toBe(true);
    // Belum rejected karena alternatif 'AO' belum ditolak
    expect(s.entries()[0]?.state).toBe('waiting');
    expect(s.report(id, 'AO', 'trying')).toBe(true);
    expect(s.entries()[0]?.altIndex).toBe(1);
    expect(s.report(id, 'AO', 'rejected')).toBe(true);
    expect(s.entries()[0]?.state).toBe('rejected');

    // Stiker yang sama tetap di depan kamera: tidak ada perubahan, already-rejected
    expect(s.addScan(scan({ password: 'A0' }), 100)).toEqual({ outcome: 'already-rejected', id });
    expect(s.entries()[0]?.state).toBe('rejected');
    expect(s.entries()[0]?.usedAt).toBe(0);
    // Alternatif yang juga sudah ditolak ikut already-rejected
    expect(s.addScan(scan({ password: 'AO' }), 100)).toEqual({ outcome: 'already-rejected', id });
    expect(s.entries()[0]?.state).toBe('rejected');
  });

  test('baris rejected + bacaan huruf mirip baru yang belum ditolak -> replaced dengan ID baru, rejected lama dibawa, alternatif dibuat ulang', () => {
    const s = createCredentialStore();
    const first = s.addScan(scan({ password: 'A018', seen: [] }), 0);
    const alts = s.entries()[0]?.alternatives ?? [];
    expect(alts.length).toBe(3);
    expect(s.report(first.id, 'A018', 'rejected')).toBe(true);
    for (const alt of alts) {
      expect(s.report(first.id, alt, 'rejected')).toBe(true);
    }
    expect(s.entries()[0]?.state).toBe('rejected');

    // AOIB belum pernah ditolak
    const replaced = s.addScan(scan({ password: 'AOIB' }), 50);
    expect(replaced.outcome).toBe('replaced');
    expect(replaced.id).toBeGreaterThan(first.id);
    expect(s.entries()).toHaveLength(1);
    const row = s.entries()[0];
    expect(row?.id).toBe(replaced.id);
    expect(row?.password).toBe('AOIB');
    expect(row?.state).toBe('waiting');
    expect(row?.rejected).toEqual(['A018', ...alts]);
    // Alternatif baru tidak memuat yang sudah pernah ditolak
    for (const oldPw of ['A018', ...alts]) {
      expect(row?.alternatives).not.toContain(oldPw);
    }
  });

  test('report success dengan alternatif mempromosikan password, mengisi original, mengosongkan alternatives, tanpa cek held', () => {
    const s = createCredentialStore();
    const { id } = s.addScan(scan({ password: 'A01' }), 0);
    expect(s.report(id, 'AO1', 'success', 'SN-ALT')).toBe(true);
    const row = s.entries()[0];
    expect(row).toMatchObject({
      id,
      username: 'admin',
      password: 'AO1',
      original: 'A01',
      alternatives: [],
      state: 'success',
      successSerial: 'SN-ALT',
    });
    // success tidak pernah turun
    expect(s.report(id, 'AO1', 'rejected')).toBe(false);
    expect(s.report(id, 'AO1', 'trying')).toBe(false);
    expect(s.report(id, 'AO1', 'released')).toBe(false);
    expect(s.entries()[0]?.state).toBe('success');
  });

  test('report success dengan password utama mengosongkan alternatives tanpa mengisi original', () => {
    const s = createCredentialStore();
    const { id } = s.addScan(scan({ password: 'A01' }), 0);
    expect(s.report(id, 'A01', 'success', 'SN-MAIN')).toBe(true);
    const row = s.entries()[0];
    expect(row?.password).toBe('A01');
    expect(row?.original).toBeUndefined();
    expect(row?.alternatives).toEqual([]);
    expect(row?.state).toBe('success');
    expect(row?.successSerial).toBe('SN-MAIN');
  });

  test('report released mengembalikan trying ke waiting', () => {
    const s = createCredentialStore();
    const { id } = s.addScan(scan({ password: 'A01' }), 0);
    expect(s.report(id, 'A01', 'released')).toBe(false);
    expect(s.report(id, 'A01', 'trying')).toBe(true);
    expect(s.entries()[0]?.state).toBe('trying');
    expect(s.report(id, 'A01', 'released')).toBe(true);
    expect(s.entries()[0]?.state).toBe('waiting');
  });

  test('nextAlternative bergiliran: alt pertama baris 1, alt pertama baris 2, baru alt kedua baris 1; lewati tried dan success', () => {
    const s = createCredentialStore();
    const r1 = s.addScan(scan({ username: 'u1', password: '01' }), 0); // alts: O1, 0I
    const r2 = s.addScan(scan({ username: 'u2', password: '85' }), 0); // alts: B5, 8S
    const tried = new Set<string>();

    const a1 = s.nextAlternative(tried);
    expect(a1).toEqual({ id: r1.id, username: 'u1', password: 'O1', index: 1, total: 2 });
    if (a1) tried.add(pairKey({ username: a1.username, password: a1.password }));

    const a2 = s.nextAlternative(tried);
    expect(a2).toEqual({ id: r2.id, username: 'u2', password: 'B5', index: 1, total: 2 });
    if (a2) tried.add(pairKey({ username: a2.username, password: a2.password }));

    const a3 = s.nextAlternative(tried);
    expect(a3).toEqual({ id: r1.id, username: 'u1', password: '0I', index: 2, total: 2 });
    if (a3) tried.add(pairKey({ username: a3.username, password: a3.password }));

    // Baris 2 sukses: sisanya dilewati
    s.report(r2.id, '85', 'success');
    expect(s.nextAlternative(tried)).toBeNull();
  });

  test('update manual membuang alternatives, original, rejected, dan state', () => {
    const s = createCredentialStore();
    const { id } = s.addScan(scan({ password: 'A01' }), 0);
    s.report(id, 'A01', 'rejected');
    expect(s.update(id, { username: 'admin', password: 'BARU' }, 99)).toBe(true);
    expect(s.entries()).toEqual([{ id, username: 'admin', password: 'BARU', usedAt: 99 }]);
  });
});

describe('perbaikan review OCR (2027-01-02)', () => {
  test('released pada baris yang semua pasangannya sudah ditolak tetap rejected', () => {
    const s = createCredentialStore(() => 10);
    s.addScan(scan({ password: 'XYWW' }), 10);
    s.report(1, 'XYWW', 'rejected');
    // Perangkat lain mencobanya lalu tak menjawab.
    s.report(1, 'XYWW', 'trying');
    s.report(1, 'XYWW', 'released');
    expect(s.entries()[0]?.state).toBe('rejected');
    expect(s.addScan(scan({ password: 'XYWW' }), 20).outcome).toBe('already-rejected');
  });

  test('hasil login password lama tidak menimpa baris yang sudah diubah operator', () => {
    for (const result of ['success', 'rejected', 'trying'] as const) {
      const s = createCredentialStore(() => 10);
      s.addScan(scan({ password: 'XYZW' }), 10);
      s.report(1, 'XYZW', 'trying');
      s.update(1, { username: 'admin', password: 'BARU' }, 20);
      expect(s.report(1, 'XYZW', result, 'SN1')).toBe(false);
      expect(s.entries()).toEqual([{ id: 1, username: 'admin', password: 'BARU', usedAt: 20 }]);
    }
  });

  test('username diubah selagi login berjalan: sukses pasangan lama tidak menandai baris', () => {
    const s = createCredentialStore(() => 10);
    s.addScan(scan({ password: 'XYZW' }), 10);
    s.report(1, 'XYZW', 'trying', undefined, 'admin');
    s.update(1, { username: 'root', password: 'XYZW' }, 20);
    expect(s.report(1, 'XYZW', 'success', 'SN1', 'admin')).toBe(false);
    expect(s.entries()).toEqual([{ id: 1, username: 'root', password: 'XYZW', usedAt: 20 }]);
  });

  test('alternatif yang tergusur dari daftar selagi dicoba tetap diterima hasilnya', () => {
    const s = createCredentialStore(() => 10);
    s.addScan(scan({ password: '0000' }), 10);
    const tried = s.entries()[0]?.alternatives?.[2] as string;
    s.report(1, tried, 'trying');
    // Bacaan baru mendorong alternatif ketiga keluar.
    s.addScan(scan({ password: '00OO' }), 11);
    expect(s.entries()[0]?.alternatives).not.toContain(tried);
    expect(s.report(1, tried, 'success', 'SN1')).toBe(true);
    expect(s.entries()[0]).toMatchObject({ password: tried, state: 'success' });
  });

  test('addScan mengutamakan baris dengan password persis sama sebelum baris mirip', () => {
    const s = createCredentialStore(() => 10);
    s.add({ username: 'admin', password: 'AO' }, 10);
    s.add({ username: 'admin', password: 'A0' }, 10);
    expect(s.addScan(scan({ password: 'A0' }), 20)).toEqual({ outcome: 'exists', id: 2 });
    expect(s.entries()[0]?.alternatives).toBeUndefined();
  });
});
