import type { ClFileDto, ClFolderDto } from '@shared/contract';
import { describe, expect, test } from 'vitest';
import {
  areaOf,
  buildFileTree,
  folderKey,
  folderList,
  folderProblem,
  pathProblem,
  type TreeRow,
  treeGuides,
} from './file-tree';

function file(path: string, role: ClFileDto['role'] = 'script', id = path): ClFileDto {
  return {
    id,
    path,
    role,
    kind: role === 'router' ? 'binary' : 'text',
    headRev: 1,
    size: 1,
    sha256: 'a'.repeat(64),
    updatedAt: '2026-11-28T01:00:00.000Z',
    updatedBy: 'x',
    removed: false,
  };
}

function folder(area: ClFolderDto['area'], path: string): ClFolderDto {
  return { id: `${area}:${path}`, area, path, updatedAt: '2026-12-04T01:00:00.000Z' };
}

const BASIC = [
  file('settings.json', 'settings'),
  file('MIKROTIK/a.txt'),
  file('os.npk', 'router'),
  file('fw/b.npk', 'router'),
];

/** Ringkas baris menjadi teks `jenis:nama@kedalaman` agar urutan dan kedalaman mudah dibandingkan. */
function shape(rows: readonly TreeRow[]): string[] {
  return rows.map((row) => {
    if (row.kind === 'area') return `area:${row.area}(${row.fileCount})`;
    if (row.kind === 'folder') return `folder:${row.folder}(${row.fileCount})@${row.depth}`;
    return `file:${row.file.path}@${row.depth}`;
  });
}

describe('areaOf', () => {
  test('pengaturan dan skrip = komputer, berkas router = router jump', () => {
    expect(areaOf({ role: 'settings' })).toBe('computer');
    expect(areaOf({ role: 'script' })).toBe('computer');
    expect(areaOf({ role: 'router' })).toBe('router');
  });
});

describe('buildFileTree', () => {
  test('pohon dasar: Komputer lalu Router jump, folder sebelum berkas, kedalaman dan jumlah berkas', () => {
    expect(shape(buildFileTree(BASIC, [], new Set(), ''))).toEqual([
      'area:computer(2)',
      'folder:MIKROTIK(1)@1',
      'file:MIKROTIK/a.txt@1',
      'file:settings.json@0',
      'area:router(2)',
      'folder:fw(1)@1',
      'file:fw/b.npk@1',
      'file:os.npk@0',
    ]);
  });

  test('kedua area selalu ada walau kosong', () => {
    expect(shape(buildFileTree([], [], new Set(), ''))).toEqual([
      'area:computer(0)',
      'area:router(0)',
    ]);
  });

  test('folder bertingkat memakai kedalaman menurut jumlah segmen dan fileCount keturunan', () => {
    const rows = buildFileTree([file('a/b/c.txt'), file('a/d.txt')], [], new Set(), '');
    expect(shape(rows)).toEqual([
      'area:computer(2)',
      'folder:a(2)@1',
      'folder:a/b(1)@2',
      'file:a/b/c.txt@2',
      'file:a/d.txt@1',
      'area:router(0)',
    ]);
  });

  test('area dan folder yang dilipat menyembunyikan isinya; barisnya tetap ada dengan open=false', () => {
    const rows = buildFileTree(
      BASIC,
      [],
      new Set([folderKey('computer', 'MIKROTIK'), folderKey('router', '')]),
      '',
    );
    expect(shape(rows)).toEqual([
      'area:computer(2)',
      'folder:MIKROTIK(1)@1',
      'file:settings.json@0',
      'area:router(2)',
    ]);
    expect(rows.find((row) => row.kind === 'folder')).toMatchObject({ open: false });
    expect(rows.find((row) => row.kind === 'area' && row.area === 'router')).toMatchObject({
      open: false,
    });
  });

  test('pencarian menyaring berkas, hanya menampilkan folder berisi hasil, dan membuka yang dilipat', () => {
    const rows = buildFileTree(BASIC, [], new Set([folderKey('computer', 'MIKROTIK')]), 'A.TXT');
    expect(shape(rows)).toEqual([
      'area:computer(1)',
      'folder:MIKROTIK(1)@1',
      'file:MIKROTIK/a.txt@1',
      'area:router(0)',
    ]);
  });

  test('berkas lawan folder (a dan a/b) tampil keduanya tanpa melempar', () => {
    const rows = buildFileTree([file('a'), file('a/b')], [], new Set(), '');
    expect(shape(rows)).toEqual([
      'area:computer(2)',
      'folder:a(1)@1',
      'file:a/b@1',
      'file:a@0',
      'area:router(0)',
    ]);
  });

  test('folder yang hanya beda huruf besar/kecil tidak tampil kembar', () => {
    const rows = buildFileTree([file('M/a.txt'), file('m/b.txt')], [], new Set(), '');
    expect(rows.filter((row) => row.kind === 'folder')).toHaveLength(1);
  });

  test('nama dasar router kembar di folder berbeda sama-sama tampil', () => {
    const rows = buildFileTree(
      [file('x/os.npk', 'router'), file('y/os.npk', 'router')],
      [],
      new Set(),
      '',
    );
    expect(rows.filter((row) => row.kind === 'file')).toHaveLength(2);
  });

  test('berkas terhapus tidak tampil', () => {
    const rows = buildFileTree([{ ...file('a.txt'), removed: true }], [], new Set(), '');
    expect(shape(rows)).toEqual(['area:computer(0)', 'area:router(0)']);
  });

  test('400 berkas: semuanya muncul tepat sekali dan urutan stabil', () => {
    const many = Array.from({ length: 400 }, (_, index) =>
      file(`F${index % 8}/s${String(index).padStart(3, '0')}.txt`, 'script', `id${index}`),
    );
    const rows = buildFileTree(many, [], new Set(), '');
    expect(rows.filter((row) => row.kind === 'file')).toHaveLength(400);
    expect(rows.filter((row) => row.kind === 'folder')).toHaveLength(8);
    expect(rows[0]).toMatchObject({ kind: 'area', fileCount: 400 });
    expect(shape(buildFileTree(many, [], new Set(), ''))).toEqual(shape(rows));
  });
});

