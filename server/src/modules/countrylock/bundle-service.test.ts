import { beforeEach, describe, expect, test } from 'bun:test';
import { newId } from '@server/core/id';
import { seedRole, seedUser } from '@server-test/access-fixtures';
import { seedClFile } from '@server-test/countrylock-files';
import {
  seedRawSettingsFile,
  settingsV1Json,
  settingsV2,
  settingsV2Json,
} from '@server-test/countrylock-settings';
import { brandIdOf, seedBrand } from '@server-test/item-fixtures';
import { restCall } from '@server-test/rest-call';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import {
  backfillBundleFileIds,
  clBundleDetail,
  clDraft,
  listClBundles,
  publishClBundle,
  reactivateClBundle,
  validateGetClBundle,
  validatePublishClBundle,
  validateReactivateClBundle,
} from './bundle-service';
import { listClFiles, removeClFile, saveClFile } from './files-service';
import { saveClFirmware, validateSaveClFirmware } from './firmware-service';
import { createClFolder, validateCreateClFolder } from './folders-service';
import { sha256Hex } from './hash';
import { insertBundleFilesStmt, insertBundleStmt } from './repo';
import { validateSaveClFile } from './validate';

let env: TestEnv;
const ACTOR = { email: 'admin@gmail.com' };

type Failure = { code?: string; message: string };

async function errorOf(promise: Promise<unknown>): Promise<Failure> {
  return promise.then(
    () => {
      throw new Error('seharusnya gagal');
    },
    (error: Failure) => error,
  );
}

function settingsJson(routerPassword = 'rahasia', routerIp = '10.0.0.1'): string {
  return settingsV2Json(
    [
      { brandId: brandIdOf('Mikrotik'), driver: 'mikrotik' },
      { brandId: brandIdOf('Ubiquiti'), driver: 'ubiquiti' },
    ],
    { routerPassword, routerIp },
  );
}

/** Menyimpan (atau memperbarui) berkas teks; berkas yang sudah ada diperbarui dari revisi terbarunya. */
async function putText(path: string, role: string, text: string): Promise<void> {
  const { listClFiles } = await import('./files-service');
  const existing = (await listClFiles(env)).find((file) => file.path === path);
  await saveClFile(
    env,
    validateSaveClFile({
      path,
      role,
      text,
      ...(existing === undefined ? {} : { baseSeq: existing.headRev }),
    }),
    ACTOR,
  );
}

async function putFirmware(extra: Record<string, unknown> = {}) {
  return saveClFirmware(
    env,
    validateSaveClFirmware({
      brandId: brandIdOf('Mikrotik'),
      code: 'AC',
      label: 'AC',
      scriptPath: 'mikrotik/AC.rsc',
      sort: 10,
      ...extra,
    }),
    ACTOR,
  );
}

/** Draf sah minimum: settings.json, satu skrip, satu berkas router yang dirujuk, satu firmware. */
async function validDraft(): Promise<void> {
  await putText('settings.json', 'settings', settingsJson());
  await putText('mikrotik/AC.rsc', 'script', ':put {ipTarget}\n/file print file=/temp/os/boot.cfg');
  await putText('os/boot.cfg', 'router', 'config');
  await putFirmware();
}

const publish = (note = '') => publishClBundle(env, validatePublishClBundle({ note }), ACTOR);
const reactivate = (number: number, note = '') =>
  reactivateClBundle(env, validateReactivateClBundle({ number: String(number), note }), ACTOR);

beforeEach(async () => {
  env = await createTestEnv();
  env.clock.set(Date.parse('2026-11-28T00:00:00.000Z'));
  await seedBrand(env, 'Mikrotik');
  await seedBrand(env, 'Ubiquiti');
});

describe('clDraft', () => {
  test('draf kosong: SETTINGS_MISSING, belum ada bundel = changed true, publish ditolak', async () => {
    const draft = await clDraft(env);
    expect(draft.issues.map((issue) => issue.code)).toContain('SETTINGS_MISSING');
    expect(draft.files).toEqual([]);
    expect(draft.changed).toBe(true);
    expect(draft.computerHash).toMatch(/^[0-9a-f]{64}$/);
    expect((await errorOf(publish())).code).toBe('CONFLICT');
  });

  test('draf sah tanpa error; teks revisi terbaru ikut divalidasi (rujukan /temp hilang = TEMP_REF_MISSING)', async () => {
    await validDraft();
    const ok = await clDraft(env);
    expect(ok.issues.filter((issue) => issue.severity === 'error')).toEqual([]);
    expect(ok.files.map((file) => file.path).sort()).toEqual([
      'mikrotik/AC.rsc',
      'os/boot.cfg',
      'settings.json',
    ]);
    await putText('mikrotik/AC.rsc', 'script', '/file print file=/temp/hilang.npk');
    const broken = await clDraft(env);
    expect(broken.issues.some((issue) => issue.code === 'TEMP_REF_MISSING')).toBe(true);
  });
});

describe('skrip yang tak dapat dikirim per baris (spek 2026-12-05 §5.6)', () => {
  test('draf memuat temuan dan cara inject tiap skrip; Terbitkan ditolak', async () => {
    await validDraft();
    expect((await clDraft(env)).scriptDrivers).toEqual({ 'mikrotik/ac.rsc': ['mikrotik'] });
    await putText('ubiquiti/XW.txt', 'script', 'echo 1\ncat <<EOF');
    await putFirmware({
      brandId: brandIdOf('Ubiquiti'),
      code: 'XW',
      label: 'XW',
      scriptPath: 'ubiquiti/XW.txt',
    });
    const draft = await clDraft(env);
    expect(draft.scriptDrivers).toEqual({
      'mikrotik/ac.rsc': ['mikrotik'],
      'ubiquiti/xw.txt': ['ubiquiti'],
    });
    expect(draft.issues.filter((issue) => issue.severity === 'error')).toEqual([
      {
        severity: 'error',
        code: 'SCRIPT_NOT_SENDABLE',
        path: 'ubiquiti/XW.txt',
        message: 'Baris 2: Heredoc (<<) tidak bisa dikirim per baris (cara inject Ubiquiti)',
      },
    ]);
    expect((await errorOf(publish())).code).toBe('CONFLICT');
    expect(await listClBundles(env)).toEqual([]);
  });
});

