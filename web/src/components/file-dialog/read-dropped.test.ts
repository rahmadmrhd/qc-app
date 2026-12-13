import { describe, expect, test } from 'vitest';
import { type EntryLike, pickedFromFiles, readDropped, readEntryTree } from './read-dropped';

const fileEntry = (name: string): EntryLike => ({
  isFile: true,
  isDirectory: false,
  name,
  file: (ok) => ok(new File(['x'], name)),
});

/** Folder tiruan: `readEntries` memberi isinya bertahap (seperti Chrome), diakhiri gelombang kosong. */
function folderEntry(name: string, children: EntryLike[], batch = 2): EntryLike {
  return {
    isFile: false,
    isDirectory: true,
    name,
    createReader: () => {
      let offset = 0;
      return {
        readEntries: (ok) => {
          const next = children.slice(offset, offset + batch);
          offset += batch;
          ok(next);
        },
      };
    },
  };
}

const paths = (files: { file: File; folder: string }[]) =>
  files.map((entry) =>
    entry.folder === '' ? entry.file.name : `${entry.folder}/${entry.file.name}`,
  );

describe('readEntryTree', () => {
  test('folder dibaca rekursif sampai gelombang kosong dan susunannya dipertahankan', async () => {
    const tree = folderEntry('paket', [
      fileEntry('a.cfg'),
      fileEntry('b.cfg'),
      folderEntry('sub', [fileEntry('c.cfg')]),
      fileEntry('d.cfg'),
    ]);
    const result = await readEntryTree([tree, fileEntry('lepas.cfg')]);
    expect(paths(result.files)).toEqual([
      'paket/a.cfg',
      'paket/b.cfg',
      'paket/sub/c.cfg',
      'paket/d.cfg',
      'lepas.cfg',
    ]);
    expect(result.failed).toBe(false);
  });

  test('entri yang gagal dibaca ditandai tanpa menghentikan sisanya', async () => {
    const broken: EntryLike = {
      isFile: true,
      isDirectory: false,
      name: 'rusak',
      file: (_ok, fail) => fail?.(new Error('tak terbaca')),
    };
    const result = await readEntryTree([broken, fileEntry('a.cfg')]);
    expect(paths(result.files)).toEqual(['a.cfg']);
    expect(result.failed).toBe(true);
  });

  const three = () => folderEntry('p', [fileEntry('1'), fileEntry('2'), fileEntry('3')]);

  test('berhenti pada batas dan menandai terpotong', async () => {
    const inside = await readEntryTree([three()], 2);
    expect(inside.files).toHaveLength(2);
    expect(inside.truncated).toBe(true);
    const loose = await readEntryTree([fileEntry('a'), fileEntry('b'), fileEntry('c')], 2);
    expect(loose.files).toHaveLength(2);
    expect(loose.truncated).toBe(true);
  });

  test('jumlah tepat pada batas tidak ditandai terpotong', async () => {
    expect((await readEntryTree([three()], 3)).truncated).toBe(false);
    expect((await readEntryTree([fileEntry('a'), fileEntry('b')], 2)).truncated).toBe(false);
  });
});

describe('readDropped dan pickedFromFiles', () => {
  test('tanpa webkitGetAsEntry: memakai daftar berkas biasa', async () => {
    const transfer = { items: [], files: [new File(['x'], 'a.cfg')] } as unknown as DataTransfer;
    expect(paths((await readDropped(transfer)).files)).toEqual(['a.cfg']);
  });

  test('dengan webkitGetAsEntry: entri diambil saat itu juga lalu dibaca', async () => {
    let valid = true;
    const item = { webkitGetAsEntry: () => (valid ? folderEntry('p', [fileEntry('a')]) : null) };
    const transfer = { items: [item], files: [] } as unknown as DataTransfer;
    const pending = readDropped(transfer);
    // Peramban mengosongkan `items` begitu penangan drop selesai.
    valid = false;
    expect(paths((await pending).files)).toEqual(['p/a']);
  });

  test('pilihan folder: folder diambil dari webkitRelativePath', () => {
    const inside = new File(['x'], 'a.cfg');
    Object.defineProperty(inside, 'webkitRelativePath', { value: 'paket/sub/a.cfg' });
    expect(paths(pickedFromFiles([inside, new File(['x'], 'b.cfg')]))).toEqual([
      'paket/sub/a.cfg',
      'b.cfg',
    ]);
  });
});
