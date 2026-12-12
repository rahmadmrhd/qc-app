import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { removeTempDirSync } from '../../../test-support/safe-rm';
import {
  createRouterCredentialStore,
  type RouterCredentialCrypto,
} from './router-credential-store';

let dir: string;
let filePath: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'qc-router-cred-'));
  filePath = join(dir, 'sub', 'router-credentials.json');
});
afterEach(() => {
  removeTempDirSync(dir);
});

/** Tiruan safeStorage (pola sama dengan `auth/token-store.test.ts`): XOR + penanda, bukan enkripsi sungguhan,
 *  cukup agar isi disk != polos. */
const fakeCrypto = (): RouterCredentialCrypto => ({
  encrypt: (plain) => Buffer.from(Buffer.from(plain, 'utf8').map((b) => b ^ 0x5a)),
  decrypt: (data) => Buffer.from(data.map((b) => b ^ 0x5a)).toString('utf8'),
});

describe('createRouterCredentialStore: tanpa crypto (enkripsi tak tersedia) = fitur nonaktif, bukan galat', () => {
  test('set() tidak melempar, get() setelahnya tetap mengembalikan nilai dari memori', () => {
    const store = createRouterCredentialStore(filePath, null);
    store.set('10.0.0.1', { password: 'rahasia', at: '2026-12-12T00:00:00.000Z' });
    expect(store.get('10.0.0.1')).toEqual({ password: 'rahasia', at: '2026-12-12T00:00:00.000Z' });
    expect(existsSync(filePath)).toBe(false); // tak pernah menulis disk tanpa crypto
    expect(existsSync(join(dir, 'sub'))).toBe(false);
  });

  test('identitas tak dikenal -> null', () => {
    const store = createRouterCredentialStore(filePath, null);
    expect(store.get('tak-ada')).toBeNull();
  });
});