describe('publishClBundle', () => {
  test('nomor 1 lalu 2; ubah skrip: computerHash beda, routerHash sama; ubah sandi router: routerHash berubah', async () => {
    await validDraft();
    const first = await publish('awal');
    expect(first).toMatchObject({
      number: 1,
      note: 'awal',
      publishedBy: 'admin@gmail.com',
      sourceNumber: null,
      fileCount: 3,
      minApp: '0.0.0',
    });
    expect(first.computerHash).toMatch(/^[0-9a-f]{64}$/);
    expect((await clDraft(env)).changed).toBe(false);

    await putText(
      'mikrotik/AC.rsc',
      'script',
      ':put {ipTarget}\n/file print file=/temp/os/boot.cfg\n:put 2',
    );
    const changed = await clDraft(env);
    expect(changed.changed).toBe(true);
    const second = await publish();
    expect(second.number).toBe(2);
    expect(second.computerHash).not.toBe(first.computerHash);
    expect(second.routerHash).toBe(first.routerHash);

    await putText('settings.json', 'settings', settingsJson('sandi-baru'));
    const third = await publish();
    expect(third.number).toBe(3);
    expect(third.routerHash).not.toBe(second.routerHash);

    const audit = await env.DB.prepare('SELECT action FROM audit_log WHERE action = ?')
      .bind('countrylock.publish')
      .all();
    expect(audit.results).toHaveLength(3);
  });

  test('tanpa perubahan = CONFLICT; hanya firmware yang berubah juga dihitung perubahan', async () => {
    await validDraft();
    const first = await publish();
    expect((await errorOf(publish())).code).toBe('CONFLICT');
    env.clock.advance(1000);
    const before = await clDraft(env);
    await putFirmware({ id: before.firmwares[0]?.id, label: 'AC baru' });
    const after = await clDraft(env);
    expect(after.changed).toBe(true);
    // Spek 5.1: daftar firmware ikut computerHash; tanpa itu desktop tak mengunduh bundel baru.
    expect(after.computerHash).not.toBe(before.computerHash);
    const second = await publish();
    expect(second.number).toBe(2);
    expect(second.computerHash).not.toBe(first.computerHash);
  });

  test('firmware baru yang menaut skrip yang sama mengubah computerHash dan boleh diterbitkan', async () => {
    await validDraft();
    const first = await publish();
    await putFirmware({
      brandId: brandIdOf('Ubiquiti'),
      code: 'XC2',
      label: 'XC2',
      scriptPath: 'mikrotik/AC.rsc',
    });
    const draft = await clDraft(env);
    expect(draft.computerHash).not.toBe(first.computerHash);
    expect(draft.changed).toBe(true);
    expect((await publish()).number).toBe(2);
  });

  test('publish saat ada error draf (TEMP_REF_MISSING) = CONFLICT dan tak ada bundel', async () => {
    await validDraft();
    await putText('mikrotik/AC.rsc', 'script', '/file print file=/temp/hilang.npk');
    expect((await errorOf(publish())).code).toBe('CONFLICT');
    expect(await listClBundles(env)).toEqual([]);
  });

  test('dua publish serentak dari draf yang berubah: nomor unik, tak pernah ganda', async () => {
    await validDraft();
    await publish();
    await putText(
      'mikrotik/AC.rsc',
      'script',
      ':put {ipTarget}\n/file print file=/temp/os/boot.cfg\n:put 99',
    );
    const attempts = await Promise.allSettled([publish('A'), publish('B')]);
    const fulfilled = attempts.filter((a) => a.status === 'fulfilled');
    expect(fulfilled).toHaveLength(1);
    const rejected = attempts.find((a) => a.status === 'rejected') as PromiseRejectedResult;
    expect(rejected.reason.code).toBe('CONFLICT');
    const numbers = (await listClBundles(env)).map((bundle) => bundle.number);
    expect(numbers).toEqual([2, 1]);
  });
});

