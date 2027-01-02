import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { removeTempDirSync } from '../../test-support/safe-rm';
import { createOcrLinkIdentity } from './ocr-link';
import { createSettingsStore } from './settings';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'qc-ocr-id-'));
});
afterEach(() => {
  removeTempDirSync(dir);
});

describe('createOcrLinkIdentity', () => {
  test('computerId dan epoch tetap sesudah settings dibaca ulang; session berubah per proses', () => {
    const file = join(dir, 'settings.json');
    const first = createOcrLinkIdentity(createSettingsStore(file), {
      hostname: () => 'PC-QC-01',
    });
    const id1 = first.identity();
    expect(id1.name).toBe('PC-QC-01');
    expect(first.identity()).toEqual(id1);

    const second = createOcrLinkIdentity(createSettingsStore(file), {
      hostname: () => 'PC-QC-01',
    });
    const id2 = second.identity();
    expect(id2.computerId).toBe(id1.computerId);
    expect(id2.epoch).toBe(id1.epoch);
    expect(id2.name).toBe('PC-QC-01');
    expect(id2.session).not.toBe(id1.session);
  });

  test('rotate hanya mengganti epoch dan bertahan setelah dibaca ulang', () => {
    const file = join(dir, 'settings.json');
    const store = createSettingsStore(file);
    const idStore = createOcrLinkIdentity(store, { hostname: () => 'PC-QC-02' });
    const before = idStore.identity();
    idStore.rotate();
    const after = idStore.identity();

    expect(after.computerId).toBe(before.computerId);
    expect(after.name).toBe(before.name);
    expect(after.session).toBe(before.session);
    expect(after.epoch).not.toBe(before.epoch);

    const reopened = createOcrLinkIdentity(createSettingsStore(file)).identity();
    expect(reopened.computerId).toBe(before.computerId);
    expect(reopened.epoch).toBe(after.epoch);
  });

  test('nama komputer dibersihkan dari karakter kontrol, dipotong 100 karakter, dan jatuh ke Komputer bila kosong', () => {
    const file = join(dir, 'settings.json');
    const store = createSettingsStore(file);
    expect(
      createOcrLinkIdentity(store, { hostname: () => '  PC\n\tQC-01\x7f  ' }).identity().name,
    ).toBe('PCQC-01');
    expect(createOcrLinkIdentity(store, { hostname: () => '   \n\r  ' }).identity().name).toBe(
      'Komputer',
    );
    expect(createOcrLinkIdentity(store, { hostname: () => 'X'.repeat(150) }).identity().name).toBe(
      'X'.repeat(100),
    );
  });
});
