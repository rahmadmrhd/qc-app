import { beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { loadUserContext } from '@server/modules/access/context';
import { removeQcForm, saveQcForm, setQcFormStatus } from '@server/modules/qcform/service';
import { seedBrand, seedItem } from '@server-test/item-fixtures';
import { restCall } from '@server-test/rest-call';
import { SERIAL_USERS, seedSerial } from '@server-test/serial-fixtures';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import { seedWarehouseWorld, submitDispatch, WH_USERS } from '@server-test/warehouse-fixtures';
import type { QcFormField } from '@shared/qc-form';

setDefaultTimeout(60_000);

// biome-ignore lint/suspicious/noExplicitAny: bentuk data respons beragam, diperiksa per tes
type Json = any;
type CallOut = { ok: boolean; data?: Json; error?: Json };

let env: TestEnv;
const call = async (email: string, id: string, input: unknown): Promise<CallOut> =>
  (await restCall(env, email, id, input)) as CallOut;

beforeEach(async () => {
  env = await createTestEnv();
  env.clock.set(Date.parse('2026-11-12T03:00:00.000Z'));
  await seedWarehouseWorld(env);
});

const list = (input: Record<string, unknown>) => call('pencatat@gmail.com', 'serials.list', input);
const names = (out: CallOut) => (out.data.items as Json[]).map((s) => s.serial).sort();

describe('filter whRecorded dan needsProof pada serials.list', () => {
  test('whRecorded: hanya pengeluaran selesai yang dihitung; pending dan serial terhapus tidak', async () => {
    for (const n of [1, 2, 3, 4]) await seedSerial(env, { id: `r${n}`, serial: `REC-${n}` });
    await submitDispatch(env, WH_USERS.edit, {
      orderNumber: 'SO-1',
      existing: [{ id: 'r1', serial: 'REC-1' }],
    });
    // Pengeluaran pending memuat REC-2 (potongan 1 dari 2).
    await call(WH_USERS.edit, 'serialWarehouse.submit', {
      clientId: crypto.randomUUID(),
      chunkIndex: 0,
      header: {
        dispatchedOn: '2026-11-12',
        orderNumber: 'SO-2',
        buId: 'bu-a',
        customerName: 'PT',
        itemId: 'i-a1',
        note: '',
        handoverIds: [],
        total: 2,
        chunkSize: 1,
      },
      rows: [{ kind: 'existing', serialId: 'r2', serial: 'REC-2' }],
    });
    await env.DB.prepare(
      "UPDATE serials SET deleted_at = '2026-11-12T01:00:00.000Z' WHERE id = 'r4'",
    ).run();
    expect(names(await list({ whRecorded: 'yes' }))).toEqual(['REC-1']);
    expect(names(await list({ whRecorded: 'no' }))).toEqual(['REC-2', 'REC-3']);
    const all = await list({});
    const r1 = (all.data.items as Json[]).find((s) => s.serial === 'REC-1');
    expect(r1).toMatchObject({ whRecorded: true, whCreated: false, needsProof: false });
  });

  test('needsProof: serial WH untuk item wajib foto sampai foto mencapai minimum', async () => {
    await seedBrand(env, 'Merk Foto');
    await seedItem(env, {
      id: 'i-foto',
      brand: 'Merk Foto',
      model: 'Wajib',
      businessUnitIds: ['bu-a'],
      proofRequired: true,
      proofMin: 2,
    });
    const made = await submitDispatch(env, WH_USERS.edit, { itemId: 'i-foto', fresh: ['PF-1'] });
    expect(made.ok).toBe(true);
    expect(names(await list({ needsProof: true }))).toEqual(['PF-1']);
    const row = await env.DB.prepare("SELECT id FROM serials WHERE serial = 'PF-1'").first<{
      id: string;
    }>();
    const photo = (id: string, state: string) =>
      env.DB.prepare(
        "INSERT INTO serial_proof_photos (id, serial_id, state, created_by, created_at, updated_at) VALUES (?, ?, ?, 'x', 'x', 'x')",
      )
        .bind(id, row?.id, state)
        .run();
    await photo('p1', 'done');
    await photo('p2', 'failed');
    expect(names(await list({ needsProof: true }))).toEqual(['PF-1']);
    await photo('p3', 'queued');
    expect(names(await list({ needsProof: true }))).toEqual([]);
  });

  test('S9: needsQcForm menandai serial hidup dari WH berform QC aktif tanpa hasil, hilang sesudah cek ulang atau form nonaktif/terhapus', async () => {
    const admin = await loadUserContext(env, 'admin@gmail.com');
    if (!admin) throw new Error('admin tidak termuat');
    const field: QcFormField = {
      key: 'cek',
      type: 'text',
      label: 'Cek',
      help: '',
      required: true,
      unit: '',
      options: [],
    };
    // Form aktif ditautkan ke i-a1 saja (i-a2 tanpa form).
    const form = await saveQcForm(
      env,
      { name: 'Form WH', description: '', fields: [field], itemIds: ['i-a1'] },
      admin,
    );

    // Serial dari WH untuk i-a1 (berform) dan i-a2 (tanpa form) — penyimpanan WH tetap tidak mewajibkan form.
    const whForm = await submitDispatch(env, WH_USERS.edit, {
      orderNumber: 'SO-QC1',
      itemId: 'i-a1',
      fresh: ['WH-FORM-1', 'WH-FORM-DEL'],
    });
    expect(whForm.ok).toBe(true);
    const whPlain = await submitDispatch(env, WH_USERS.edit, {
      orderNumber: 'SO-QC2',
      itemId: 'i-a2',
      fresh: ['WH-PLAIN-1'],
    });
    expect(whPlain.ok).toBe(true);
    // Serial dari QC (bukan WH) pada i-a1 tidak ditandai needsQcForm.
    await seedSerial(env, { id: 'qc-1', serial: 'QC-ORIG-1', itemId: 'i-a1' });
    // Serial WH yang dihapus tidak muncul/ditandai needsQcForm.
    await env.DB.prepare(
      "UPDATE serials SET deleted_at = '2026-11-12T01:00:00.000Z' WHERE serial = 'WH-FORM-DEL'",
    ).run();

    expect(names(await list({ needsQcForm: true }))).toEqual(['WH-FORM-1']);
    const all = await list({});
    const bySerial = new Map((all.data.items as Json[]).map((s) => [s.serial, s]));
    expect(bySerial.get('WH-FORM-1')?.needsQcForm).toBe(true);
    expect(bySerial.get('WH-PLAIN-1')?.needsQcForm).toBe(false);
    expect(bySerial.get('QC-ORIG-1')?.needsQcForm).toBe(false);

    // Setelah tim QC melengkapi Form QC lewat cek ulang -> needsQcForm menjadi false.
    const rechecked = await call('pencatat@gmail.com', 'serials.saveBatch', {
      rows: [
        {
          clientId: crypto.randomUUID(),
          serial: 'WH-FORM-1',
          itemId: 'i-a1',
          buId: 'bu-a',
          testDate: '2026-11-12',
          locationId: 'loc-sby',
          sample: false,
          note: '',
          stickers: [],
          qcForm: {
            versionId: form.versionId,
            answers: { cek: 'lengkap' },
            verdict: 'pass',
            failNote: '',
          },
        },
      ],
    });
    expect(rechecked.data.results[0].result).toBe('rechecked');
    expect(names(await list({ needsQcForm: true }))).toEqual([]);

    // `qcPdf` = PDF hasil TERBARU: dibuat -> siap; serial tanpa hasil tidak membawanya.
    const pdfOf = async (serial: string) =>
      ((await list({})).data.items as Json[]).find((s) => s.serial === serial)?.qcPdf;
    expect(await pdfOf('WH-PLAIN-1')).toBeUndefined();
    expect(await pdfOf('WH-FORM-1')).toEqual({
      id: expect.any(String),
      state: 'pending',
      available: false,
    });
    await env.DB.prepare(
      "UPDATE serial_qc_results SET pdf_state = 'ready', pdf_file_id = 'f-pdf'",
    ).run();
    expect(await pdfOf('WH-FORM-1')).toMatchObject({ state: 'ready', available: true });

    // Bila hasil QC terhapus lunak -> needsQcForm kembali true; bila form dinonaktifkan/dihapus -> false.
    await env.DB.prepare(
      "UPDATE serial_qc_results SET deleted_at = '2026-11-12T02:00:00.000Z'",
    ).run();
    expect(names(await list({ needsQcForm: true }))).toEqual(['WH-FORM-1']);

    await setQcFormStatus(env, { id: form.id, status: 'inactive' }, admin);
    expect(names(await list({ needsQcForm: true }))).toEqual([]);
    env.clock.advance(1000);
    await removeQcForm(env, { id: form.id }, admin);
    expect(names(await list({ needsQcForm: true }))).toEqual([]);
  });

  test('F10(b): filter needsQcForm terisolasi lintas BU (pengguna BU A tidak melihat serial WH BU B)', async () => {
    const admin = await loadUserContext(env, 'admin@gmail.com');
    if (!admin) throw new Error('admin tidak termuat');
    const field: QcFormField = {
      key: 'cek',
      type: 'text',
      label: 'Cek',
      help: '',
      required: true,
      unit: '',
      options: [],
    };
    await saveQcForm(
      env,
      { name: 'Form Lintas BU', description: '', fields: [field], itemIds: ['i-a1', 'i-b'] },
      admin,
    );

    const whA = await submitDispatch(env, WH_USERS.edit, {
      orderNumber: 'SO-BU-A',
      buId: 'bu-a',
      itemId: 'i-a1',
      fresh: ['WH-A-1'],
    });
    expect(whA.ok).toBe(true);
    const whB = await submitDispatch(env, WH_USERS.editB, {
      orderNumber: 'SO-BU-B',
      buId: 'bu-b',
      itemId: 'i-b',
      fresh: ['WH-B-1'],
    });
    expect(whB.ok).toBe(true);

    // Pengguna BU A hanya melihat WH-A-1, tidak pernah melihat WH-B-1 walau meminta buId='bu-b'.
    expect(names(await call(SERIAL_USERS.writer, 'serials.list', { needsQcForm: true }))).toEqual([
      'WH-A-1',
    ]);
    expect(
      names(await call(SERIAL_USERS.writer, 'serials.list', { needsQcForm: true, buId: 'bu-b' })),
    ).toEqual([]);

    // Pengguna dua BU melihat keduanya dan dapat menyaring per BU.
    expect(names(await call(SERIAL_USERS.both, 'serials.list', { needsQcForm: true }))).toEqual([
      'WH-A-1',
      'WH-B-1',
    ]);
    expect(
      names(await call(SERIAL_USERS.both, 'serials.list', { needsQcForm: true, buId: 'bu-b' })),
    ).toEqual(['WH-B-1']);
  });
});