// computerHash TIDAK diperiksa di describe ini: settings.json sendiri adalah berkas area "komputer" (role
// 'settings', `areaOfRole`), jadi sha256-nya ikut computerHash setiap kali ISI APA PUN di dalamnya berubah --
// termasuk routerDesired/nat, bukan hanya field yang benar-benar dipakai komputer. Ini perilaku lama (sejak
// commit 032002eb, jauh sebelum langkah 1 ini), bukan sesuatu yang dites di sini.
describe('routerHash ikut routerDesired dan nat (spek 2026-12-10 langkah 1)', () => {
  const PROFILES = [
    { brandId: brandIdOf('Mikrotik'), driver: 'mikrotik' as const },
    { brandId: brandIdOf('Ubiquiti'), driver: 'ubiquiti' as const },
  ];

  async function setupFiles(settings: unknown): Promise<void> {
    await putText('settings.json', 'settings', JSON.stringify(settings));
    await putText(
      'mikrotik/AC.rsc',
      'script',
      ':put {ipTarget}\n/file print file=/temp/os/boot.cfg',
    );
    await putText('os/boot.cfg', 'router', 'config');
    await putFirmware();
  }

  test('ubah routerDesired.bridges saja (field lain tetap): routerHash berubah', async () => {
    const base = settingsV2(PROFILES);
    await setupFiles(base);
    const before = await clDraft(env);

    const changed = {
      ...base,
      routerDesired: {
        ...base.routerDesired,
        bridges: [...base.routerDesired.bridges, { name: 'bridge2' }],
      },
    };
    await putText('settings.json', 'settings', JSON.stringify(changed));
    const after = await clDraft(env);

    expect(after.routerHash).not.toBe(before.routerHash);
  });

  test('ubah nat salah satu profil saja: routerHash berubah', async () => {
    const base = settingsV2(PROFILES);
    await setupFiles(base);
    const before = await clDraft(env);

    const changed = {
      ...base,
      profiles: base.profiles.map((profile, index) =>
        index === 0
          ? {
              ...profile,
              nat: {
                srcNat: {
                  dstAddress: '192.168.88.1',
                  outInterface: 'bridge1',
                  toAddresses: '10.0.0.5',
                },
                dstNat: null,
              },
            }
          : profile,
      ),
    };
    await putText('settings.json', 'settings', JSON.stringify(changed));
    const after = await clDraft(env);

    expect(after.routerHash).not.toBe(before.routerHash);
  });

  test('urutan profil dibalik tanpa mengubah isinya: routerHash tetap sama (pengurutan brandId)', async () => {
    const withDistinctNat = settingsV2(PROFILES).profiles.map((profile, index) => ({
      ...profile,
      nat:
        index === 0
          ? {
              srcNat: {
                dstAddress: '192.168.88.1',
                outInterface: 'bridge1',
                toAddresses: '10.0.0.5',
              },
              dstNat: null,
            }
          : { srcNat: null, dstNat: { dstAddress: '192.168.88.50', toAddresses: '10.0.0.6' } },
    }));
    const base = { ...settingsV2(PROFILES), profiles: withDistinctNat };
    await setupFiles(base);
    const before = await clDraft(env);

    const reversed = { ...base, profiles: [...base.profiles].reverse() };
    await putText('settings.json', 'settings', JSON.stringify(reversed));
    const after = await clDraft(env);

    expect(after.routerHash).toBe(before.routerHash);
  });

  // Spek induk §5.6 baris 83: "mengganti IP komputer mengubah hash" -- `network.computerIp` memengaruhi rentang
  // pool `poolLabel: 'all'` lewat pengecualian di `dhcpServerPoolRanges` tanpa pernah muncul di `routerDesired`
  // mentah itu sendiri, jadi routerHash wajib mencakup rentang pool TERSELESAIKAN, bukan cuma routerDesired mentah.
  test('ubah HANYA network.computerIp (routerDesired mentah tetap): routerHash berubah lewat rentang pool terselesaikan', async () => {
    const base = {
      ...settingsV2(PROFILES),
      routerDesired: {
        ...settingsV2(PROFILES).routerDesired,
        dhcpServers: [
          { name: 'dhcp1', bridge: 'bridge1', poolLabel: 'all' as const, leaseTime: '1m' },
        ],
        dhcpNetworks: [{ network: '10.0.0.0/24', gateway: '10.0.0.1' }],
      },
    };
    await setupFiles(base);
    const before = await clDraft(env);

    const changed = { ...base, network: { ...base.network, computerIp: '10.0.0.9' } };
    await putText('settings.json', 'settings', JSON.stringify(changed));
    const after = await clDraft(env);

    expect(after.routerHash).not.toBe(before.routerHash);
  });
});

describe('perbaikan review: peringatan dan validasi draf', () => {
  test('ADDRESS_CHANGED hanya peringatan: muncul bila IP router berbeda dari bundel terbit terakhir, publish tetap boleh', async () => {
    await validDraft();
    expect((await clDraft(env)).issues.some((i) => i.code === 'ADDRESS_CHANGED')).toBe(false);
    await publish();
    expect((await clDraft(env)).issues.some((i) => i.code === 'ADDRESS_CHANGED')).toBe(false);
    await putText('settings.json', 'settings', settingsJson('rahasia', '10.9.9.1'));
    const draft = await clDraft(env);
    const address = draft.issues.filter((i) => i.code === 'ADDRESS_CHANGED');
    expect(address).toHaveLength(1);
    expect(address[0]?.severity).toBe('warning');
    expect(address[0]?.message).toContain('10.0.0.1');
    expect(address[0]?.message).toContain('10.9.9.1');
    expect((await publish()).number).toBe(2);
    // Setelah terbit, bundel terbaru menjadi pembanding: peringatan hilang.
    expect((await clDraft(env)).issues.some((i) => i.code === 'ADDRESS_CHANGED')).toBe(false);
  });

  test('dua berkas router bernama sama di folder berbeda sah dan dapat diterbitkan', async () => {
    await validDraft();
    await putText('lain/boot.cfg', 'router', 'config lain');
    const draft = await clDraft(env);
    expect(draft.issues.filter((i) => i.severity === 'error')).toEqual([]);
    expect((await publish()).number).toBe(1);
  });

  test('usedBy: berkas router membawa Merk dan kode firmware yang skripnya merujuk /temp/<jalur> (draf dan daftar berkas)', async () => {
    await validDraft();
    await putText('os/yatim.npk', 'router', 'x');
    const draft = await clDraft(env);
    const byPath = new Map(draft.files.map((file) => [file.path, file]));
    expect(byPath.get('os/boot.cfg')?.usedBy).toEqual(['Mikrotik / AC']);
    expect(byPath.get('os/yatim.npk')?.usedBy).toEqual([]);
    expect(byPath.get('mikrotik/AC.rsc')?.usedBy).toBeUndefined();
    const { listClFiles, getClFile } = await import('./files-service');
    const list = await listClFiles(env);
    const boot = list.find((file) => file.path === 'os/boot.cfg');
    expect(boot?.usedBy).toEqual(['Mikrotik / AC']);
    expect((await getClFile(env, { id: boot?.id ?? '' })).usedBy).toEqual(['Mikrotik / AC']);
  });

  test('sidik jari draf berbeda untuk hapus-berkas-B + buat-berkas-C (kasus yang lolos pada COUNT+SUM)', async () => {
    const { draftFingerprint } = await import('./repo');
    const { removeClFile, listClFiles } = await import('./files-service');
    await putText('a.rsc', 'script', 'a');
    await putText('b.rsc', 'script', 'b');
    const before = await draftFingerprint(env.DB);
    const b = (await listClFiles(env)).find((file) => file.path === 'b.rsc');
    await removeClFile(env, { id: b?.id ?? '' }, ACTOR);
    await putText('c.rsc', 'script', 'c');
    const after = await draftFingerprint(env.DB);
    expect(after.files).not.toBe(before.files);
    expect(after.firmwares).toBe(before.firmwares);
  });
});

