import { beforeEach, describe, expect, test } from 'bun:test';
import { seedClFile } from '@server-test/countrylock-files';
import { settingsV1Json, settingsV2Json } from '@server-test/countrylock-settings';
import { brandIdOf, seedBrand } from '@server-test/item-fixtures';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import {
  CL_FILES_MAX,
  CL_NAME_MESSAGE,
  CL_SETTINGS_FOLDER_MESSAGE,
} from '@shared/countrylock-bundle';
import {
  clFileHistory,
  getClFile,
  getClRevision,
  listClFiles,
  removeClFile,
  revertClFile,
  saveClFile,
} from './files-service';
import { validateSaveClFile } from './validate';

let env: TestEnv;
const ACTOR = { email: 'admin@gmail.com' };
const OTHER = { email: 'lain@gmail.com' };

beforeEach(async () => {
  env = await createTestEnv();
  env.clock.set(Date.parse('2026-11-28T00:00:00.000Z'));
});

const save = async (input: Record<string, unknown>, actor = ACTOR) =>
  saveClFile(env, validateSaveClFile({ role: 'script', text: 'a', ...input }), actor);

type Failure = { code?: string; stale?: boolean; message: string };

async function errorOf(promise: Promise<unknown>): Promise<Failure> {
  return promise.then(
    () => {
      throw new Error('seharusnya gagal');
    },
    (error: Failure) => error,
  );
}

async function auditActions(): Promise<string[]> {
  const rows = await env.DB.prepare('SELECT action FROM audit_log ORDER BY id').all<{
    action: string;
  }>();
  return rows.results.map((row) => row.action);
}

async function fillLiveFiles(count: number): Promise<void> {
  const now = '2026-11-28T00:00:00.000Z';
  const rows = Array.from({ length: count }, (_, index) => ({
    id: `01ARZ3NDEKTSV4RRFFQ69G${String(index).padStart(4, '0')}`,
    path: `isi/${index}.rsc`,
  }));
  await env.DB.prepare(
    `INSERT INTO cl_files (id, path, path_key, role, kind, head_rev, removed_at, created_at, updated_at) VALUES ${rows
      .map(() => "(?, ?, ?, 'script', 'text', 1, '', ?, ?)")
      .join(', ')}`,
  )
    .bind(...rows.flatMap((row) => [row.id, row.path, row.path.toLowerCase(), now, now]))
    .run();
}

describe('batas jumlah berkas (CL_FILES_MAX) pada jalur simpan', () => {
  test('simpan berkas teks BARU saat draf penuh = VALIDATION; berkas yang dihapus tak dihitung', async () => {
    await fillLiveFiles(CL_FILES_MAX);
    const error = await errorOf(save({ path: 'baru.rsc' }));
    expect(error.code).toBe('VALIDATION');
    expect((await listClFiles(env)).some((file) => file.path === 'baru.rsc')).toBe(false);
  });
});

