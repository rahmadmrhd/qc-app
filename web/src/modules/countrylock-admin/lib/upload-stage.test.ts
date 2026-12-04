import type { ClFileDto, ClFolderDto } from '@shared/contract';
import { CL_BINARY_MAX_BYTES, CL_FILES_MAX, CL_TEXT_MAX_BYTES } from '@shared/countrylock-bundle';
import { describe, expect, test } from 'vitest';
import {
  buildStageRows,
  emptyNewFolders,
  fixStage,
  moveStagedFile,
  moveStagedFolder,
  newStagedFolderPath,
  planUploadStage,
  readStagedFiles,
  type StagedFile,
  type UploadStage,
} from './upload-stage';

function file(id: string, path: string, overrides: Partial<ClFileDto> = {}): ClFileDto {
  return {
    id,
    path,
    role: 'router',
    kind: 'text',
    headRev: 3,
    size: 10,
    sha256: 'a'.repeat(64),
    updatedAt: '2026-11-28T01:00:00.000Z',
    updatedBy: 'x',
    removed: false,
    ...overrides,
  };
}

const folder = (area: ClFolderDto['area'], path: string): ClFolderDto => ({
  id: `${area}:${path}`,
  area,
  path,
  updatedAt: '2026-12-04T01:00:00.000Z',
});

let counter = 0;
function staged(path: string, overrides: Partial<StagedFile> = {}): StagedFile {
  counter += 1;
  const slash = path.lastIndexOf('/');
  return {
    id: `s${counter}`,
    folder: slash < 0 ? '' : path.slice(0, slash),
    name: path.slice(slash + 1),
    size: 3,
    file: null,
    text: 'abc',
    resolve: '',
    ...overrides,
  };
}

const stageOf = (items: StagedFile[], folders: string[] = []): UploadStage => ({ items, folders });

const rowOf = (
  items: StagedFile[],
  files: ClFileDto[],
  options: { area?: 'computer' | 'router'; folders?: ClFolderDto[]; index?: number } = {},
) => {
  const plan = planUploadStage(
    stageOf(items),
    files,
    options.folders ?? [],
    options.area ?? 'router',
  );
  const row = plan.get(items[options.index ?? 0]?.id ?? '');
  if (row === undefined) throw new Error('baris rencana tidak ada');
  return row;
};