describe('sidik jari firmware tak terpotong dan peka terhadap A->B->A (m2)', () => {
  test('ribuan firmware (> 1 MB teks baris): mengubah baris terakhir mengubah sidik jari; A->B->A beda updated_at tetap terdeteksi', async () => {
    const { draftFingerprint } = await import('./repo');
    const count = 6000;
    const now = '2026-11-28T00:00:00.000Z';
    const label = 'L'.repeat(120);
    const rows = Array.from({ length: count }, (_, index) => ({
      id: `fw${String(index).padStart(5, '0')}`,
      code: `K${index}`,
    }));
    await env.DB.prepare(
      `INSERT INTO cl_firmwares (id, brand, code, label, script_path, parallel, sort, removed_at, created_at, updated_at) VALUES ${rows
        .map(() => "(?, 'mikrotik', ?, ?, NULL, 0, 1, '', ?, ?)")
        .join(', ')}`,
    )
      .bind(...rows.flatMap((row) => [row.id, row.code, label, now, now]))
      .run();
    const original = await draftFingerprint(env.DB);
    expect(await draftFingerprint(env.DB)).toEqual(original);
    const last = rows[count - 1]?.id ?? '';
    await env.DB.prepare(
      "UPDATE cl_firmwares SET label = 'B', updated_at = '2026-11-28T00:00:01.000Z' WHERE id = ?",
    )
      .bind(last)
      .run();
    const changed = await draftFingerprint(env.DB);
    expect(changed.firmwares).not.toBe(original.firmwares);
    await env.DB.prepare('UPDATE cl_firmwares SET label = ?, updated_at = ? WHERE id = ?')
      .bind(label, '2026-11-28T00:00:02.000Z', last)
      .run();
    const back = await draftFingerprint(env.DB);
    expect(back.firmwares).not.toBe(original.firmwares);
    expect(back.firmwares).not.toBe(changed.firmwares);
  });
});

describe('reactivateClBundle', () => {
  test('bundel baru dengan sourceNumber dan hash persis bundel lama', async () => {
    await validDraft();
    const first = await publish();
    await putText(
      'mikrotik/AC.rsc',
      'script',
      ':put {ipTarget}\n/file print file=/temp/os/boot.cfg\n:put 2',
    );
    const second = await publish();
    const third = await reactivate(1, 'kembali');
    expect(third).toMatchObject({
      number: 3,
      sourceNumber: 1,
      note: 'kembali',
      computerHash: first.computerHash,
      routerHash: first.routerHash,
    });
    expect(third.computerHash).not.toBe(second.computerHash);
    const detail = await clBundleDetail(env, validateGetClBundle({ number: '3' }));
    const original = await clBundleDetail(env, validateGetClBundle({ number: '1' }));
    expect(detail.files).toEqual(original.files);
    expect(detail.firmwares).toEqual(original.firmwares);
    // aktifkan ulang bundel yang isinya sudah yang terbaru = CONFLICT; nomor tak ada = NOT_FOUND
    expect((await errorOf(reactivate(3))).code).toBe('CONFLICT');
    expect((await errorOf(reactivate(1))).code).toBe('CONFLICT');
    expect((await errorOf(reactivate(99))).code).toBe('NOT_FOUND');
    const audit = await env.DB.prepare('SELECT action FROM audit_log WHERE action = ?')
      .bind('countrylock.reactivate')
      .all();
    expect(audit.results).toHaveLength(1);
  });

  test('draf berubah sejak aktivasi ulang: draf dihitung terhadap bundel terbaru (hasil aktivasi)', async () => {
    await validDraft();
    await publish();
    await putText(
      'mikrotik/AC.rsc',
      'script',
      ':put {ipTarget}\n/file print file=/temp/os/boot.cfg\n:put 2',
    );
    await publish();
    await reactivate(1);
    // draf masih berisi skrip versi 2, berbeda dari bundel terbaru (isi versi 1)
    expect((await clDraft(env)).changed).toBe(true);
  });
});