describe('createRouterCredentialStore: dengan crypto (persist ke disk)', () => {
  test('tulisan terenkripsi, dibaca ulang oleh instance baru', () => {
    const crypto = fakeCrypto();
    const store1 = createRouterCredentialStore(filePath, crypto);
    store1.set('10.0.0.1', { password: 'rahasia', at: '2026-12-12T00:00:00.000Z' });
    const store2 = createRouterCredentialStore(filePath, crypto);
    expect(store2.get('10.0.0.1')).toEqual({
      password: 'rahasia',
      at: '2026-12-12T00:00:00.000Z',
    });
  });

  test('berkas rusak/tak dapat didekripsi -> dianggap kosong, tidak melempar', () => {
    // Simpan dulu '10.0.0.1' sungguhan lewat satu `set()` sah (sekaligus membuat folder+berkasnya, pola sama
    // dengan `token-store.test.ts`), baru dirusak -- `writeFileSync` langsung ke jalur yang folder induknya
    // belum ada akan gagal ENOENT. Memeriksa `get('10.0.0.1')` (bukan identitas yang memang tak pernah
    // tersimpan) membuktikan berkas rusak itu BENAR dianggap kosong, bukan sekadar "tidak melempar".
    createRouterCredentialStore(filePath, fakeCrypto()).set('10.0.0.1', {
      password: 'sebelum-rusak',
      at: 't0',
    });

    writeFileSync(filePath, 'bukan json yang sah');
    const store = createRouterCredentialStore(filePath, fakeCrypto());
    expect(store.get('10.0.0.1')).toBeNull();

    writeFileSync(
      filePath,
      JSON.stringify({ v: 1, data: Buffer.from('bukan terenkripsi').toString('base64') }),
    );
    expect(createRouterCredentialStore(filePath, fakeCrypto()).get('10.0.0.1')).toBeNull();

    const badDecrypt: RouterCredentialCrypto = {
      encrypt: fakeCrypto().encrypt,
      decrypt: () => '{"10.0.0.1":{"password":1}}', // password bukan string -> entri tak sah
    };
    writeFileSync(filePath, JSON.stringify({ v: 1, data: 'AAAA' }));
    expect(createRouterCredentialStore(filePath, badDecrypt).get('10.0.0.1')).toBeNull();
  });

  test('satu entri tak sah membuat SELURUH peta dianggap kosong (bukan hanya entri itu)', () => {
    // "Gagal apa pun -> peta kosong" (brief Step 7) berlaku untuk seluruh peta, bukan per entri: entri '10.0.0.2'
    // yang sah pun ikut hilang bila ada entri LAIN yang tak sah dalam peta yang sama. Lihat Ruling (b) di laporan.
    const mixedDecrypt: RouterCredentialCrypto = {
      encrypt: fakeCrypto().encrypt,
      decrypt: () =>
        JSON.stringify({
          '10.0.0.1': { password: 1, at: 't1' }, // tak sah: password bukan string
          '10.0.0.2': { password: 'b', at: 't2' }, // sah dengan sendirinya
        }),
    };
    createRouterCredentialStore(filePath, fakeCrypto()).set('10.0.0.1', {
      password: 'sebelum-rusak',
      at: 't0',
    });
    writeFileSync(filePath, JSON.stringify({ v: 1, data: 'AAAA' }));
    const store = createRouterCredentialStore(filePath, mixedDecrypt);
    expect(store.get('10.0.0.1')).toBeNull();
    expect(store.get('10.0.0.2')).toBeNull();
  });

  test('beberapa identitas tersimpan berdampingan tanpa saling menimpa', () => {
    const crypto = fakeCrypto();
    const store = createRouterCredentialStore(filePath, crypto);
    store.set('10.0.0.1', { password: 'a', at: 't1' });
    store.set('10.0.0.2', { password: 'b', at: 't2' });
    expect(store.get('10.0.0.1')?.password).toBe('a');
    expect(store.get('10.0.0.2')?.password).toBe('b');
    // Instance baru (baca ulang dari disk) harus melihat KEDUA entri -- `set` menulis SELURUH peta, bukan satu
    // entri, jadi entri pertama tidak boleh hilang saat entri kedua ditulis.
    const reopened = createRouterCredentialStore(filePath, crypto);
    expect(reopened.get('10.0.0.1')).toEqual({ password: 'a', at: 't1' });
    expect(reopened.get('10.0.0.2')).toEqual({ password: 'b', at: 't2' });
  });

  test('terenkripsi di disk: berkas tidak memuat sandi polos, tanpa berkas sementara tersisa', () => {
    createRouterCredentialStore(filePath, fakeCrypto()).set('10.0.0.1', {
      password: 'SANGAT-RAHASIA-abc123',
      at: '2026-12-12T00:00:00.000Z',
    });
    const raw = readFileSync(filePath, 'utf8');
    expect(raw).not.toContain('SANGAT-RAHASIA-abc123');
    expect(raw).not.toContain('10.0.0.1');
    expect(readdirSync(join(dir, 'sub'))).toEqual(['router-credentials.json']);
  });

  test('enkripsi gagal: sandi tetap di memori dan tidak pernah ditulis polos', () => {
    const broken: RouterCredentialCrypto = {
      encrypt: () => {
        throw new Error('safeStorage tak tersedia');
      },
      decrypt: fakeCrypto().decrypt,
    };
    const store = createRouterCredentialStore(filePath, broken);
    const value = { password: 'rahasia', at: '2026-12-12T00:00:00.000Z' };
    expect(() => store.set('10.0.0.1', value)).not.toThrow();
    expect(store.get('10.0.0.1')).toEqual(value);
    expect(existsSync(filePath)).toBe(false);
  });

  test('get mengembalikan salinan (mutasi hasil get tak mengubah state tersimpan)', () => {
    const store = createRouterCredentialStore(filePath, null);
    store.set('10.0.0.1', { password: 'rahasia', at: '2026-12-12T00:00:00.000Z' });
    const copy = store.get('10.0.0.1');
    if (copy) copy.password = 'diubah';
    expect(store.get('10.0.0.1')?.password).toBe('rahasia');
  });

  // Minor #6 (perbaikan final putaran whole-branch, review akhir): identitas persis `"__proto__"` -- dari
  // router (tak dipercaya bentuknya) -- tak boleh memicu setter warisan `Object.prototype.__proto__` di mana
  // pun: baik lewat `set()` langsung, maupun lewat `parseCredentialMap` saat membaca peta dari disk (sekarang
  // `Object.fromEntries`, Minor #7). Dibuktikan DUA arah: entri `__proto__` terbaca sebagai entri biasa
  // (bukan properti warisan), DAN `Object.prototype` sendiri tak tersentuh (identitas lain tetap "tak ada").
  test('identitas "__proto__" lewat set(): tersimpan sebagai entri biasa, tanpa polusi Object.prototype', () => {
    const store = createRouterCredentialStore(filePath, null);
    store.set('__proto__', { password: 'rahasia', at: 't0' });
    expect(store.get('__proto__')).toEqual({ password: 'rahasia', at: 't0' });
    // Identitas lain yang belum pernah di-`set()` tetap "tak ada" -- tak diam-diam mewarisi entri __proto__.
    expect(store.get('router-lain')).toBeNull();
    expect(({} as Record<string, unknown>).password).toBeUndefined();
  });

  test('identitas "__proto__" dari peta persisten (disk): terbaca sebagai entri biasa, tanpa polusi prototype', () => {
    const protoDecrypt: RouterCredentialCrypto = {
      encrypt: fakeCrypto().encrypt,
      // PENTING: teks JSON literal ditulis LANGSUNG sebagai string, BUKAN
      // `JSON.stringify({ __proto__: {...} })` -- sintaks objek literal `{ __proto__: X }` (tanpa tanda kurung
      // siku) adalah kasus KHUSUS tata bahasa JS yang menyetel PROTOTIPE objek itu sendiri, bukan membuat
      // properti sendiri bernama "__proto__"; `JSON.stringify` atasnya akan menghasilkan `"{}"` (properti warisan
      // tak pernah ikut serial), sehingga tes ini tak sungguh menguji apa pun bila ditulis begitu. Teks JSON
      // mentah di bawah lolos jalur `JSON.parse` (yang MEMBUAT properti sendiri lewat `CreateDataPropertyOrThrow`,
      // kebal dari jebakan sintaks literal itu) -- ini yang sungguh mensimulasikan muatan JSON tak tepercaya
      // dengan key persis "__proto__" dari disk.
      decrypt: () => '{"__proto__":{"password":"dari-disk","at":"t1"}}',
    };
    // `.set()` sah lebih dulu untuk membuat folder+berkasnya (pola sama dengan tes "satu entri tak sah..." di
    // atas), baru ditimpa dengan muatan yang diuji.
    createRouterCredentialStore(filePath, fakeCrypto()).set('10.0.0.1', {
      password: 'sebelum',
      at: 't0',
    });
    writeFileSync(filePath, JSON.stringify({ v: 1, data: 'AAAA' }));
    const store = createRouterCredentialStore(filePath, protoDecrypt);
    expect(store.get('__proto__')).toEqual({ password: 'dari-disk', at: 't1' });
    expect(store.get('router-lain')).toBeNull();
    expect(({} as Record<string, unknown>).password).toBeUndefined();
  });
});