describe('planUploadStage', () => {
  test('tujuan mengikuti penulisan folder tersimpan di area itu saja', () => {
    const folders = [folder('router', 'MIKROTIK'), folder('computer', 'Lain')];
    const target = (path: string) => rowOf([staged(path)], [], { folders }).target;
    expect(target('mikrotik/a.npk')).toBe('MIKROTIK/a.npk');
    expect(target('mikrotik/sub/a.npk')).toBe('MIKROTIK/sub/a.npk');
    expect(target('lain/a.npk')).toBe('lain/a.npk');
  });

  test('nama otomatis dihitung dari tujuan berpenulisan tersimpan', () => {
    const row = rowOf(
      [staged('mikrotik/a.npk', { resolve: 'rename' })],
      [file('1', 'MIKROTIK/a.npk')],
      { folders: [folder('router', 'MIKROTIK')] },
    );
    expect(row).toMatchObject({ action: 'rename', target: 'MIKROTIK/a-2.npk' });
  });

  test('nama yang belum dipakai: baru, ke folder/nama', () => {
    expect(rowOf([staged('fw/a.cfg')], [])).toMatchObject({
      action: 'new',
      target: 'fw/a.cfg',
      conflict: false,
    });
  });

  test('bawaan bentrok = Lewati; berkas teks yang ada boleh ditimpa, tak peka huruf besar/kecil', () => {
    const existing = file('1', 'fw/A.cfg');
    expect(rowOf([staged('fw/a.cfg')], [existing])).toMatchObject({
      action: 'skip',
      conflict: true,
      canOverwrite: true,
      existing,
    });
    // Timpa memakai penulisan jalur yang tersimpan (server menolak penulisan lain).
    expect(rowOf([staged('fw/a.cfg', { resolve: 'overwrite' })], [existing])).toMatchObject({
      action: 'overwrite',
      target: 'fw/A.cfg',
    });
  });

  test('berkas terhapus tidak dianggap bentrok', () => {
    expect(rowOf([staged('a.cfg')], [file('1', 'a.cfg', { removed: true })]).action).toBe('new');
  });

  test('Timpa terlarang untuk settings.json', () => {
    const settings = file('1', 'settings.json', { role: 'settings' });
    const row = rowOf([staged('settings.json', { resolve: 'overwrite' })], [settings], {
      area: 'computer',
    });
    expect(row).toMatchObject({ action: 'skip', conflict: true, canOverwrite: false });
    expect(row.reason).toBe('settings.json hanya diubah lewat Pengaturan');
  });

  test('settings.json yang belum ada tidak dapat dibuat lewat unggah', () => {
    const row = rowOf([staged('Settings.JSON')], [], { area: 'computer' });
    expect(row.action).toBe('error');
    expect(row.reason).toMatch(/halaman Pengaturan Router/);
    expect(rowOf([staged('settings.json/x.cfg')], []).action).toBe('error');
  });

  test('Timpa terlarang untuk berkas teks yang ditimpa biner; biner boleh ditimpa', () => {
    const binary = staged('a.cfg', { text: null, resolve: 'overwrite' });
    expect(rowOf([binary], [file('1', 'a.cfg')])).toMatchObject({
      action: 'skip',
      canOverwrite: false,
      reason: 'Berkas teks tidak bisa ditimpa biner',
    });
    expect(rowOf([binary], [file('1', 'a.cfg', { kind: 'binary' })]).action).toBe('overwrite');
  });

  test('Timpa terlarang untuk nama yang dipakai area lain', () => {
    const row = rowOf(
      [staged('M/a.rsc', { resolve: 'overwrite' })],
      [file('1', 'M/a.rsc', { role: 'script' })],
    );
    expect(row).toMatchObject({
      action: 'skip',
      canOverwrite: false,
      reason: 'Nama sudah dipakai di area Komputer',
    });
  });

  test('Timpa terlarang untuk nama yang sama dengan folder (area mana pun, juga folder di daftar)', () => {
    const stored = rowOf([staged('paket')], [], { folders: [folder('computer', 'paket')] });
    expect(stored).toMatchObject({
      action: 'skip',
      canOverwrite: false,
      reason: 'Ada folder bernama sama',
    });
    expect(rowOf([staged('os')], [file('1', 'os/boot.cfg')]).reason).toBe(
      'Ada folder bernama sama',
    );
    expect(rowOf([staged('x'), staged('x/y.cfg')], []).reason).toBe('Ada folder bernama sama');
    const emptyNew = planUploadStage(
      stageOf([{ ...staged('baru'), id: 'e' }], ['baru']),
      [],
      [],
      'router',
    );
    expect(emptyNew.get('e')?.reason).toBe('Ada folder bernama sama');
  });

  test('nama kembar di daftar: yang kedua bentrok dan tidak boleh ditimpa', () => {
    const items = [staged('a.cfg'), staged('A.cfg', { resolve: 'overwrite' })];
    expect(rowOf(items, []).action).toBe('new');
    expect(rowOf(items, [], { index: 1 })).toMatchObject({
      action: 'skip',
      canOverwrite: false,
      reason: 'Ada berkas lain di daftar dengan nama ini',
    });
  });

  test('Nama otomatis memberi a-2.cfg dan melewati yang sudah terpakai (server, folder, dan daftar)', () => {
    const items = [staged('a.cfg', { resolve: 'rename' })];
    expect(rowOf(items, [file('1', 'a.cfg')])).toMatchObject({
      action: 'rename',
      target: 'a-2.cfg',
    });
    const crowded = [staged('a.cfg', { resolve: 'rename' }), staged('a-3.cfg')];
    expect(
      rowOf(crowded, [file('1', 'a.cfg')], { folders: [folder('computer', 'a-2.cfg')] }).target,
    ).toBe('a-4.cfg');
    const twins = [staged('b.cfg', { resolve: 'rename' }), staged('b.cfg', { resolve: 'rename' })];
    const targets = twins.map((_, index) => rowOf(twins, [file('1', 'b.cfg')], { index }).target);
    expect(targets).toEqual(['b-2.cfg', 'b-3.cfg']);
  });

  test('nama tidak sah = galat yang dapat diperbaiki', () => {
    const row = rowOf([staged('a b.cfg')], []);
    expect(row).toMatchObject({ action: 'error', canFix: true });
    expect(row.reason).toMatch(/Nama hanya boleh berisi/);
    expect(rowOf([staged('', { name: '' })], []).action).toBe('error');
  });

  test('nama terlarang = galat yang tidak dapat diperbaiki', () => {
    const row = rowOf([staged('foto.png')], []);
    expect(row).toMatchObject({ action: 'error', canFix: false });
    expect(row.reason).toBe('Berkas ditolak: berkas gambar .png');
  });

  test('area Komputer menolak biner', () => {
    expect(rowOf([staged('a.bin', { text: null })], [], { area: 'computer' })).toMatchObject({
      action: 'error',
      reason: 'Area Komputer hanya berisi teks',
    });
  });

  test('folder tujuan yang ternyata berkas = galat', () => {
    const row = rowOf([staged('x/y.cfg')], [file('1', 'x')]);
    expect(row.action).toBe('error');
    expect(row.reason).toMatch(/sudah berupa berkas/);
  });
});