describe('buildFileTree dengan folder tersimpan', () => {
  test('folder tersimpan tanpa berkas tampil di areanya saja', () => {
    const rows = buildFileTree(
      BASIC,
      [folder('router', 'kosong'), folder('computer', 'MIKROTIK'), folder('computer', 'a/b')],
      new Set(),
      '',
    );
    expect(shape(rows)).toEqual([
      'area:computer(2)',
      'folder:a(0)@1',
      'folder:a/b(0)@2',
      'folder:MIKROTIK(1)@1',
      'file:MIKROTIK/a.txt@1',
      'file:settings.json@0',
      'area:router(2)',
      'folder:fw(1)@1',
      'file:fw/b.npk@1',
      'folder:kosong(0)@1',
      'file:os.npk@0',
    ]);
  });

  test('saat mencari, folder tersimpan yang tak memuat hasil disembunyikan', () => {
    const rows = buildFileTree(BASIC, [folder('computer', 'kosong')], new Set(), 'a.txt');
    expect(shape(rows)).toEqual([
      'area:computer(1)',
      'folder:MIKROTIK(1)@1',
      'file:MIKROTIK/a.txt@1',
      'area:router(0)',
    ]);
  });
});

describe('folder beda huruf dari berkas lama', () => {
  const files = [file('mikrotik/b.txt'), file('Mikrotik/Sub/c.txt'), file('MIKROTIK/a.txt')];
  const stored = [folder('computer', 'MIKROTIK'), folder('computer', 'MIKROTIK/sub')];

  test('disatukan memakai penulisan folder tersimpan; jalur berkas tetap', () => {
    expect(shape(buildFileTree(files, stored, new Set(), ''))).toEqual([
      'area:computer(3)',
      'folder:MIKROTIK(3)@1',
      'folder:MIKROTIK/sub(1)@2',
      'file:Mikrotik/Sub/c.txt@2',
      'file:MIKROTIK/a.txt@1',
      'file:mikrotik/b.txt@1',
      'area:router(0)',
    ]);
    expect(folderList(files, stored, 'computer', ['mikrotik/SUB'])).toEqual([
      'MIKROTIK',
      'MIKROTIK/sub',
    ]);
  });

  test('saat mencari tetap memakai penulisan tersimpan', () => {
    expect(shape(buildFileTree(files, stored, new Set(), 'b.txt'))).toEqual([
      'area:computer(1)',
      'folder:MIKROTIK(1)@1',
      'file:mikrotik/b.txt@1',
      'area:router(0)',
    ]);
  });

  test('tanpa folder tersimpan: satu folder dengan penulisan berkas pertama', () => {
    expect(folderList(files, [], 'computer')).toEqual(['mikrotik', 'mikrotik/Sub']);
    expect(shape(buildFileTree(files, [], new Set(), '')).slice(0, 3)).toEqual([
      'area:computer(3)',
      'folder:mikrotik(3)@1',
      'folder:mikrotik/Sub(1)@2',
    ]);
  });
});

