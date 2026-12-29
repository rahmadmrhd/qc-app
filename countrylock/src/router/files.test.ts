import { describe, expect, test } from 'bun:test';
import { CL_ROUTER_RECORD_MAX, routerRecordLength } from '../../../shared/countrylock-bundle';
import {
  FILES_RECORD_MAX,
  parseFilesRecord,
  peakExtraBytes,
  pendingFilesRecord,
  planRouterFiles,
  routerSyncState,
  serializeFilesRecord,
} from './files';

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
const HASH = 'c'.repeat(64);
const record = (files: Record<string, string>) =>
  serializeFilesRecord(new Map(Object.entries(files)));

describe('planRouterFiles', () => {
  test('sha tercatat dan ukuran sama = tak ada pekerjaan', () => {
    const plan = planRouterFiles([{ path: 'x/a.bin', sha256: A, size: 5 }], {
      record: record({ 'x/a.bin': A }),
      listing: [{ name: 'temp/x/a.bin', size: 5 }],
    });
    expect(plan).toEqual({ send: [], remove: [], clean: true });
  });

  test('ukuran sama tetapi tak tercatat tetap dikirim', () => {
    const plan = planRouterFiles([{ path: 'a.bin', sha256: A, size: 5 }], {
      record: null,
      listing: [{ name: 'temp/a.bin', size: 5 }],
    });
    expect(plan.send).toEqual([{ path: 'a.bin', sha256: A, size: 5, replaces: 5 }]);
  });

  test('hilang, ukuran berubah, atau sha berubah = dikirim', () => {
    const plan = planRouterFiles(
      [
        { path: 'hilang', sha256: A, size: 1 },
        { path: 'ukuran', sha256: A, size: 1 },
        { path: 'sha', sha256: B, size: 1 },
      ],
      {
        record: record({ hilang: A, ukuran: A, sha: A }),
        listing: [
          { name: 'temp/ukuran', size: 2 },
          { name: 'temp/sha', size: 1 },
        ],
      },
    );
    expect(plan.send.map((f) => [f.path, f.replaces])).toEqual([
      ['hilang', null],
      ['ukuran', 2],
      ['sha', 1],
    ]);
  });

  test('hanya berkas yang pernah dikelola yang dihapus', () => {
    const plan = planRouterFiles([], {
      record: record({ lama: A, 'sudah-hilang': A }),
      listing: [
        { name: 'temp/lama', size: 1 },
        { name: 'temp/milik-orang', size: 1 },
        { name: 'lama', size: 1 },
      ],
    });
    expect(plan.remove).toEqual(['lama']);
    expect(plan.clean).toBe(false);
  });

  test('jalur berbahaya di catatan router diabaikan', () => {
    const paths = ['../flash/x', '/abs', 'a//b', 'a/./b', 'a\\b', 'a\nb', ''];
    const source = record(Object.fromEntries(paths.map((path) => [path, A])));
    expect(parseFilesRecord(source).size).toBe(0);
  });

  test('catatan rusak dianggap kosong', () => {
    for (const source of [null, '', '{', 'null', '{"v":2,"files":{}}', '{"v":1,"files":3}']) {
      expect(parseFilesRecord(source).size).toBe(0);
    }
  });
});

test('catatan selama sinkron mengosongkan sha yang akan disentuh saja', () => {
  const old = new Map([
    ['tetap', A],
    ['ganti', A],
    ['hapus', A],
  ]);
  const pending = pendingFilesRecord(old, {
    send: [
      { path: 'ganti', sha256: B, size: 1, replaces: 1 },
      { path: 'baru', sha256: B, size: 1, replaces: null },
    ],
    remove: ['hapus'],
    clean: false,
  });
  expect(Object.fromEntries(pending)).toEqual({ tetap: A, ganti: '', hapus: '', baru: '' });
  expect(parseFilesRecord(serializeFilesRecord(pending))).toEqual(new Map(pending));
});

test('sisa unggahan milik berkas terkelola yang keluar dari bundel ikut dihapus', () => {
  const plan = planRouterFiles([], {
    record: record({ baru: '' }),
    listing: [
      { name: 'temp/baru.qc-part', size: 3 },
      { name: 'temp/orang.qc-part', size: 3 },
    ],
  });
  expect(plan.remove).toEqual(['baru.qc-part']);
});

test('catatan selalu ASCII sehingga panjangnya sama dengan byte', () => {
  const files = new Map([['é/データ.cfg', A]]);
  const source = serializeFilesRecord(files);
  expect(Buffer.byteLength(source)).toBe(source.length);
  expect(parseFilesRecord(source)).toEqual(files);
});

test('ruang puncak menghitung berkas sementara di samping yang lama', () => {
  const file = (size: number, replaces: number | null) => ({
    path: 'p',
    sha256: A,
    size,
    replaces,
  });
  expect(peakExtraBytes({ send: [file(10, 10), file(10, 10)], remove: [], clean: false })).toBe(10);
  expect(peakExtraBytes({ send: [file(10, null), file(5, null)], remove: [], clean: false })).toBe(
    15,
  );
});

describe('routerSyncState', () => {
  const source = JSON.stringify({
    v: 1,
    bundle: 1,
    routerHash: HASH,
    mode: '',
    at: '2026-12-26T00:00:00Z',
  });
  const marker = { readable: true, source };
  const files = [{ path: 'a', sha256: A, size: 1 }];
  const good = { record: record({ a: A }), listing: [{ name: 'temp/a', size: 1 }] };

  test('penanda cocok saja tidak cukup', () => {
    const bundle = { routerHash: HASH, files };
    expect(routerSyncState({ marker, files: good }, bundle)).toBe('in-sync');
    expect(routerSyncState({ marker, files: { ...good, record: null } }, bundle)).toBe(
      'out-of-sync',
    );
    expect(routerSyncState({ marker, files: { ...good, listing: [] } }, bundle)).toBe(
      'out-of-sync',
    );
    expect(routerSyncState({ marker, files: null }, bundle)).toBe('unreadable');
  });

  test('status penanda selain cocok diteruskan apa adanya', () => {
    const bundle = { routerHash: B, files };
    expect(routerSyncState({ marker, files: good }, bundle)).toBe('out-of-sync');
    expect(routerSyncState({ marker: { readable: true, source: null }, files: good }, bundle)).toBe(
      'none',
    );
  });
});

// Server menolak bundel menurut ukuran ini; dua bundel berurutan harus muat bersama dalam satu catatan.
test('ukuran catatan yang dihitung server sama dengan yang ditulis ke router', () => {
  const paths = ['a.bin', 'x/b"c.cfg', 'é/\u{1F600}.bin'];
  const written = serializeFilesRecord(new Map(paths.map((path) => [path, A])));
  expect(routerRecordLength(paths)).toBe(written.length);
  expect(CL_ROUTER_RECORD_MAX * 2).toBeLessThanOrEqual(FILES_RECORD_MAX);
});