// Urutan sela yang pada `Promise.all` hanya kadang terjadi, dibuat pasti: penerbit "kalah" sudah membandingkan dengan
// bundel terakhir, penulisannya belum dimulai, lalu penerbit pesaing selesai lebih dulu.
describe('balapan: bundel lain terbit tepat setelah bundel terakhir diperiksa', () => {
  const ORIGINAL_SCRIPT = ':put {ipTarget}\n/file print file=/temp/os/boot.cfg';

  /** Env yang menjalankan `rival` satu kali, TEPAT setelah pembacaan "bundel terakhir" pertama miliknya selesai. */
  function rivalAfterLatestRead(rival: () => Promise<unknown>) {
    const state = { fired: false };
    const prepare = env.DB.prepare.bind(env.DB);
    const interposed: TestEnv = {
      ...env,
      DB: {
        ...env.DB,
        prepare: (sql: string) => {
          const statement = prepare(sql);
          if (!sql.includes('FROM cl_bundles ORDER BY number DESC LIMIT 1')) return statement;
          const first = statement.first.bind(statement);
          statement.first = async <T>() => {
            const row = await first<T>();
            if (!state.fired) {
              state.fired = true;
              await rival();
            }
            return row;
          };
          return statement;
        },
      },
    };
    return { interposed, state };
  }

  const publishOn = (target: TestEnv) =>
    publishClBundle(target, validatePublishClBundle({ note: 'kalah' }), ACTOR);
  const reactivateOn = (target: TestEnv, number: number) =>
    reactivateClBundle(
      target,
      validateReactivateClBundle({ number: String(number), note: 'kalah' }),
      ACTOR,
    );
  const numbers = async () => (await listClBundles(env)).map((bundle) => bundle.number);
  const putScript = (suffix: string) =>
    putText('mikrotik/AC.rsc', 'script', `${ORIGINAL_SCRIPT}${suffix}`);

  /** Bundel 1 (skrip asli) lalu bundel 2 (skrip diubah). */
  async function twoBundles(): Promise<void> {
    await validDraft();
    await publish();
    await putScript('\n:put 2');
    await publish();
  }

  test('publish vs publish: yang kalah ditolak CONFLICT, isi tak pernah terbit dua kali', async () => {
    await validDraft();
    await publish();
    await putScript('\n:put 2');
    const { interposed, state } = rivalAfterLatestRead(() => publish('pesaing'));
    const error = await errorOf(publishOn(interposed));
    expect(state.fired).toBe(true);
    expect(error.code).toBe('CONFLICT');
    expect(error.message).toBe('Tidak ada perubahan sejak bundel terakhir diterbitkan');
    expect(await numbers()).toEqual([2, 1]);
  });

  test('terbitan pertama (baris penghitung belum ada): hanya satu bundel yang lahir', async () => {
    await validDraft();
    const { interposed, state } = rivalAfterLatestRead(() => publish('pesaing'));
    const error = await errorOf(publishOn(interposed));
    expect(state.fired).toBe(true);
    expect(error.code).toBe('CONFLICT');
    expect(await numbers()).toEqual([1]);
  });

  test('aktifkan ulang vs aktifkan ulang: yang kalah ditolak CONFLICT', async () => {
    await twoBundles();
    const { interposed, state } = rivalAfterLatestRead(() => reactivate(1));
    const error = await errorOf(reactivateOn(interposed, 1));
    expect(state.fired).toBe(true);
    expect(error.code).toBe('CONFLICT');
    expect(error.message).toBe('Bundel terbit terakhir sudah berisi sama dengan bundel ini');
    expect(await numbers()).toEqual([3, 2, 1]);
  });

  test('aktifkan ulang vs publish berisi sama: yang kalah ditolak CONFLICT', async () => {
    await twoBundles();
    await putScript('');
    const { interposed, state } = rivalAfterLatestRead(() => publish('pesaing'));
    const error = await errorOf(reactivateOn(interposed, 1));
    expect(state.fired).toBe(true);
    expect(error.code).toBe('CONFLICT');
    expect(await numbers()).toEqual([3, 2, 1]);
  });

  test('aktifkan ulang vs publish berisi beda: dicoba ulang dan tetap berhasil', async () => {
    await twoBundles();
    await putScript('\n:put 3');
    const { interposed, state } = rivalAfterLatestRead(() => publish('pesaing'));
    const result = await reactivateOn(interposed, 1);
    expect(state.fired).toBe(true);
    expect(result).toMatchObject({ number: 4, sourceNumber: 1 });
    expect(await numbers()).toEqual([4, 3, 2, 1]);
  });
});

describe('daftar dan rincian', () => {
  test('list urut nomor menurun; get memuat berkas dan firmware', async () => {
    await validDraft();
    await publish();
    const list = await listClBundles(env);
    expect(list).toHaveLength(1);
    const detail = await clBundleDetail(env, validateGetClBundle({ number: '1' }));
    expect(detail.files.map((file) => file.path)).toEqual([
      'mikrotik/AC.rsc',
      'os/boot.cfg',
      'settings.json',
    ]);
    expect(detail.firmwares).toEqual([
      {
        brandId: brandIdOf('Mikrotik'),
        brandName: 'Mikrotik',
        code: 'AC',
        label: 'AC',
        scriptPath: 'mikrotik/AC.rsc',
      },
    ]);
    expect((await errorOf(clBundleDetail(env, validateGetClBundle({ number: '5' })))).code).toBe(
      'NOT_FOUND',
    );
    expect(() => validateGetClBundle({ number: '0' })).toThrow();
    expect(() => validatePublishClBundle({ note: 'x'.repeat(201) })).toThrow();
  });
});