describe('folderList', () => {
  test('gabungan folder tersimpan dan awalan jalur berkas area itu, urut induk lalu anak', () => {
    const files = [file('a/b/c.txt'), file('z/d.txt'), file('fw/os.npk', 'router')];
    const folders = [
      folder('computer', 'a-b'),
      folder('computer', 'z'),
      folder('router', 'kosong'),
    ];
    expect(folderList(files, folders, 'computer')).toEqual(['a', 'a/b', 'a-b', 'z']);
    expect(folderList(files, folders, 'router')).toEqual(['fw', 'kosong']);
  });

  test('folder tambahan beserta induknya ikut; berkas terhapus tidak', () => {
    const files = [{ ...file('lama/x.txt'), removed: true }];
    expect(folderList(files, [], 'computer', ['baru/dalam', ''])).toEqual(['baru', 'baru/dalam']);
  });
});

describe('pathProblem', () => {
  const files = [file('MIKROTIK/a.txt'), file('x')];
  const folders = [folder('router', 'kosong')];
  test('jalur bebas = null', () => {
    expect(pathProblem(files, folders, 'MIKROTIK/b.txt')).toBeNull();
  });
  test('jalur yang sama (tak peka huruf) ditolak', () => {
    expect(pathProblem(files, folders, 'mikrotik/A.TXT')).toMatch(/Sudah ada berkas/);
  });
  test('berkas lawan folder ditolak dua arah', () => {
    expect(pathProblem(files, folders, 'x/y.txt')).toMatch(/sudah berupa berkas/);
    expect(pathProblem(files, folders, 'MIKROTIK')).toMatch(/sudah menjadi folder/);
  });
  test('nama yang sama dengan folder tersimpan di area mana pun ditolak', () => {
    expect(pathProblem(files, folders, 'KOSONG')).toMatch(/Sudah ada folder bernama "kosong"/);
    expect(pathProblem(files, folders, 'kosong/y.txt')).toBeNull();
  });
});

describe('folderProblem', () => {
  const files = [file('MIKROTIK/a.txt'), file('x')];
  test('akar area dan folder sah = null, juga yang sudah ada', () => {
    expect(folderProblem(files, '')).toBeNull();
    expect(folderProblem(files, 'MIKROTIK')).toBeNull();
    expect(folderProblem(files, 'baru/dalam')).toBeNull();
  });
  test('nama tidak sah, folder bernama settings.json, dan bentrok dengan berkas ditolak', () => {
    expect(folderProblem(files, 'a b')).toMatch(/Nama hanya boleh/);
    expect(folderProblem(files, 'a/../b')).toMatch(/\. atau \.\./);
    expect(folderProblem(files, 'Settings.json/x')).toMatch(/hanya untuk berkas pengaturan/);
    expect(folderProblem(files, 'X')).toMatch(/"x" sudah berupa berkas/);
    expect(folderProblem(files, 'mikrotik/A.txt/dalam')).toMatch(/sudah berupa berkas/);
  });
});

describe('treeGuides', () => {
  test('garis tegak menerus selama ada saudara berikutnya; siku hanya di tingkat baris itu', () => {
    const guides = treeGuides([0, 1, 2, 2, 1, 0]).map((row) =>
      row.map((guide) => `${guide.vertical}${guide.elbow ? '+siku' : ''}`),
    );
    expect(guides).toEqual([
      [],
      ['full+siku'],
      ['full', 'full+siku'],
      ['full', 'half+siku'],
      ['half+siku'],
      [],
    ]);
  });

  test('baris dalam di bawah saudara terakhir tidak memanjangkan garis induknya', () => {
    const guides = treeGuides([0, 1, 2, 0, 1]);
    expect(guides[2]?.[0]).toEqual({ vertical: 'none', elbow: false });
  });
});
