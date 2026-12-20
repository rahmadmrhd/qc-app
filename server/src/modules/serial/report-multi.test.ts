import { beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { putSetting } from '@server/core/settings';
import { seedRole, seedUser } from '@server-test/access-fixtures';
import { seedItem } from '@server-test/item-fixtures';
import { restCall } from '@server-test/rest-call';
import { jsonOf, restClient } from '@server-test/rest-client';
import { SERIAL_USERS, seedSerial, seedSerialWorld } from '@server-test/serial-fixtures';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import { SETTING_SERIAL_SERVICE_LOCATIONS } from './service-locations';

setDefaultTimeout(60_000);

// biome-ignore lint/suspicious/noExplicitAny: bentuk JSON bervariasi per kasus
type Json = any;

let env: TestEnv;
const W = SERIAL_USERS.writer;
const V = SERIAL_USERS.viewer;
const SVC = SERIAL_USERS.svcEdit;
const BOTH = SERIAL_USERS.both;
const NOBU = SERIAL_USERS.nobu;
const TODAY = '2026-11-12';
const PNG_HEAD = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const call = (email: string, id: string, input: unknown): Promise<Json> =>
  restCall(env, email, id, input);

async function uploadImage(email: string, marker = 1): Promise<string> {
  const bytes = new Uint8Array(24);
  bytes.set(PNG_HEAD, 0);
  bytes.set([0, 0, 0, 2, 0, 0, 0, 2], 16); // dimensi IHDR terbaca server
  bytes[8] = marker;
  const response = await restClient(env).post('/files?width=2&height=2', {
    email,
    raw: bytes,
    headers: { 'content-type': 'image/png' },
  });
  expect(response.status).toBe(201);
  return (await jsonOf(response)).id as string;
}

beforeEach(async () => {
  env = await createTestEnv();
  env.clock.set(Date.parse('2026-11-12T03:00:00.000Z'));
  await seedSerialWorld(env);
  await seedItem(env, {
    id: 'i-pair',
    brand: 'Merk',
    model: 'Pair',
    businessUnitIds: ['bu-a'],
  });
  await env.DB.prepare("UPDATE items SET serial_count = 2 WHERE id = 'i-pair'").run();
  await seedSerial(env, { id: 'sn-ok-1', serial: 'OK-001', locationId: 'loc-sby' });
  await seedSerial(env, { id: 'sn-ok-2', serial: 'OK-002', locationId: 'loc-jkt' });
  await seedSerial(env, {
    id: 'sn-b',
    serial: 'B-001',
    buId: 'bu-b',
    itemId: 'i-b',
    locationId: 'loc-jkt',
  });
});

describe('serialReports.create & get & list', () => {
  test('membuat LP banyak unit (campuran unit terdaftar, baru, dan berpasangan) + foto global & unit + idempoten', async () => {
    const globalPhoto = await uploadImage(W, 1);
    const unitPhoto = await uploadImage(W, 2);
    const clientId = crypto.randomUUID();
    const payload = {
      clientId,
      buId: 'bu-a',
      openedOn: TODAY,
      note: 'Kendala pada @[OK-001] dan @[NEW-PAIR]',
      photoIds: [globalPhoto],
      units: [
        {
          kind: 'existing',
          serialId: 'sn-ok-1',
          serial: 'ok-001',
          unitNote: 'Konektor longgar',
          unitPhotoIds: [unitPhoto],
        },
        {
          kind: 'new',
          serial: 'new-pair',
          serial2: 'new-pair-2',
          itemId: 'i-pair',
          locationId: 'loc-jkt',
          unitNote: 'Adaptor mati',
          unitPhotoIds: [],
        },
      ],
    };

    const created = await call(W, 'serialReports.create', payload);
    expect(created.ok).toBe(true);
    const dto = created.data;
    expect(dto.number).toMatch(/^LP\/A\/2611-\d{4}$/);
    expect(dto.isOpen).toBe(true);
    expect(dto.activeUnitCount).toBe(2);
    expect(dto.photoIds).toEqual([globalPhoto]);
    // Ringkasan daftar menampilkan kedua nomor untuk unit berpasangan.
    const pairList = await call(W, 'serialReports.list', { status: 'active' });
    const pairRow = pairList.data.items.find((r: { id: string }) => r.id === dto.id);
    expect(pairRow?.summary).toContain('NEW-PAIR / NEW-PAIR-2: Adaptor mati');
    expect(dto.units).toHaveLength(2);
    expect(dto.units[0]).toMatchObject({
      serial: 'OK-001',
      caseNumber: `${dto.number}#1`,
      unitNote: 'Konektor longgar',
      unitPhotoIds: [unitPhoto],
      canRemove: true,
      bornFromReport: false,
    });
    expect(dto.units[1]).toMatchObject({
      serial: 'NEW-PAIR',
      serial2: 'NEW-PAIR-2',
      caseNumber: `${dto.number}#2`,
      locationName: 'Jakarta',
      unitNote: 'Adaptor mati',
      canRemove: true,
      bornFromReport: true,
    });

    // Idempotensi: kirim ulang clientId sama mengembalikan LP yang sama persis.
    const replay = await call(W, 'serialReports.create', payload);
    expect(replay.ok).toBe(true);
    expect(replay.data.id).toBe(dto.id);

    // Kunjungan lewat id legacy caseId menyelesaikan ke LP induk + penanda sorotan.
    const byCase = await call(V, 'serialReports.get', { id: dto.units[1].caseId });
    expect(byCase.ok).toBe(true);
    expect(byCase.data.id).toBe(dto.id);
    expect(byCase.data.redirectedFromCaseId).toBe(dto.units[1].caseId);
    expect(byCase.data.highlightSerialId).toBe(dto.units[1].serialId);

    // Pembaca di luar BU dan pengguna tanpa hak ditolak NOT_FOUND / FORBIDDEN.
    expect((await call(SERIAL_USERS.svcB, 'serialReports.get', { id: dto.id })).error.code).toBe(
      'NOT_FOUND',
    );
    expect((await call(NOBU, 'serialReports.get', { id: dto.id })).error.code).toBe('FORBIDDEN');

    // Daftar LP mendukung pencarian nomor LP maupun nomor SN anggota (termasuk SN 2).
    const listed = await call(V, 'serialReports.list', { query: 'NEW-PAIR-2', status: 'active' });
    expect(listed.ok).toBe(true);
    expect(listed.data.items.map((r: Json) => r.id)).toEqual([dto.id]);
    expect(listed.data.items[0].photoCount).toBe(2);
  });

  test('menolak mencampur unit dari BU lain dan menolak unit tidak berstatus Lolos', async () => {
    const outBu = await call(BOTH, 'serialReports.create', {
      clientId: crypto.randomUUID(),
      buId: 'bu-a',
      openedOn: TODAY,
      note: 'Campur BU',
      photoIds: [],
      units: [
        { kind: 'existing', serialId: 'sn-b', serial: 'B-001', unitNote: '', unitPhotoIds: [] },
      ],
    });
    expect(outBu.ok).toBe(false);
    expect(outBu.error.code).toBe('CONFLICT');

    await env.DB.prepare("UPDATE serials SET status = 'broken' WHERE id = 'sn-ok-2'").run();
    const notGood = await call(W, 'serialReports.create', {
      clientId: crypto.randomUUID(),
      buId: 'bu-a',
      openedOn: TODAY,
      note: 'Rusak ulang',
      photoIds: [],
      units: [
        { kind: 'existing', serialId: 'sn-ok-2', serial: 'OK-002', unitNote: '', unitPhotoIds: [] },
      ],
    });
    expect(notGood.ok).toBe(false);
    expect(notGood.error.code).toBe('CONFLICT');
  });
});

describe('edit, catatan, tambah, dan keluarkan unit', () => {
  test('tim QC maupun Servis dapat edit catatan global dan catatan/foto unit selama LP terbuka; unit dikeluarkan & aturan terakhir', async () => {
    const p1 = await uploadImage(SVC, 3);
    const p2 = await uploadImage(SVC, 4);
    const created = await call(W, 'serialReports.create', {
      clientId: crypto.randomUUID(),
      buId: 'bu-a',
      openedOn: TODAY,
      note: 'Awal global',
      photoIds: [],
      units: [
        { kind: 'existing', serialId: 'sn-ok-1', serial: 'OK-001', unitNote: '', unitPhotoIds: [] },
        {
          kind: 'new',
          serial: 'LAHIR-1',
          itemId: 'i-a1',
          locationId: 'loc-sby',
          unitNote: '',
          unitPhotoIds: [],
        },
      ],
    });
    expect(created.ok).toBe(true);
    const lp = created.data;

    // Servis boleh edit catatan global + foto global (`serialservice: edit`), juga edit per unit.
    const updatedGlobal = await call(SVC, 'serialReports.update', {
      id: lp.id,
      expectedUpdatedAt: lp.updatedAt,
      note: 'Diperbarui servis @[OK-001]',
      photoIds: [p1],
    });
    expect(updatedGlobal.ok).toBe(true);
    expect(updatedGlobal.data.note).toBe('Diperbarui servis @[OK-001]');
    expect(updatedGlobal.data.photoIds).toEqual([p1]);

    // CAS usang ditolak STALE / CONFLICT.
    const staleUpdate = await call(W, 'serialReports.update', {
      id: lp.id,
      expectedUpdatedAt: lp.updatedAt,
      note: 'Tabrakan',
      photoIds: [],
    });
    expect(staleUpdate.ok).toBe(false);

    // Edit per unit oleh Servis (`expectedUpdatedAt` wajib dan mencegah timpa silang).
    const unitUpdated = await call(SVC, 'serialReports.updateUnit', {
      id: lp.id,
      caseId: lp.units[0].caseId,
      expectedUpdatedAt: updatedGlobal.data.updatedAt,
      unitNote: 'Catatan unit dari servis',
      unitPhotoIds: [p2],
    });
    expect(unitUpdated.ok).toBe(true);
    expect(unitUpdated.data.units[0]).toMatchObject({
      unitNote: 'Catatan unit dari servis',
      unitPhotoIds: [p2],
    });
    expect(
      (
        await call(SVC, 'serialReports.updateUnit', {
          id: lp.id,
          caseId: lp.units[0].caseId,
          expectedUpdatedAt: updatedGlobal.data.updatedAt,
          unitNote: 'Tabrakan unit',
          unitPhotoIds: [],
        })
      ).error.code,
    ).toBe('CONFLICT');

    // Tambah catatan tingkat LP (`serialreport.note` ikut tercatat di audit_log).
    const noted = await call(SVC, 'serialReports.note', {
      id: lp.id,
      clientId: crypto.randomUUID(),
      occurredOn: TODAY,
      message: 'Cek komponen',
    });
    expect(noted.ok).toBe(true);
    // Catatan tambahan ikut tertuang di catatan laporan, dan ringkasan daftar memuat "<SN>: <catatan>" per baris.
    const afterNote = await call(SVC, 'serialReports.get', { id: lp.id });
    expect(afterNote.data.note).toContain('Cek komponen');
    expect(afterNote.data.note.startsWith('Diperbarui servis @[OK-001]')).toBe(true);
    // Atribusi: penulis, tim, dan tanggal kejadian ikut tertulis pada catatan yang ditambahkan.
    expect(afterNote.data.note).toMatch(/\*\*[^*]+\*\* \(Servis, 2026-11-12\):\nCek komponen$/);
    const listedAfter = await call(SVC, 'serialReports.list', { status: 'active' });
    const summary =
      listedAfter.data.items.find((r: { id: string }) => r.id === lp.id)?.summary ?? '';
    expect(summary.split('\n')[0]).toContain('Diperbarui servis');
    expect(summary).toContain('Cek komponen');
    const noteAudit = await env.DB.prepare(
      "SELECT action, target_id FROM audit_log WHERE target_id = ? AND action = 'serialreport.note'",
    )
      .bind(lp.id)
      .first<{ action: string; target_id: string }>();
    expect(noteAudit).toEqual({ action: 'serialreport.note', target_id: lp.id });

    // Servis TIDAK boleh tambah/keluarkan unit (FORBIDDEN).
    expect(
      (
        await call(SVC, 'serialReports.addUnits', {
          id: lp.id,
          clientId: crypto.randomUUID(),
          occurredOn: TODAY,
          note: '',
          units: [
            {
              kind: 'existing',
              serialId: 'sn-ok-2',
              serial: 'OK-002',
              unitNote: '',
              unitPhotoIds: [],
            },
          ],
        })
      ).error.code,
    ).toBe('FORBIDDEN');

    // QC menambah 1 unit susulan (`sn-ok-2`).
    const added = await call(W, 'serialReports.addUnits', {
      id: lp.id,
      clientId: crypto.randomUUID(),
      occurredOn: TODAY,
      note: 'Unit susulan',
      units: [
        {
          kind: 'existing',
          serialId: 'sn-ok-2',
          serial: 'OK-002',
          unitNote: 'Baru ketahuan',
          unitPhotoIds: [],
        },
      ],
    });
    expect(added.ok).toBe(true);
    expect(added.data.units).toHaveLength(3);
    expect(added.data.units[2].caseNumber).toBe(`${lp.number}#3`);

    // QC mengeluarkan 1 unit lama (`sn-ok-1` -> kembali `good`) dan 1 unit bornFromReport (`LAHIR-1` -> soft deleted).
    const bornSerialId = lp.units[1].serialId;
    const removed = await call(W, 'serialReports.removeUnits', {
      id: lp.id,
      clientId: crypto.randomUUID(),
      occurredOn: TODAY,
      reason: 'Salah pilih dan unit dummy',
      serialIds: ['sn-ok-1', bornSerialId],
    });
    expect(removed.ok).toBe(true);
    expect(removed.data.activeUnitCount).toBe(1);
    expect(removed.data.removedUnitCount).toBe(2);

    // Unit terdaftar `sn-ok-1` kembali berstatus `good` tanpa open_case_id.
    const snOk = await call(W, 'serials.get', { id: 'sn-ok-1' });
    expect(snOk.ok).toBe(true);
    expect(snOk.data.serial.status).toBe('good');
    expect(snOk.data.serial.openCaseId).toBeNull();

    // Unit bornFromReport terhapus lunak; unit terakhir (`sn-ok-2`) TIDAK boleh dikeluarkan.
    expect(
      (
        await call(W, 'serialReports.removeUnits', {
          id: lp.id,
          clientId: crypto.randomUUID(),
          occurredOn: TODAY,
          reason: 'Kosongkan semua',
          serialIds: ['sn-ok-2'],
        })
      ).error.code,
    ).toBe('CONFLICT');
    expect(removed.data.units.find((u: Json) => u.serialId === 'sn-ok-2').canRemove).toBe(false);

    // `serialCases.list` default (tanpa status='closed') menyembunyikan unit yang dikeluarkan.
    const caseListDefault = await call(W, 'serialCases.list', {});
    expect(caseListDefault.data.items.map((c: Json) => c.serialId)).toEqual(['sn-ok-2']);
  });
});

describe('catatan tambahan dan ringkasan daftar (revisi 2026-12-17)', () => {
  const createLp = async (note: string, unitNote: string) =>
    (
      await call(W, 'serialReports.create', {
        clientId: crypto.randomUUID(),
        buId: 'bu-a',
        openedOn: TODAY,
        note,
        photoIds: [],
        units: [
          { kind: 'existing', serialId: 'sn-ok-1', serial: 'OK-001', unitNote, unitPhotoIds: [] },
          {
            kind: 'existing',
            serialId: 'sn-ok-2',
            serial: 'OK-002',
            unitNote: '',
            unitPhotoIds: [],
          },
        ],
      })
    ).data;

  test('catatan tambahan yang membuat catatan laporan melebihi batas ditolak (penjaga di SQL), catatan tak berubah', async () => {
    const lp = await createLp('a'.repeat(4990), '');
    const over = await call(W, 'serialReports.note', {
      id: lp.id,
      clientId: crypto.randomUUID(),
      occurredOn: TODAY,
      message: 'b'.repeat(20),
    });
    expect(over.ok).toBe(false);
    expect(over.error.code).toBe('VALIDATION');
    expect((await call(W, 'serialReports.get', { id: lp.id })).data.note).toBe('a'.repeat(4990));
  });

  test('laporan tertutup tepat setelah dimuat: catatan tambahan ditolak CONFLICT (bukan pesan batas panjang) dan catatan tak berubah', async () => {
    const lp = await createLp('Catatan awal', '');
    // Menutup semua unit tepat sebelum batch catatan berjalan (setelah pemeriksaan "laporan masih terbuka" lolos).
    const realBatch = env.DB.batch.bind(env.DB);
    env.DB.batch = (async (statements: Parameters<typeof realBatch>[0]) => {
      env.DB.batch = realBatch;
      await env.DB.prepare('UPDATE serial_cases SET closed_on = ? WHERE report_id = ?')
        .bind(TODAY, lp.id)
        .run();
      return realBatch(statements);
    }) as typeof env.DB.batch;
    const res = await call(W, 'serialReports.note', {
      id: lp.id,
      clientId: crypto.randomUUID(),
      occurredOn: TODAY,
      message: 'Terlambat',
    });
    env.DB.batch = realBatch;
    expect(res.ok).toBe(false);
    expect(res.error.code).toBe('CONFLICT');
    const row = await env.DB.prepare('SELECT note FROM serial_reports WHERE id = ?')
      .bind(lp.id)
      .first<{ note: string }>();
    expect(row?.note).toBe('Catatan awal');
  });

  test('ringkasan daftar: catatan laporan dulu, lalu <SN>: <catatan> yang dipotong per baris', async () => {
    const lp = await createLp('Catatan laporan', `Port mati ${'x'.repeat(400)}`);
    const listed = await call(W, 'serialReports.list', { status: 'active' });
    const row = listed.data.items.find((r: { id: string }) => r.id === lp.id);
    const lines = (row.summary as string).split('\n');
    expect(lines[0]).toBe('Catatan laporan');
    expect(lines[1]?.startsWith('OK-001: Port mati')).toBe(true);
    expect([...(lines[1] as string)].length).toBeLessThanOrEqual(122);
    expect(lines).toHaveLength(2);
  });
});

describe('perbaikan tinjauan kode & keamanan', () => {
  test('H-1: unit yang lahir di LP-1 lalu dilaporkan ulang sebagai existing di LP-2 tidak ikut terhapus saat dikeluarkan dari LP-2; pemulihan unit lahir & terhapus dari LP-1 ditolak', async () => {
    await seedRole(env, { id: 'r-mgr', name: 'Serial manage', permissions: { serial: 'manage' } });
    await seedUser(env, {
      id: 'u-mgr',
      email: 'pengelola@gmail.com',
      buAssignments: [{ buId: 'bu-a', roleIds: ['r-mgr'] }],
    });
    await putSetting(
      env,
      SETTING_SERIAL_SERVICE_LOCATIONS,
      JSON.stringify({ locationIds: ['loc-jkt'], updatedAt: '' }),
    );

    const lp1 = await call(W, 'serialReports.create', {
      clientId: crypto.randomUUID(),
      buId: 'bu-a',
      openedOn: TODAY,
      note: 'Lahir di LP-1',
      photoIds: [],
      units: [
        {
          kind: 'new',
          serial: 'RE-REPORT-1',
          itemId: 'i-a1',
          locationId: 'loc-sby',
          unitNote: '',
          unitPhotoIds: [],
        },
        {
          kind: 'new',
          serial: 'BORN-REMOVED-1',
          itemId: 'i-a1',
          locationId: 'loc-sby',
          unitNote: '',
          unitPhotoIds: [],
        },
      ],
    });
    expect(lp1.ok).toBe(true);
    const reReportSerialId = lp1.data.units[0].serialId as string;
    const bornRemovedSerialId = lp1.data.units[1].serialId as string;
    expect(lp1.data.units[0].bornFromReport).toBe(true);
    expect(lp1.data.units[1].bornFromReport).toBe(true);

    // Keluarkan unit lahir ke-2 dari LP-1 -> soft-delete permanen; `serials.restore` wajib ditolak CONFLICT.
    expect(
      (
        await call(W, 'serialReports.removeUnits', {
          id: lp1.data.id,
          clientId: crypto.randomUUID(),
          occurredOn: TODAY,
          reason: 'Salah input',
          serialIds: [bornRemovedSerialId],
        })
      ).ok,
    ).toBe(true);
    const restoreBlocked = await call('pengelola@gmail.com', 'serials.restore', {
      id: bornRemovedSerialId,
      expectedUpdatedAt: (
        await env.DB.prepare('SELECT updated_at FROM serials WHERE id = ?')
          .bind(bornRemovedSerialId)
          .first<{ updated_at: string }>()
      )?.updated_at,
    });
    expect(restoreBlocked.error.code).toBe('CONFLICT');

    // Selesaikan RE-REPORT-1 hingga good.
    expect(
      (
        await call(W, 'serialReports.actBatch', {
          id: lp1.data.id,
          clientId: crypto.randomUUID(),
          action: 'send',
          occurredOn: TODAY,
          message: '',
          rows: [{ serialId: reReportSerialId }],
        })
      ).ok,
    ).toBe(true);
    expect(
      (
        await call(SVC, 'serialReports.serviceBatch', {
          id: lp1.data.id,
          clientId: crypto.randomUUID(),
          occurredOn: TODAY,
          message: '',
          rows: [{ serialId: reReportSerialId, stage: 'done', message: 'Lolos', photoIds: [] }],
        })
      ).ok,
    ).toBe(true);
    expect(
      (
        await call(W, 'serialReports.actBatch', {
          id: lp1.data.id,
          clientId: crypto.randomUUID(),
          action: 'receive',
          occurredOn: TODAY,
          message: '',
          rows: [{ serialId: reReportSerialId }],
        })
      ).ok,
    ).toBe(true);
    expect(
      (
        await call(W, 'serialReports.actBatch', {
          id: lp1.data.id,
          clientId: crypto.randomUUID(),
          action: 'recheck_pass',
          occurredOn: TODAY,
          message: '',
          rows: [{ serialId: reReportSerialId }],
        })
      ).ok,
    ).toBe(true);

    // Laporkan ulang RE-REPORT-1 di LP-2 bersama `sn-ok-1`.
    const lp2 = await call(W, 'serialReports.create', {
      clientId: crypto.randomUUID(),
      buId: 'bu-a',
      openedOn: TODAY,
      note: 'Rusak lagi',
      photoIds: [],
      units: [
        {
          kind: 'existing',
          serialId: reReportSerialId,
          serial: 'RE-REPORT-1',
          unitNote: '',
          unitPhotoIds: [],
        },
        { kind: 'existing', serialId: 'sn-ok-1', serial: 'OK-001', unitNote: '', unitPhotoIds: [] },
      ],
    });
    expect(lp2.ok).toBe(true);
    expect(lp2.data.units[0].bornFromReport).toBe(false);

    // Keluarkan RE-REPORT-1 dari LP-2 -> harus kembali good, BUKAN soft-deleted.
    expect(
      (
        await call(W, 'serialReports.removeUnits', {
          id: lp2.data.id,
          clientId: crypto.randomUUID(),
          occurredOn: TODAY,
          reason: 'Bukan unit ini',
          serialIds: [reReportSerialId],
        })
      ).ok,
    ).toBe(true);
    const recovered = await call(W, 'serials.get', { id: reReportSerialId });
    expect(recovered.ok).toBe(true);
    expect(recovered.data.serial.status).toBe('good');
    expect(recovered.data.serial.deleted).toBeUndefined();
  });

  test('M-1: serialReports.get mengisolasi hak baca ke BU LP (tidak bocor lintas BU meski unit pindah BU atau dihapus)', async () => {
    const lp = await call(W, 'serialReports.create', {
      clientId: crypto.randomUUID(),
      buId: 'bu-a',
      openedOn: TODAY,
      note: 'Isolasi BU A',
      photoIds: [],
      units: [
        { kind: 'existing', serialId: 'sn-ok-1', serial: 'OK-001', unitNote: '', unitPhotoIds: [] },
      ],
    });
    expect(lp.ok).toBe(true);
    await env.DB.prepare("UPDATE serials SET bu_id = 'bu-b' WHERE id = 'sn-ok-1'").run();
    expect(
      (await call(SERIAL_USERS.svcB, 'serialReports.get', { id: lp.data.id })).error.code,
    ).toBe('NOT_FOUND');
    await env.DB.prepare(
      "UPDATE serials SET deleted_at = '2026-11-12T04:00:00.000Z' WHERE id = 'sn-ok-1'",
    ).run();
    expect(
      (await call(SERIAL_USERS.svcB, 'serialReports.get', { id: lp.data.id })).error.code,
    ).toBe('NOT_FOUND');
  });

  test('M-16 & M-2: tolak openedOn sebelum test_date unit existing, serta penutupan unit menggeser updatedAt LP dan menolak addUnits', async () => {
    await seedSerial(env, { id: 'sn-future-test', serial: 'FT-01', testDate: '2026-11-12' });
    const tooEarly = await call(W, 'serialReports.create', {
      clientId: crypto.randomUUID(),
      buId: 'bu-a',
      openedOn: '2026-11-10',
      note: 'Mundur',
      photoIds: [],
      units: [
        {
          kind: 'existing',
          serialId: 'sn-future-test',
          serial: 'FT-01',
          unitNote: '',
          unitPhotoIds: [],
        },
      ],
    });
    expect(tooEarly.error.code).toBe('VALIDATION');

    await putSetting(
      env,
      SETTING_SERIAL_SERVICE_LOCATIONS,
      JSON.stringify({ locationIds: ['loc-jkt'], updatedAt: '' }),
    );
    const lp = await call(W, 'serialReports.create', {
      clientId: crypto.randomUUID(),
      buId: 'bu-a',
      openedOn: TODAY,
      note: 'Tutup CAS',
      photoIds: [],
      units: [
        {
          kind: 'existing',
          serialId: 'sn-future-test',
          serial: 'FT-01',
          unitNote: '',
          unitPhotoIds: [],
        },
      ],
    });
    expect(lp.ok).toBe(true);
    const initialUpdatedAt = lp.data.updatedAt as string;

    env.clock.set(Date.parse('2026-11-12T03:05:00.000Z'));
    expect(
      (
        await call(W, 'serialReports.actBatch', {
          id: lp.data.id,
          clientId: crypto.randomUUID(),
          action: 'send',
          occurredOn: TODAY,
          message: '',
          rows: [{ serialId: 'sn-future-test' }],
        })
      ).ok,
    ).toBe(true);
    expect(
      (
        await call(SVC, 'serialReports.serviceBatch', {
          id: lp.data.id,
          clientId: crypto.randomUUID(),
          occurredOn: TODAY,
          message: '',
          rows: [{ serialId: 'sn-future-test', stage: 'broken', message: 'Rusak', photoIds: [] }],
        })
      ).ok,
    ).toBe(true);

    // Karena penutupan memajukan updated_at induk LP, CAS lama ditolak CONFLICT.
    expect(
      (
        await call(W, 'serialReports.update', {
          id: lp.data.id,
          expectedUpdatedAt: initialUpdatedAt,
          note: 'Tabrakan',
          photoIds: [],
        })
      ).error.code,
    ).toBe('CONFLICT');

    // LP sudah tutup: tambah unit ditolak CONFLICT.
    expect(
      (
        await call(W, 'serialReports.addUnits', {
          id: lp.data.id,
          clientId: crypto.randomUUID(),
          occurredOn: TODAY,
          note: '',
          units: [
            {
              kind: 'existing',
              serialId: 'sn-ok-1',
              serial: 'OK-001',
              unitNote: '',
              unitPhotoIds: [],
            },
          ],
        })
      ).error.code,
    ).toBe('CONFLICT');
  });
});