describe('skema 2: manifest, profil Merk, dan bundel lama', () => {
  async function manifestOf(number: number) {
    const row = await env.DB.prepare('SELECT manifest_json FROM cl_bundles WHERE number = ?')
      .bind(number)
      .first<{ manifest_json: string }>();
    return JSON.parse(row?.manifest_json ?? 'null') as Record<string, unknown>;
  }

  test('terbit menulis manifest skema 2: firmware {brandId, code, label, scriptPath} urut brandId lalu kode', async () => {
    await validDraft();
    await putFirmware({ brandId: brandIdOf('Ubiquiti'), code: 'AA', label: 'Uba' });
    await putFirmware({ code: 'AB', label: 'Mikrotik AB' });
    await publish();
    const manifest = await manifestOf(1);
    expect(manifest.schema).toBe(2);
    expect(manifest.number).toBe(1);
    expect(Object.keys((manifest.firmwares as object[])[0] ?? {}).sort()).toEqual([
      'brandId',
      'code',
      'label',
      'scriptPath',
    ]);
    const entries = (manifest.firmwares as { brandId: string; code: string }[]).map(
      (entry) => `${entry.brandId}:${entry.code}`,
    );
    expect(entries).toEqual([...entries].sort());
    expect(entries).toHaveLength(3);
  });

  test('firmware tanpa profil Merk di settings.json = FIRMWARE_PROFILE_MISSING dan terbit ditolak', async () => {
    await validDraft();
    await putText(
      'settings.json',
      'settings',
      settingsV2Json([{ brandId: brandIdOf('Ubiquiti'), driver: 'ubiquiti' }]),
    );
    const draft = await clDraft(env);
    const missing = draft.issues.filter((issue) => issue.code === 'FIRMWARE_PROFILE_MISSING');
    expect(missing).toHaveLength(1);
    expect(missing[0]?.severity).toBe('error');
    expect(missing[0]?.message).toContain('Mikrotik');
    expect((await errorOf(publish())).code).toBe('CONFLICT');
    expect(await listClBundles(env)).toEqual([]);
  });

  test('mengganti nama Merk tidak mengubah computerHash maupun status changed', async () => {
    await validDraft();
    const first = await publish();
    await env.DB.prepare("UPDATE brands SET name = 'Mikrotik Baru' WHERE id = ?")
      .bind(brandIdOf('Mikrotik'))
      .run();
    const draft = await clDraft(env);
    expect(draft.computerHash).toBe(first.computerHash);
    expect(draft.changed).toBe(false);
  });

  test('nama Merk pada rincian bundel diselesaikan saat dibaca; Merk terhapus = nama kosong', async () => {
    await validDraft();
    await publish();
    await env.DB.prepare("UPDATE brands SET name = 'Mikrotik Baru' WHERE id = ?")
      .bind(brandIdOf('Mikrotik'))
      .run();
    expect(
      (await clBundleDetail(env, validateGetClBundle({ number: '1' }))).firmwares[0]?.brandName,
    ).toBe('Mikrotik Baru');
    await env.DB.prepare("UPDATE brands SET deleted_at = '2026-11-28T00:00:00.000Z' WHERE id = ?")
      .bind(brandIdOf('Mikrotik'))
      .run();
    expect(
      (await clBundleDetail(env, validateGetClBundle({ number: '1' }))).firmwares[0]?.brandName,
    ).toBe('');
  });

  test('aktifkan ulang bundel berskema lama ditolak (CONFLICT) dan tak membuat bundel baru', async () => {
    await validDraft();
    await publish();
    await putText(
      'mikrotik/AC.rsc',
      'script',
      ':put {ipTarget}\n/file print file=/temp/os/boot.cfg\n:put 2',
    );
    await publish();
    await env.DB.prepare(
      "UPDATE cl_bundles SET manifest_json = JSON_SET(manifest_json, '$.schema', 1) WHERE number = 1",
    ).run();
    const error = await errorOf(reactivate(1));
    expect(error.code).toBe('CONFLICT');
    expect(error.message).toBe('Bundel ini memakai skema lama; salin isinya ke draf');
    expect((await listClBundles(env)).map((bundle) => bundle.number)).toEqual([2, 1]);
  });

  test('ADDRESS_CHANGED tetap muncul terhadap bundel terbit berskema 1', async () => {
    const v1 = settingsV1Json({ routerIp: '10.0.0.1' });
    await seedRawSettingsFile(env, v1);
    const bundleId = newId();
    const manifest = {
      schema: 1,
      minApp: '0.0.0',
      number: 1,
      computerHash: 'a'.repeat(64),
      routerHash: 'b'.repeat(64),
      files: [],
      firmwares: [],
    };
    await env.DB.batch([
      insertBundleStmt(env.DB, {
        id: bundleId,
        number: 1,
        computerHash: manifest.computerHash,
        routerHash: manifest.routerHash,
        minApp: '0.0.0',
        manifestJson: JSON.stringify(manifest),
        note: '',
        publishedBy: 'admin@gmail.com',
        sourceNumber: null,
        createdAt: '2026-11-27T00:00:00.000Z',
      }),
      insertBundleFilesStmt(env.DB, bundleId, [
        {
          path: 'settings.json',
          role: 'settings',
          sha256: await sha256Hex(v1),
          size: new TextEncoder().encode(v1).length,
        },
      ]),
    ]);
    await putText('settings.json', 'settings', settingsJson('rahasia', '10.9.9.1'));
    const address = (await clDraft(env)).issues.filter((i) => i.code === 'ADDRESS_CHANGED');
    expect(address).toHaveLength(1);
    expect(address[0]?.message).toContain('10.0.0.1');
    expect(address[0]?.message).toContain('10.9.9.1');
  });
});

describe('rute REST clBundles', () => {
  const call = async (email: string, id: string, input: unknown) =>
    (await restCall(env, email, id, input)) as {
      ok: boolean;
      data?: unknown;
      error?: { code: string };
    };

  test('edit boleh draft/list/get tetapi tidak publish/reactivate (FORBIDDEN); manage boleh', async () => {
    await seedRole(env, { id: 'r-e', name: 'CL edit', permissions: { countrylock: 'edit' } });
    await seedRole(env, { id: 'r-m', name: 'CL manage', permissions: { countrylock: 'manage' } });
    await seedUser(env, { id: 'u-e', email: 'cl-edit@gmail.com', roleIds: ['r-e'] });
    await seedUser(env, { id: 'u-m', email: 'cl-manage@gmail.com', roleIds: ['r-m'] });
    await validDraft();
    expect((await call('cl-edit@gmail.com', 'clBundles.draft', null)).ok).toBe(true);
    expect((await call('cl-edit@gmail.com', 'clBundles.list', null)).ok).toBe(true);
    expect((await call('cl-edit@gmail.com', 'clBundles.publish', { note: '' })).error?.code).toBe(
      'FORBIDDEN',
    );
    expect(
      (await call('cl-edit@gmail.com', 'clBundles.reactivate', { number: '1', note: '' })).error
        ?.code,
    ).toBe('FORBIDDEN');
    const published = await call('cl-manage@gmail.com', 'clBundles.publish', { note: 'rest' });
    expect(published.ok).toBe(true);
    expect((await call('cl-edit@gmail.com', 'clBundles.get', { number: '1' })).ok).toBe(true);
    expect(
      (await call('cl-manage@gmail.com', 'clBundles.reactivate', { number: '1', note: '' })).error
        ?.code,
    ).toBe('CONFLICT');
  });
});