describe('saveClFile', () => {
  test('simpan pertama = revisi 1, simpan teks beda = revisi 2 dengan riwayat berurut', async () => {
    const first = await save({ path: 'mikrotik/AC.rsc', text: 'satu', message: 'awal' });
    expect(first.headRev).toBe(1);
    expect(first.text).toBe('satu');
    expect(first.kind).toBe('text');
    expect(first.removed).toBe(false);
    env.clock.set(Date.parse('2026-11-28T01:00:00.000Z'));
    const second = await save({
      path: 'mikrotik/AC.rsc',
      text: 'dua',
      baseSeq: 1,
      expectedUpdatedAt: first.updatedAt,
      message: 'ubah',
    });
    expect(second.headRev).toBe(2);
    expect(second.updatedAt).not.toBe(first.updatedAt);
    expect(second.updatedBy).toBe('admin@gmail.com');
    const history = await clFileHistory(env, { id: first.id });
    expect(history.map((row) => row.seq)).toEqual([2, 1]);
    expect(history.map((row) => row.message)).toEqual(['ubah', 'awal']);
    expect(history[0]?.sha256).not.toBe(history[1]?.sha256);
    expect(await auditActions()).toEqual(['countrylock.file_save', 'countrylock.file_save']);
  });

  test('teks sama dengan revisi terbaru = no-op (tanpa revisi baru dan tanpa audit)', async () => {
    const first = await save({ path: 's.rsc', text: 'sama' });
    const again = await save({
      path: 's.rsc',
      text: 'sama',
      baseSeq: 1,
      expectedUpdatedAt: first.updatedAt,
    });
    expect(again.headRev).toBe(1);
    expect(again.updatedAt).toBe(first.updatedAt);
    expect(await clFileHistory(env, { id: first.id })).toHaveLength(1);
    expect(await auditActions()).toEqual(['countrylock.file_save']);
  });

  test('dua save serentak dari baseSeq sama: tepat satu sukses, satu basi (bukan menimpa)', async () => {
    const first = await save({ path: 'r.rsc', text: 'awal' });
    const attempts = await Promise.allSettled([
      save({ path: 'r.rsc', text: 'admin A', baseSeq: 1 }, ACTOR),
      save({ path: 'r.rsc', text: 'admin B', baseSeq: 1 }, OTHER),
    ]);
    expect(attempts.filter((a) => a.status === 'fulfilled')).toHaveLength(1);
    const rejected = attempts.find((a) => a.status === 'rejected') as PromiseRejectedResult;
    expect(rejected.reason.code).toBe('CONFLICT');
    expect(rejected.reason.stale).toBe(true);
    const history = await clFileHistory(env, { id: first.id });
    expect(history.map((row) => row.seq)).toEqual([2, 1]);
    expect((await getClFile(env, { id: first.id })).headRev).toBe(2);
  });

  test('baseSeq atau expectedUpdatedAt basi ditolak, berkas yang ada wajib membawa baseSeq', async () => {
    const first = await save({ path: 'b.rsc', text: 'satu' });
    env.clock.set(Date.parse('2026-11-28T00:30:00.000Z')); // updatedAt berubah pada simpan kedua
    await save({ path: 'b.rsc', text: 'dua', baseSeq: 1 });
    const staleSeq = await errorOf(save({ path: 'b.rsc', text: 'tiga', baseSeq: 1 }));
    expect(staleSeq).toMatchObject({ code: 'CONFLICT', stale: true });
    const staleStamp = await errorOf(
      save({ path: 'b.rsc', text: 'tiga', baseSeq: 2, expectedUpdatedAt: first.updatedAt }),
    );
    expect(staleStamp).toMatchObject({ code: 'CONFLICT', stale: true });
    const noBase = await errorOf(save({ path: 'b.rsc', text: 'tiga' }));
    expect(noBase.code).toBe('CONFLICT');
    expect(await clFileHistory(env, { id: first.id })).toHaveLength(2);
  });

  test('path beda huruf besar/kecil dari berkas hidup = CONFLICT (A.rsc lalu a.rsc)', async () => {
    await save({ path: 'A.rsc' });
    const clash = await errorOf(save({ path: 'a.rsc', text: 'lain' }));
    expect(clash.code).toBe('CONFLICT');
    expect((await listClFiles(env)).map((row) => row.path)).toEqual(['A.rsc']);
  });

  test('pembuatan serentak path yang sama: satu sukses, satu CONFLICT', async () => {
    const attempts = await Promise.allSettled([
      save({ path: 'dup.rsc', text: 'A' }, ACTOR),
      save({ path: 'dup.rsc', text: 'B' }, OTHER),
    ]);
    expect(attempts.filter((a) => a.status === 'fulfilled')).toHaveLength(1);
    const rejected = attempts.find((a) => a.status === 'rejected') as PromiseRejectedResult;
    expect(rejected.reason.code).toBe('CONFLICT');
    expect(await listClFiles(env)).toHaveLength(1);
  });

  test('path jahat atau teks terlalu besar = VALIDATION', async () => {
    for (const path of ['/abs', 'a/../b', 'a\\b', 'a//b', 'a\u0000b', '']) {
      const error = await errorOf(save({ path }));
      expect(error.code, path).toBe('VALIDATION');
    }
    const huge = 'x'.repeat(200 * 1024 + 1);
    expect((await errorOf(save({ path: 'big.rsc', text: huge }))).code).toBe('VALIDATION');
    const wide = 'é'.repeat(100 * 1024 + 1); // 2 byte per karakter: melewati batas byte
    expect((await errorOf(save({ path: 'wide.rsc', text: wide }))).code).toBe('VALIDATION');
    const exact = 'x'.repeat(200 * 1024);
    expect((await save({ path: 'big.rsc', text: exact })).headRev).toBe(1);
  });

  test('settings.json: hanya role settings dan isinya harus sah', async () => {
    const broken = await errorOf(save({ path: 'settings.json', role: 'settings', text: '{rusak' }));
    expect(broken.code).toBe('VALIDATION');
    const wrongRole = await errorOf(save({ path: 'settings.json', role: 'script', text: '{}' }));
    expect(wrongRole.code).toBe('VALIDATION');
    const wrongPath = await errorOf(save({ path: 'lain.json', role: 'settings', text: '{}' }));
    expect(wrongPath.code).toBe('VALIDATION');
  });

  test('settings.json: profil Merk hidup diterima; Merk tak dikenal atau terhapus ditolak (VALIDATION di field text); skema 1 ditolak', async () => {
    await seedBrand(env, 'Mikrotik');
    await seedBrand(env, 'Ubiquiti');
    const ok = await save({
      path: 'settings.json',
      role: 'settings',
      text: settingsV2Json([{ brandId: brandIdOf('Mikrotik') }]),
    });
    expect(ok.headRev).toBe(1);

    const unknown = await errorOf(
      save({
        path: 'settings.json',
        role: 'settings',
        text: settingsV2Json([
          { brandId: brandIdOf('Mikrotik') },
          { brandId: 'tidak-ada', driver: 'ubiquiti' },
        ]),
        baseSeq: 1,
      }),
    );
    expect(unknown.code).toBe('VALIDATION');
    expect(unknown.message).toBe('Merk pada profil tidak ditemukan');

    await env.DB.prepare("UPDATE brands SET deleted_at = '2026-11-28T00:00:00.000Z' WHERE id = ?")
      .bind(brandIdOf('Ubiquiti'))
      .run();
    const deleted = await errorOf(
      save({
        path: 'settings.json',
        role: 'settings',
        text: settingsV2Json([{ brandId: brandIdOf('Ubiquiti'), driver: 'ubiquiti' }]),
        baseSeq: 1,
      }),
    );
    expect(deleted.code).toBe('VALIDATION');

    const legacy = await errorOf(
      save({ path: 'settings.json', role: 'settings', text: settingsV1Json(), baseSeq: 1 }),
    );
    expect(legacy.code).toBe('VALIDATION');
    expect((await getClFile(env, { id: ok.id })).headRev).toBe(1);
  });

  test('revert settings.json ke revisi yang profilnya menunjuk Merk yang kini terhapus ditolak', async () => {
    await seedBrand(env, 'Mikrotik');
    await seedBrand(env, 'Ubiquiti');
    const first = await save({
      path: 'settings.json',
      role: 'settings',
      text: settingsV2Json([{ brandId: brandIdOf('Ubiquiti'), driver: 'ubiquiti' }]),
    });
    await save({
      path: 'settings.json',
      role: 'settings',
      text: settingsV2Json([{ brandId: brandIdOf('Mikrotik') }]),
      baseSeq: 1,
    });
    await env.DB.prepare("UPDATE brands SET deleted_at = '2026-11-28T00:00:00.000Z' WHERE id = ?")
      .bind(brandIdOf('Ubiquiti'))
      .run();
    const error = await errorOf(revertClFile(env, { id: first.id, seq: 1, baseSeq: 2 }, ACTOR));
    expect(error.code).toBe('VALIDATION');
  });

  test('jalur bentrok berkas-lawan-folder ditolak, tak peka huruf besar/kecil; folder tetap menghalangi setelah isinya dihapus, berkas terhapus tidak', async () => {
    const file = await save({ path: 'os/boot.cfg' });
    for (const path of ['os', 'OS', 'os/boot.cfg/dalam.rsc', 'Os/BOOT.cfg/x']) {
      const error = await errorOf(save({ path }));
      expect(error.code).toBe('VALIDATION');
      expect(error.message).toBe('Jalur bentrok dengan berkas atau folder lain');
    }
    // Folder dan berkas yang tak bersinggungan (awalan teks sama saja, bukan folder) tetap boleh.
    expect((await save({ path: 'os2/boot.cfg' })).headRev).toBe(1);
    expect((await save({ path: 'os/lain.cfg' })).headRev).toBe(1);
    await removeClFile(env, { id: file.id }, ACTOR);
    await removeClFile(
      env,
      { id: (await listClFiles(env)).find((entry) => entry.path === 'os/lain.cfg')?.id ?? '' },
      ACTOR,
    );
    // Folder `os` tersimpan dan tidak hilang bersama isinya (spek 2026-12-04 §7.1).
    expect((await errorOf(save({ path: 'os' }))).code).toBe('VALIDATION');
    const solo = await save({ path: 'solo' });
    await removeClFile(env, { id: solo.id }, ACTOR);
    expect((await save({ path: 'solo/isi.cfg' })).headRev).toBe(1);
  });

  test('remove lalu simpan path sama membuat berkas baru (id beda), revisi lama tetap', async () => {
    const first = await save({ path: 'x.rsc', text: 'lama' });
    await removeClFile(env, { id: first.id }, ACTOR);
    expect(await listClFiles(env)).toEqual([]);
    env.clock.set(Date.parse('2026-11-28T02:00:00.000Z'));
    const fresh = await save({ path: 'x.rsc', text: 'baru' });
    expect(fresh.id).not.toBe(first.id);
    expect(fresh.headRev).toBe(1);
    expect(await clFileHistory(env, { id: first.id })).toHaveLength(1);
    expect((await getClFile(env, { id: first.id })).removed).toBe(true);
    // berkas terhapus tidak dapat dihapus atau dikembalikan lagi
    expect((await errorOf(removeClFile(env, { id: first.id }, ACTOR))).code).toBe('NOT_FOUND');
    expect(
      (await errorOf(revertClFile(env, { id: first.id, seq: 1, baseSeq: 1 }, ACTOR))).code,
    ).toBe('NOT_FOUND');
    expect(await auditActions()).toContain('countrylock.file_remove');
  });

  test('revert ke seq 1 membuat revisi baru ber-sha256 sama; riwayat tidak ditulis ulang', async () => {
    const first = await save({ path: 'v.rsc', text: 'satu' });
    await save({ path: 'v.rsc', text: 'dua', baseSeq: 1 });
    const reverted = await revertClFile(
      env,
      { id: first.id, seq: 1, baseSeq: 2, message: 'balik' },
      ACTOR,
    );
    expect(reverted.headRev).toBe(3);
    expect(reverted.text).toBe('satu');
    const history = await clFileHistory(env, { id: first.id });
    expect(history.map((row) => row.seq)).toEqual([3, 2, 1]);
    expect(history[0]?.sha256).toBe(history[2]?.sha256);
    expect(history[0]?.message).toBe('balik');
    expect((await getClRevision(env, { id: first.id, seq: '2' })).text).toBe('dua');
    // revert ke isi yang sama dengan terbaru = no-op
    const noop = await revertClFile(env, { id: first.id, seq: 3, baseSeq: 3 }, ACTOR);
    expect(noop.headRev).toBe(3);
    expect(await auditActions()).toContain('countrylock.file_revert');
    expect(
      (await errorOf(revertClFile(env, { id: first.id, seq: 99, baseSeq: 3 }, ACTOR))).code,
    ).toBe('NOT_FOUND');
  });

  test('revert dengan versi basi: baseSeq atau expectedUpdatedAt tak cocok = stale (412) dan tidak menulis', async () => {
    const first = await save({ path: 'basi.rsc', text: 'satu' });
    const second = await save({ path: 'basi.rsc', text: 'dua', baseSeq: 1 });
    env.clock.advance(1000);
    // Editor lain menyimpan revisi 3 sementara pemanggil masih melihat revisi 2.
    await save({ path: 'basi.rsc', text: 'tiga', baseSeq: 2 }, OTHER);
    const stale = await errorOf(revertClFile(env, { id: first.id, seq: 1, baseSeq: 2 }, ACTOR));
    expect(stale.stale).toBe(true);
    const staleStamp = await errorOf(
      revertClFile(
        env,
        { id: first.id, seq: 1, baseSeq: 3, expectedUpdatedAt: second.updatedAt },
        ACTOR,
      ),
    );
    expect(staleStamp.stale).toBe(true);
    expect((await clFileHistory(env, { id: first.id })).map((row) => row.seq)).toEqual([3, 2, 1]);
    const current = await getClFile(env, { id: first.id });
    const ok = await revertClFile(
      env,
      { id: first.id, seq: 1, baseSeq: 3, expectedUpdatedAt: current.updatedAt },
      ACTOR,
    );
    expect(ok.headRev).toBe(4);
  });

  test('getClRevision dan getClFile: tak ada = NOT_FOUND', async () => {
    const first = await save({ path: 'g.rsc', text: 'a' });
    expect((await getClRevision(env, { id: first.id, seq: '1' })).text).toBe('a');
    expect((await errorOf(getClRevision(env, { id: first.id, seq: '7' }))).code).toBe('NOT_FOUND');
    expect((await errorOf(getClFile(env, { id: 'tidak-ada' }))).code).toBe('NOT_FOUND');
  });

  test('daftar berkas hidup urut nama jalur dengan ukuran dan hash terbaru', async () => {
    await save({ path: 'b.rsc', text: 'bb' });
    await save({ path: 'a.rsc', text: 'a' });
    const list = await listClFiles(env);
    expect(list.map((row) => row.path)).toEqual(['a.rsc', 'b.rsc']);
    expect(list.map((row) => row.size)).toEqual([1, 2]);
    expect(list[0]?.sha256).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('aturan nama berkas baru (spek 2026-12-04 §5)', () => {
  test('berkas baru bernama "a b.rsc" ditolak VALIDATION pada field path', async () => {
    const failure = (await errorOf(save({ path: 'a b.rsc' }))) as Failure & {
      fields?: Record<string, string>;
    };
    expect(failure.code).toBe('VALIDATION');
    expect(failure.fields?.path).toBe(CL_NAME_MESSAGE);
    expect((await errorOf(save({ path: 'dir x/a.rsc' }))).code).toBe('VALIDATION');
    expect(await listClFiles(env)).toEqual([]);
  });

  test('berkas lama yang namanya melanggar masih bisa disimpan ulang isinya', async () => {
    const id = await seedClFile(env, { path: 'a b.rsc', role: 'script', text: 'lama' });
    const saved = await save({ path: 'a b.rsc', text: 'baru', baseSeq: 1 });
    expect(saved).toMatchObject({ id, headRev: 2, text: 'baru' });
  });
});

describe('berkas yang ditolak (spek 2026-12-04 §7.8)', () => {
  test('berkas teks BARU bernama gambar ditolak VALIDATION, di area mana pun', async () => {
    for (const [path, role] of [
      ['hotspot/logo.png', 'router'],
      ['foto.JPG', 'script'],
    ] as const) {
      const error = await errorOf(save({ path, role }));
      expect(error.code).toBe('VALIDATION');
      expect(error.message).toStartWith('Berkas ditolak: berkas gambar .');
    }
    expect(await listClFiles(env)).toEqual([]);
  });

  test('isi yang dikenali sebagai PDF ditolak, sebagai berkas baru maupun revisi baru', async () => {
    const fresh = await errorOf(save({ path: 'baru.cfg', text: '%PDF-1.7\n' }));
    expect(fresh.message).toBe('Berkas ditolak: isinya PDF');
    const first = await save({ path: 'a.rsc', text: 'satu' });
    const next = await errorOf(save({ path: 'a.rsc', text: '%PDF-1.7\n', baseSeq: 1 }));
    expect(next.code).toBe('VALIDATION');
    expect(await clFileHistory(env, { id: first.id })).toHaveLength(1);
    expect(await listClFiles(env)).toHaveLength(1);
  });

  test('berkas lama yang namanya terlarang tetap terbaca dan isinya tetap bisa diubah', async () => {
    const id = await seedClFile(env, { path: 'hotspot/logo.png', role: 'router', text: 'lama' });
    expect((await getClFile(env, { id })).text).toBe('lama');
    const saved = await save({
      path: 'hotspot/logo.png',
      role: 'router',
      text: 'baru',
      baseSeq: 1,
    });
    expect(saved).toMatchObject({ id, headRev: 2, text: 'baru' });
  });

  test('berkas baru di bawah jalur settings.json ditolak walau settings.json belum ada', async () => {
    const error = await errorOf(save({ path: 'Settings.json/x.cfg', role: 'router' }));
    expect(error.code).toBe('VALIDATION');
    expect(error.message).toBe(CL_SETTINGS_FOLDER_MESSAGE);
    expect(await listClFiles(env)).toEqual([]);
  });
});

describe('karakter tersembunyi (spek 2026-12-04 §7.10)', () => {
  const HIDDEN = ':put 1\n:put \u202E2';
  const MESSAGE = 'Baris 2 memuat karakter tersembunyi';

  test('skrip dan teks router yang memuatnya ditolak dengan nomor barisnya', async () => {
    for (const [path, role] of [
      ['a.rsc', 'script'],
      ['os/a.cfg', 'router'],
    ] as const) {
      expect(await errorOf(save({ path, role, text: HIDDEN }))).toMatchObject({
        code: 'VALIDATION',
        message: MESSAGE,
      });
    }
    await save({ path: 'b.rsc', text: 'bersih' });
    expect((await errorOf(save({ path: 'b.rsc', text: HIDDEN, baseSeq: 1 }))).message).toBe(
      MESSAGE,
    );
    // BOM di awal bukan karakter tersembunyi.
    expect((await save({ path: 'os/bom.cfg', role: 'router', text: '\uFEFFa' })).headRev).toBe(1);
  });

  test('revisi lama yang memuatnya tetap dapat dikembalikan', async () => {
    const id = await seedClFile(env, { path: 'lama.rsc', role: 'script', text: HIDDEN });
    await save({ path: 'lama.rsc', text: 'bersih', baseSeq: 1 });
    const reverted = await revertClFile(env, { id, seq: 1, baseSeq: 2 }, ACTOR);
    expect(reverted.text).toBe(HIDDEN);
  });
});

describe('BOM skrip Komputer dibuang di server (spek 2026-12-04 §7.10)', () => {
  const BOM = '\uFEFF';

  test('disimpan tanpa BOM; simpan ulang dengan BOM bukan revisi baru', async () => {
    const saved = await save({ path: 'a.rsc', text: `${BOM}:put 1` });
    expect(saved.text).toBe(':put 1');
    expect(saved.size).toBe(6);
    const again = await save({ path: 'a.rsc', text: `${BOM}:put 1`, baseSeq: 1 });
    expect(again.headRev).toBe(1);
    const next = await save({ path: 'a.rsc', text: `${BOM}:put 2`, baseSeq: 1 });
    expect(next).toMatchObject({ headRev: 2, text: ':put 2' });
  });

  test('"Kembalikan revisi" lama ber-BOM tidak mengembalikan BOM-nya', async () => {
    const id = await seedClFile(env, { path: 'lama.rsc', role: 'script', text: `${BOM}:put 1` });
    await save({ path: 'lama.rsc', text: ':put 2', baseSeq: 1 });
    const reverted = await revertClFile(env, { id, seq: 1, baseSeq: 2 }, ACTOR);
    expect(reverted).toMatchObject({ headRev: 3, text: ':put 1', size: 6 });
  });

  test('berkas teks Router jump mempertahankan BOM', async () => {
    const saved = await save({ path: 'a.cfg', role: 'router', text: `${BOM}x` });
    expect(saved.text).toBe(`${BOM}x`);
  });
});