describe('susunan', () => {
  test('Perbaiki semua mengganti karakter terlarang di nama dan folder serta membuang pilihan lama', () => {
    const items = [
      staged('Dir Baru/a b.cfg', { resolve: 'overwrite' }),
      staged('CON.cfg'),
      staged('ok.cfg', { resolve: 'rename' }),
    ];
    const stage = stageOf(items, ['Dir Baru']);
    const fixed = fixStage(stage, planUploadStage(stage, [], [], 'router'));
    expect(fixed.items.map((item) => [item.folder, item.name, item.resolve])).toEqual([
      ['Dir-Baru', 'a-b.cfg', ''],
      ['', 'CON-1.cfg', ''],
      ['', 'ok.cfg', 'rename'],
    ]);
    expect(fixed.folders).toEqual(['Dir-Baru']);
  });

  test('memindah berkas membuang pilihan bentrok lamanya', () => {
    const item = staged('a.cfg', { resolve: 'overwrite' });
    const moved = moveStagedFile(stageOf([item]), item.id, 'fw');
    expect(moved.items[0]).toMatchObject({ folder: 'fw', resolve: '' });
  });

  test('memindah folder membawa isinya; folder bernama sama menyatu', () => {
    const stage = stageOf(
      [staged('a/x.cfg'), staged('b/a/y.cfg', { resolve: 'overwrite' })],
      ['b/a/kosong'],
    );
    const moved = moveStagedFolder(stage, 'b/a', 'a');
    expect(moved.items.map((item) => `${item.folder}/${item.name}`)).toEqual([
      'a/x.cfg',
      'a/y.cfg',
    ]);
    expect(moved.items[1]?.resolve).toBe('');
    expect(moved.folders).toEqual(['a/kosong']);
  });

  test('folder baru bernama bawaan, berakhiran bila sudah ada', () => {
    expect(newStagedFolderPath(stageOf([]), [], [], 'router', '')).toBe('folder-baru');
    expect(
      newStagedFolderPath(
        stageOf([], ['fw/folder-baru']),
        [],
        [folder('router', 'fw/folder-baru-2')],
        'router',
        'fw',
      ),
    ).toBe('fw/folder-baru-3');
  });

  test('baris pohon: folder (baru atau sudah ada) lalu berkas, urut nama; kosong = tanpa baris', () => {
    expect(buildStageRows(stageOf([]), [], [], 'router')).toEqual([]);
    const rows = buildStageRows(
      stageOf([staged('z.cfg'), staged('fw/b.cfg'), staged('fw/a.cfg')], ['kosong']),
      [],
      [folder('router', 'fw')],
      'router',
    );
    expect(
      rows.map((row) =>
        row.kind === 'file'
          ? `${row.depth} ${row.item.name}`
          : `${row.depth} ${row.path} ${row.isNew}`,
      ),
    ).toEqual(['0  false', '1 fw false', '2 a.cfg', '2 b.cfg', '1 kosong true', '1 z.cfg']);
  });
});