describe('file_id berkas bundel', () => {
  const idRows = async (number: number) =>
    (
      await env.DB.prepare(
        'SELECT b.path, b.file_id FROM cl_bundle_files b JOIN cl_bundles x ON x.id = b.bundle_id WHERE x.number = ? ORDER BY b.path',
      )
        .bind(number)
        .all<{ path: string; file_id: string }>()
    ).results;
  const liveIds = async () =>
    new Map(
      (await listClFiles(env)).filter((file) => !file.removed).map((file) => [file.path, file.id]),
    );
  const clearIds = () => env.DB.prepare("UPDATE cl_bundle_files SET file_id = ''").run();
  const detailIds = async (number: number) =>
    new Map(
      (await clBundleDetail(env, validateGetClBundle({ number: String(number) }))).files.map(
        (file) => [file.path, file.fileId],
      ),
    );

  test('bundel terbit dan aktif ulang menyimpan file_id', async () => {
    await validDraft();
    await publish();
    const ids = await liveIds();
    const first = await idRows(1);
    expect(first).toHaveLength(3);
    for (const row of first) expect(row.file_id).toBe(ids.get(row.path) ?? 'tak ada');
    expect((await detailIds(1)).get('os/boot.cfg')).toBe(ids.get('os/boot.cfg'));
    // Manifest (kontrak unduhan desktop dan dasar hash) tidak berubah.
    const stored = await env.DB.prepare(
      'SELECT manifest_json AS body FROM cl_bundles WHERE number = 1',
    ).first<{ body: string }>();
    expect(stored?.body).not.toContain('fileId');

    await putText('os/boot.cfg', 'router', 'config baru');
    await publish();
    await reactivate(1);
    expect(await idRows(3)).toEqual(first);
    expect((await detailIds(3)).get('os/boot.cfg')).toBe(ids.get('os/boot.cfg'));
  });

  test('backfill mengisi file_id bundel lama dan idempoten', async () => {
    await validDraft();
    await publish();
    const filled = await idRows(1);
    await clearIds();
    expect((await detailIds(1)).get('os/boot.cfg')).toBeUndefined();

    expect(await backfillBundleFileIds(env)).toEqual({ updated: 3 });
    expect(await idRows(1)).toEqual(filled);
    expect(await backfillBundleFileIds(env)).toEqual({ updated: 0 });
  });

  const bootRow = async () => (await idRows(1)).find((row) => row.path === 'os/boot.cfg')?.file_id;
  const replaceBoot = async () => {
    const old = (await liveIds()).get('os/boot.cfg') as string;
    await removeClFile(env, { id: old }, ACTOR);
    env.clock.advance(1000);
    await putText('os/boot.cfg', 'router', 'config');
    return old;
  };

  test('backfill membiarkan kosong baris dengan dua calon yang sama-sama tidak lebih baru dari bundel', async () => {
    await validDraft();
    await replaceBoot();
    await publish();
    await clearIds();

    expect(await backfillBundleFileIds(env)).toEqual({ updated: 2 });
    expect(await bootRow()).toBe('');
  });

  test('backfill memakai berkas lama bila penggantinya dibuat sesudah bundel', async () => {
    await validDraft();
    await publish();
    env.clock.advance(1000);
    const old = await replaceBoot();
    await clearIds();

    expect(await backfillBundleFileIds(env)).toEqual({ updated: 3 });
    expect(await bootRow()).toBe(old);
  });

  test('backfill tidak mengisi id berkas yang dibuat sesudah bundel', async () => {
    await validDraft();
    await publish();
    const old = (await liveIds()).get('os/boot.cfg') as string;
    // Seperti ganti nama: berkas asli pindah jalur, lalu berkas baru berisi sama menempati jalur lamanya.
    await env.DB.prepare(
      "UPDATE cl_files SET path = 'os/lama.cfg', path_key = 'os/lama.cfg' WHERE id = ?",
    )
      .bind(old)
      .run();
    env.clock.advance(1000);
    await putText('os/boot.cfg', 'router', 'config');
    await clearIds();

    expect(await backfillBundleFileIds(env)).toEqual({ updated: 2 });
    expect(await bootRow()).toBe('');
  });
});

describe('folder kosong dan bundel (spek 2026-12-04 §7.1)', () => {
  test('folder kosong tidak dianggap perubahan dan tidak ikut bundel', async () => {
    await validDraft();
    await publish();
    await createClFolder(env, validateCreateClFolder({ area: 'router', path: 'kosong' }), ACTOR);
    expect((await clDraft(env)).changed).toBe(false);
    await putText('os/lain.cfg', 'router', 'x');
    await putText(
      'mikrotik/AC.rsc',
      'script',
      ':put {ipTarget}\n/file print file=/temp/os/boot.cfg\n/file print file=/temp/os/lain.cfg',
    );
    await publish();
    const stored = await env.DB.prepare(
      'SELECT manifest_json AS body FROM cl_bundles WHERE number = 2',
    ).first<{ body: string }>();
    expect(stored?.body).not.toContain('kosong');
    const detail = await clBundleDetail(env, validateGetClBundle({ number: '2' }));
    expect(detail.files.map((file) => file.path).sort()).toEqual([
      'mikrotik/AC.rsc',
      'os/boot.cfg',
      'os/lain.cfg',
      'settings.json',
    ]);
  });
});

describe('terbit dengan skrip berkarakter tersembunyi (spek 2026-12-04 §7.10)', () => {
  test('ditolak dengan menyebut berkas dan baris', async () => {
    await validDraft();
    await seedClFile(env, { path: 'mikrotik/lama.rsc', role: 'script', text: ':put 1\n\u007F' });
    // Hanya skrip yang dipasang ke firmware yang menahan Terbitkan (spek 2026-12-05 §5.8).
    await putFirmware({
      brandId: brandIdOf('Ubiquiti'),
      code: 'XW',
      label: 'XW',
      scriptPath: 'mikrotik/lama.rsc',
    });
    expect((await clDraft(env)).issues).toContainEqual({
      severity: 'error',
      code: 'SCRIPT_HIDDEN_CHAR',
      path: 'mikrotik/lama.rsc',
      message: 'Baris 2 memuat karakter tersembunyi',
    });
    expect((await errorOf(publish())).code).toBe('CONFLICT');
  });
});

