import type { ClFileDto, ClFolderDto } from '@shared/contract';
import { describe, expect, test } from 'vitest';
import { isCovered, selectableKeys, selectedSubjects, targetOfRow } from './file-selection';
import { buildFileTree, type TreeRow } from './file-tree';

function file(id: string, path: string, overrides: Partial<ClFileDto> = {}): ClFileDto {
  return {
    id,
    path,
    role: 'router',
    kind: 'text',
    headRev: 1,
    size: 10,
    sha256: 'a'.repeat(64),
    updatedAt: '2026-12-04T01:00:00.000Z',
    updatedBy: 'admin@x.com',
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

const files = [
  file('set', 'settings.json', { role: 'settings' }),
  file('s', 'MIKROTIK/ac.rsc', { role: 'script' }),
  file('a', 'OS/sub/boot.cfg'),
  file('x', 'lepas.npk'),
];
const folders = [folder('router', 'OS'), folder('router', 'kosong')];

const rows = (): TreeRow[] => buildFileTree(files, folders, new Set(), '');
const rowOf = (title: string): TreeRow => {
  const found = rows().find(
    (row) =>
      (row.kind === 'file' && row.file.path === title) ||
      (row.kind === 'folder' && row.folder === title) ||
      (row.kind === 'area' && row.area === title),
  );
  if (found === undefined) throw new Error(`baris ${title} tidak ada`);
  return found;
};

describe('pemilihan berkas', () => {
  test('baris area dan settings.json bukan sasaran', () => {
    expect(targetOfRow(rowOf('computer'))).toBeNull();
    expect(targetOfRow(rowOf('settings.json'))).toBeNull();
    expect(targetOfRow(rowOf('OS'))).toEqual({ kind: 'folder', area: 'router', path: 'OS' });
    expect(targetOfRow(rowOf('lepas.npk'))).toEqual({ kind: 'file', id: 'x' });
  });

  test('kunci yang dapat dipilih mencakup seluruh pohon, juga folder kosong', () => {
    expect([...selectableKeys(files, folders)].sort()).toEqual(
      [
        'folder:computer:mikrotik',
        'file:s',
        'folder:router:os',
        'folder:router:os/sub',
        'file:a',
        'folder:router:kosong',
        'file:x',
      ].sort(),
    );
  });

  test('baris di bawah folder terpilih tercakup; foldernya sendiri tidak', () => {
    const selected = new Set(['folder:router:os']);
    expect(isCovered(rowOf('OS'), selected)).toBe(false);
    expect(isCovered(rowOf('OS/sub'), selected)).toBe(true);
    expect(isCovered(rowOf('OS/sub/boot.cfg'), selected)).toBe(true);
    expect(isCovered(rowOf('lepas.npk'), selected)).toBe(false);
    expect(isCovered(rowOf('MIKROTIK/ac.rsc'), selected)).toBe(false);
  });

  test('sasaran terpilih tanpa yang sudah tercakup foldernya dan tanpa kunci basi', () => {
    const selected = new Set(['folder:router:os', 'file:a', 'file:x', 'file:hilang']);
    expect(selectedSubjects(selected, files, folders)).toEqual([
      { target: { kind: 'folder', area: 'router', path: 'OS' }, area: 'router', path: 'OS' },
      { target: { kind: 'file', id: 'x' }, area: 'router', path: 'lepas.npk' },
    ]);
  });
});