describe('readStagedFiles', () => {
  const read = (
    picked: { file: File; folder: string }[],
    options: { base?: string; files?: ClFileDto[]; items?: StagedFile[] } = {},
  ) =>
    readStagedFiles(picked, {
      base: options.base ?? '',
      files: options.files ?? [],
      items: options.items ?? [],
    });
  const pick = (name: string, content: BlobPart = 'x', folderPath = '', type = '') => ({
    file: new File([content], name, { type }),
    folder: folderPath,
  });

  test('teks dan biner dikenali dari isi; folder relatif digabung dengan folder dasar', async () => {
    const result = await read(
      [
        pick('a.cfg', '\uFEFFset\r\n', 'paket'),
        pick('b.bin', new Uint8Array([1, 0, 2])),
        pick('besar.cfg', 'a'.repeat(CL_TEXT_MAX_BYTES + 1)),
      ],
      { base: 'fw' },
    );
    expect(result.items.map((item) => [item.folder, item.name, item.text === null])).toEqual([
      ['fw/paket', 'a.cfg', false],
      ['fw', 'b.bin', true],
      ['fw', 'besar.cfg', true],
    ]);
    // BOM dan CRLF dipertahankan: isinya dikirim apa adanya ke router jump.
    expect(result.items[0]?.text).toBe('\uFEFFset\r\n');
  });

  test('ditolak menurut nama, isi, dan jenis dari peramban; tidak dimasukkan ke daftar', async () => {
    const result = await read([
      pick('foto.JPG', 'x', 'p'),
      pick('catatan.cfg', '%PDF-1.7'),
      pick('rekaman.dat', 'x', '', 'audio/x-tak-dikenal'),
      pick('Thumbs.db'),
      pick('ok.cfg'),
    ]);
    expect(result.items.map((item) => item.name)).toEqual(['ok.cfg']);
    expect(result.rejected).toEqual([
      { name: 'p/foto.JPG', reason: 'berkas gambar .jpg' },
      { name: 'catatan.cfg', reason: 'isinya PDF' },
      { name: 'rekaman.dat', reason: 'dikenali peramban sebagai audio/x-tak-dikenal' },
      { name: 'Thumbs.db', reason: 'berkas sistem komputer' },
    ]);
  });

  test('berkas kosong dan melebihi 64 MB dilewati dan dihitung', async () => {
    const big = new File(['x'], 'raksasa.npk');
    Object.defineProperty(big, 'size', { value: CL_BINARY_MAX_BYTES + 1 });
    const result = await read([pick('kosong.cfg', ''), { file: big, folder: '' }]);
    expect(result).toMatchObject({ items: [], empty: 1, large: 1 });
  });

  test('paling banyak 400 berkas sekali unggah', async () => {
    const many = Array.from({ length: CL_FILES_MAX + 1 }, (_, index) => pick(`f${index}.cfg`));
    const result = await read(many);
    expect(result.items).toHaveLength(CL_FILES_MAX);
    expect(result.skipped).toBe(1);
  });

  test('sisa tempat bundel hanya dipakai berkas baru; yang menimpa tetap dimuat', async () => {
    const files = Array.from({ length: CL_FILES_MAX - 1 }, (_, index) =>
      file(String(index), `ada${index}.cfg`),
    );
    const result = await read([pick('baru1.cfg'), pick('baru2.cfg'), pick('ada0.cfg')], { files });
    expect(result.items.map((item) => item.name)).toEqual(['baru1.cfg', 'ada0.cfg']);
    expect(result.skipped).toBe(1);
  });
});

describe('batas 20 folder pada daftar unggah', () => {
  const stored = Array.from({ length: 19 }, (_, index) => folder('router', `f${index}`));
  const MESSAGE = 'Paling banyak 20 folder';

  test('baris yang akan menambah folder melewati batas ditandai, dihitung menurut urutan daftar', () => {
    const items = [staged('a/x.cfg'), staged('b/y.cfg'), staged('a/z.cfg'), staged('f1/w.cfg')];
    const plan = planUploadStage(stageOf(items), [], stored, 'router');
    expect(items.map((item) => plan.get(item.id)?.action)).toEqual(['new', 'error', 'new', 'new']);
    expect(plan.get(items[1]?.id ?? '')?.reason).toBe(MESSAGE);
  });

  test('folder kosong dihitung sesudah folder yang lahir bersama berkas', () => {
    const stage = stageOf([staged('a/x.cfg')], ['kosong']);
    const plan = planUploadStage(stage, [], stored, 'router');
    expect(emptyNewFolders(stage, [], stored, 'router', plan)).toEqual([
      { path: 'kosong', target: 'kosong', reason: MESSAGE },
    ]);
    const alone = stageOf([], ['kosong', 'lain']);
    expect(
      emptyNewFolders(
        alone,
        [],
        stored,
        'router',
        planUploadStage(alone, [], stored, 'router'),
      ).map((entry) => entry.reason),
    ).toEqual(['', MESSAGE]);
  });
});

describe('karakter tersembunyi pada berkas yang masuk (spek 2026-12-04 §7.10)', () => {
  const picked = () => [{ file: new File(['a\nb\u007F'], 'a.rsc'), folder: '' }];

  test('area Komputer menyebut barisnya; Router jump menerimanya sebagai biner', async () => {
    const { items } = await readStagedFiles(picked(), { base: '', files: [], items: [] });
    expect(items[0]?.text).toBeNull();
    expect(rowOf(items, [], { area: 'computer' })).toMatchObject({
      action: 'error',
      reason: 'Baris 2 memuat karakter tersembunyi',
    });
    expect(rowOf(items, [], { area: 'router' }).action).toBe('new');
  });
});

describe('mengganti berkas teks Router jump dengan isi berkarakter tersembunyi', () => {
  const existing = [file('1', 'a.cfg')];

  test('Timpa terlarang dengan menyebut baris karakter tersembunyinya', () => {
    const row = rowOf([staged('a.cfg', { text: null, hiddenLine: 4 })], existing);
    expect(row).toMatchObject({
      conflict: true,
      canOverwrite: false,
      reason: 'Baris 4 memuat karakter tersembunyi',
    });
  });

  test('biner biasa tetap disebut biner', () => {
    expect(rowOf([staged('a.cfg', { text: null })], existing).reason).toBe(
      'Berkas teks tidak bisa ditimpa biner',
    );
  });
});