describe('aktifkan ulang dan skrip yang tak dapat dikirim (spek 2026-12-05 §5.6)', () => {
  const SCRIPT = 'echo 1\necho 2';

  /** Bundel 1 memuat skrip Ubiquiti; draf lalu memindahkan Merk itu ke cara inject Mikrotik dan terbit sebagai bundel 2. */
  async function twoBundles(): Promise<void> {
    await validDraft();
    await putText('ubiquiti/XW.txt', 'script', SCRIPT);
    await putFirmware({
      brandId: brandIdOf('Ubiquiti'),
      code: 'XW',
      label: 'XW',
      scriptPath: 'ubiquiti/XW.txt',
    });
    await publish('satu');
    await putText(
      'settings.json',
      'settings',
      settingsV2Json(
        [
          { brandId: brandIdOf('Mikrotik'), driver: 'mikrotik' },
          { brandId: brandIdOf('Ubiquiti'), driver: 'mikrotik' },
        ],
        { routerPassword: 'rahasia', routerIp: '10.0.0.1' },
      ),
    );
    await putText('ubiquiti/XW.txt', 'script', '/x');
    await publish('dua');
  }

  // Data rusak: isi yang diperlukan untuk memeriksa bundel asal hilang atau tak terbaca.
  test.each([
    ['settings.json', null, /^settings\.json: isi berkas di bundel ini tidak ditemukan$/],
    ['settings.json', '{', /^settings\.json: .*bukan JSON/],
    ['ubiquiti/XW.txt', null, /^ubiquiti\/XW\.txt: isi berkas di bundel ini tidak ditemukan$/],
  ])(
    'aktifkan ulang menolak bila isi %s menjadi %j, dengan menyebut berkasnya',
    async (path, body, message) => {
      await twoBundles();
      const source = await clBundleDetail(env, validateGetClBundle({ number: '1' }));
      const file = source.files.find((entry) => entry.path === path);
      await env.DB.prepare('UPDATE cl_revisions SET text_body = ? WHERE sha256 = ?')
        .bind(body, file?.sha256 ?? '')
        .run();
      expect(await errorOf(reactivate(1))).toMatchObject({
        code: 'CONFLICT',
        message: expect.stringMatching(message),
      });
      expect((await listClBundles(env)).map((bundle) => bundle.number)).toEqual([2, 1]);
    },
  );

  test('aktifkan ulang memakai pengaturan dan firmware bundel asal, bukan draf', async () => {
    await twoBundles();
    expect(await reactivate(1)).toMatchObject({ number: 3, sourceNumber: 1 });
  });

  test('aktifkan ulang menolak bundel asal yang skripnya tak dapat dikirim, dengan berkas dan baris', async () => {
    await twoBundles();
    // Meniru bundel yang terbit sebelum aturan ini.
    await env.DB.prepare('UPDATE cl_revisions SET text_body = ? WHERE sha256 = ?')
      .bind('echo 1\ncd /tmp', await sha256Hex(SCRIPT))
      .run();
    expect(await errorOf(reactivate(1))).toMatchObject({
      code: 'CONFLICT',
      message: expect.stringMatching(/^ubiquiti\/XW\.txt: Baris 2: .*\(cara inject Ubiquiti\)$/),
    });
    expect((await listClBundles(env)).map((bundle) => bundle.number)).toEqual([2, 1]);
  });
});

describe('aktifkan ulang dan karakter tersembunyi (spek 2026-12-04 §7.10)', () => {
  test('bundel lama yang skripnya memuatnya ditolak dengan berkas dan barisnya', async () => {
    await validDraft();
    await publish('satu');
    // Meniru bundel yang terbit sebelum aturan ini: isi revisinya memuat karakter tersembunyi.
    const original = ':put {ipTarget}\n/file print file=/temp/os/boot.cfg';
    await env.DB.prepare('UPDATE cl_revisions SET text_body = ? WHERE sha256 = ?')
      .bind(`${original} \u202E`, await sha256Hex(original))
      .run();
    await putText('mikrotik/AC.rsc', 'script', ':put 2\n/file print file=/temp/os/boot.cfg');
    await publish('dua');
    expect(await errorOf(reactivate(1))).toMatchObject({
      code: 'CONFLICT',
      message: 'mikrotik/AC.rsc: Baris 2 memuat karakter tersembunyi',
    });
    expect((await listClBundles(env)).map((bundle) => bundle.number)).toEqual([2, 1]);
  });
});

describe('hanya berkas yang dipakai yang terbit (spek 2026-12-05 §5.8)', () => {
  const published = async (number: number) =>
    (await clBundleDetail(env, validateGetClBundle({ number: String(number) }))).files
      .map((file) => file.path)
      .sort();

  test('skrip tanpa firmware yang bermasalah tidak menahan Terbitkan dan tidak masuk bundel', async () => {
    await validDraft();
    await putText('sisa.rsc', 'script', ':put {tidakAda}');
    const draft = await clDraft(env);
    expect(draft.files).toHaveLength(4);
    expect(draft.issues.filter((i) => i.severity === 'error')).toEqual([]);
    expect(draft.issues.filter((i) => i.code === 'NOT_IN_BUNDLE').map((i) => i.path)).toEqual([
      'sisa.rsc',
    ]);
    expect((await publish()).fileCount).toBe(3);
    expect(await published(1)).toEqual(['mikrotik/AC.rsc', 'os/boot.cfg', 'settings.json']);
  });

  test('menyunting berkas yang tidak ikut bukan perubahan bundel', async () => {
    await validDraft();
    await putText('os/sisa.cfg', 'router', 'a');
    await publish();
    await putText('os/sisa.cfg', 'router', 'b');
    await putText('sisa.rsc', 'script', 'x');
    expect((await clDraft(env)).changed).toBe(false);
    expect((await errorOf(publish())).code).toBe('CONFLICT');
  });

  test('berkas yang pernah terbit lalu dilepas dari rujukan tidak ada di manifest baru', async () => {
    await validDraft();
    const first = await publish();
    await putText('mikrotik/AC.rsc', 'script', ':put {ipTarget}');
    const second = await publish();
    expect(second.routerHash).not.toBe(first.routerHash);
    expect(await published(2)).toEqual(['mikrotik/AC.rsc', 'settings.json']);
  });
});
