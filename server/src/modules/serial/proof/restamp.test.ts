import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { runPendingJobs } from '@server/jobs/runner';
import { loadUserContext } from '@server/modules/access/context';
import { JOB_MAX_ATTEMPTS } from '@server/modules/jobs/consumer';
import { saveQcForm } from '@server/modules/qcform/service';
import { restCall } from '@server-test/rest-call';
import { SERIAL_USERS, seedSerialWorld } from '@server-test/serial-fixtures';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import { encodePngRgba } from './png';
import { findProof } from './repo';
import { legacyFooterHeight, STAMP_LAYOUT_VERSION } from './stamp';

// "Perbarui cap foto" (`serialProofs.restamp`, keputusan pemilik 2026-12-26): foto `done` dicap ulang menurut data serial
// saat ini; foto lama tetap terpasang sampai penggantinya siap.

setDefaultTimeout(90_000);

// biome-ignore lint/suspicious/noExplicitAny: bentuk data respons beragam, diperiksa per tes
type Json = any;

let env: TestEnv;
const W = SERIAL_USERS.writer;
const ADMIN = 'admin@gmail.com';
const realError = console.error;

beforeEach(async () => {
  env = await createTestEnv();
  env.clock.set(Date.parse('2026-11-20T03:00:00.000Z'));
  await seedSerialWorld(env);
  console.error = () => undefined;
});

afterEach(() => {
  console.error = realError;
});

const call = async (email: string, id: string, input: unknown): Promise<Json> =>
  restCall(env, email, id, input);

async function rows(sql: string, ...binds: unknown[]): Promise<Json[]> {
  return (
    await env.DB.prepare(sql)
      .bind(...binds)
      .all<Json>()
  ).results;
}

async function drain(): Promise<void> {
  for (let round = 0; round < JOB_MAX_ATTEMPTS + 2; round++) {
    await runPendingJobs(env);
    env.clock.advance(5 * 60_000);
  }
}

/** Serial berhasil Form QC dengan `count` foto bukti yang sudah bercap dan PDF siap. */
async function savedSerial(count = 1): Promise<{ serialId: string; photoIds: string[] }> {
  const admin = await loadUserContext(env, ADMIN);
  if (!admin) throw new Error('admin tidak termuat');
  const form = await saveQcForm(
    env,
    {
      name: 'Form',
      description: '',
      fields: [
        { key: 'a', type: 'text', label: 'A', help: '', required: false, unit: '', options: [] },
      ],
      itemIds: ['i-a1'],
    },
    admin,
  );
  const rgba = new Uint8Array(64 * 48 * 4).fill(200);
  const bytes = await encodePngRgba({ width: 64, height: 48, rgba });
  const photoIds: string[] = [];
  for (let i = 0; i < count; i++) {
    const up = await call(W, 'serialProofs.upload', {
      mime: 'image/png',
      bytes,
      width: 64,
      height: 48,
    });
    photoIds.push(up.data.id);
  }
  const out = await call(W, 'serials.saveBatch', {
    rows: [
      {
        clientId: 'cid00000001-0000-4000-8000-000000000000',
        serial: 'SN1',
        itemId: 'i-a1',
        buId: 'bu-a',
        testDate: '2026-11-20',
        locationId: 'loc-sby',
        sample: false,
        note: '',
        stickers: [],
        proofPhotoIds: photoIds,
        qcForm: { versionId: form.versionId, answers: { a: 'x' }, verdict: 'pass', failNote: '' },
      },
    ],
  });
  await drain();
  return { serialId: out.data.results[0].id, photoIds };
}

const pdfJobs = () => rows("SELECT id, status FROM jobs WHERE kind = 'serial_qc_pdf'");

describe('serialProofs.restamp', () => {
  test('cap mengikuti data serial saat ini, berkas lama jadi riwayat, PDF dibangun ulang sekali', async () => {
    const { serialId, photoIds } = await savedSerial(2);
    const before = await Promise.all(photoIds.map((id) => findProof(env.DB, id)));
    expect(await pdfJobs()).toHaveLength(1);
    await env.DB.prepare("UPDATE items SET model = 'Tipe Benar' WHERE id = 'i-a1'").run();
    await env.DB.prepare("UPDATE serials SET location_id = 'loc-jkt' WHERE id = ?")
      .bind(serialId)
      .run();
    await env.DB.prepare("UPDATE business_units SET code = 'BARU' WHERE id = 'bu-a'").run();
    const oldSnapshot = JSON.parse(before[0]?.snapshotJson ?? '{}');

    const out = await call(ADMIN, 'serialProofs.restamp', { id: serialId });
    expect(out.data).toEqual({ count: 2 });
    // Selama antre foto tetap `done` dengan berkas lama, dan permintaan kedua tidak menumpuk job.
    expect((await findProof(env.DB, photoIds[0] as string))?.fileId).toBe(
      before[0]?.fileId as string,
    );
    expect((await call(ADMIN, 'serialProofs.restamp', { id: serialId })).data).toEqual({
      count: 0,
    });
    await drain();

    for (const [index, id] of photoIds.entries()) {
      const proof = await findProof(env.DB, id);
      expect(proof?.state).toBe('done');
      expect(proof?.fileId).not.toBe(before[index]?.fileId);
      const snapshot = JSON.parse(proof?.snapshotJson ?? '{}');
      expect(snapshot).toMatchObject({
        serial: 'SN1',
        model: 'Tipe Benar',
        buCode: 'BARU',
        locationName: 'Jakarta',
        savedAt: oldSnapshot.savedAt,
      });
      // Footer lama dipotong, bukan ditumpuk: tinggi = foto asli + satu footer.
      expect(proof?.height).toBe(1200 + snapshot.footer);
      const old = before[index]?.fileId as string;
      expect(
        await rows("SELECT id FROM files WHERE id = ? AND status = 'active'", old),
      ).toHaveLength(1);
      expect((await call(W, 'files.get', { id: old })).ok).toBe(true);
      expect((await call(SERIAL_USERS.svcB, 'files.get', { id: old })).error?.code).toBe(
        'NOT_FOUND',
      );
      expect((await call(ADMIN, 'serialProofs.get', { id })).ok).toBe(true);
    }
    const jobs = await pdfJobs();
    expect(jobs).toHaveLength(2);
    expect(jobs.every((job) => job.status === 'done')).toBe(true);
    expect(await env.PROOF_STORE?.totalBytes()).toBe(0);
    expect(
      await rows("SELECT id FROM audit_log WHERE action = 'serial.proof_restamp'"),
    ).toHaveLength(1);
  });

  test('dua kali diperbarui: semua versi tersimpan dan sumbernya selalu versi pertama', async () => {
    const { serialId, photoIds } = await savedSerial();
    const id = photoIds[0] as string;
    const files = [(await findProof(env.DB, id))?.fileId as string];
    for (const model of ['Tipe Dua', 'Tipe Tiga']) {
      await env.DB.prepare("UPDATE items SET model = ? WHERE id = 'i-a1'").bind(model).run();
      await call(ADMIN, 'serialProofs.restamp', { id: serialId });
      await drain();
      files.push((await findProof(env.DB, id))?.fileId as string);
    }
    expect(new Set(files).size).toBe(3);
    const proof = await findProof(env.DB, id);
    expect(proof?.height).toBe(1200 + JSON.parse(proof?.snapshotJson ?? '{}').footer);
    const detail = await call(W, 'serials.get', { id: serialId });
    const [photo] = detail.data.events.flatMap((event: Json) => event.proofPhotos);
    expect(photo.previous.map((version: Json) => version.fileId)).toEqual([files[1], files[0]]);
  });

  test('berkas versi pertama hilang: cap ulang memakai versi terbaru', async () => {
    const { serialId, photoIds } = await savedSerial();
    const id = photoIds[0] as string;
    const first = (await findProof(env.DB, id))?.fileId as string;
    for (const model of ['Tipe Dua', 'Tipe Tiga']) {
      await env.DB.prepare("UPDATE items SET model = ? WHERE id = 'i-a1'").bind(model).run();
      await call(ADMIN, 'serialProofs.restamp', { id: serialId });
      await drain();
      await env.DB.prepare('DELETE FROM files WHERE id = ?').bind(first).run();
    }
    const proof = await findProof(env.DB, id);
    const snapshot = JSON.parse(proof?.snapshotJson ?? '{}');
    expect(proof?.lastError).toBe('');
    expect(snapshot.model).toBe('Tipe Tiga');
    expect(proof?.height).toBe(1200 + snapshot.footer);
  });

  test('penyimpanan lokal: langkah terakhir yang terulang sesudah tersimpan bukan kegagalan', async () => {
    env.FILES_STORAGE_DEFAULT = 'local';
    const { serialId, photoIds } = await savedSerial();
    const id = photoIds[0] as string;
    await env.DB.prepare("UPDATE items SET model = 'Tipe Benar' WHERE id = 'i-a1'").run();
    await call(ADMIN, 'serialProofs.restamp', { id: serialId });
    const [job] = await rows(
      "SELECT id FROM jobs WHERE kind = 'serial_proof' AND JSON_VALUE(input, '$.restamp') IS NOT NULL",
    );
    await drain();
    const done = await findProof(env.DB, id);
    // Meniru proses mati sesudah penukaran berkas, sebelum job tercatat selesai.
    await env.DB.prepare(
      "UPDATE jobs SET status = 'queued', step = 2, lease_until = 0 WHERE id = ?",
    )
      .bind(job.id)
      .run();
    await drain();
    expect(await findProof(env.DB, id)).toMatchObject({ fileId: done?.fileId, lastError: '' });
    expect((await call(ADMIN, 'serialProofs.get', { id })).ok).toBe(true);
  });

  test('foto bercap lama (tanpa footer di snapshot) dipotong dengan rumus lama', async () => {
    const { serialId, photoIds } = await savedSerial();
    const id = photoIds[0] as string;
    const proof = await findProof(env.DB, id);
    const { footer: _footer, ...legacy } = JSON.parse(proof?.snapshotJson ?? '{}');
    await env.DB.prepare('UPDATE serial_proof_photos SET snapshot_json = ? WHERE id = ?')
      .bind(JSON.stringify(legacy), id)
      .run();
    await call(ADMIN, 'serialProofs.restamp', { id: serialId });
    await drain();
    const after = await findProof(env.DB, id);
    const photoHeight = (proof?.height ?? 0) - legacyFooterHeight(1600, legacy);
    expect(after?.height).toBe(photoHeight + JSON.parse(after?.snapshotJson ?? '{}').footer);
  });

  test('gagal: foto lama utuh dan tetap done, alasannya dicatat, coba lagi berhasil', async () => {
    const { serialId, photoIds } = await savedSerial();
    const id = photoIds[0] as string;
    const before = await findProof(env.DB, id);
    await env.DB.prepare("UPDATE items SET model = 'Tipe Benar' WHERE id = 'i-a1'").run();
    const upload = env.BRIDGE.uploadFile;
    env.BRIDGE.uploadFile = async () => {
      throw new Error('Drive mati');
    };
    await call(ADMIN, 'serialProofs.restamp', { id: serialId });
    await drain();
    const failed = await findProof(env.DB, id);
    expect(failed).toMatchObject({ state: 'done', fileId: before?.fileId });
    expect(failed?.lastError).not.toBe('');
    expect((await call(ADMIN, 'serialProofs.get', { id })).ok).toBe(true);
    expect(await env.PROOF_STORE?.totalBytes()).toBe(0);

    env.BRIDGE.uploadFile = upload;
    await call(ADMIN, 'serialProofs.restamp', { id: serialId });
    await drain();
    const after = await findProof(env.DB, id);
    expect(after?.fileId).not.toBe(before?.fileId);
    expect(after?.lastError).toBe('');
  });

  test('cap yang sudah mutakhir dilewati: berkas dan PDF tidak dibuat ulang', async () => {
    const { serialId, photoIds } = await savedSerial();
    const before = await findProof(env.DB, photoIds[0] as string);
    expect((await call(ADMIN, 'serialProofs.restamp', { id: serialId })).data).toEqual({
      count: 1,
    });
    await drain();
    const after = await findProof(env.DB, photoIds[0] as string);
    expect(after).toMatchObject({ state: 'done', fileId: before?.fileId, lastError: '' });
    expect(await pdfJobs()).toHaveLength(1);
  });

  test('cap bertata letak lama (teks sama) tetap dicap ulang', async () => {
    const { serialId, photoIds } = await savedSerial();
    const id = photoIds[0] as string;
    const before = await findProof(env.DB, id);
    const { layout: _layout, ...old } = JSON.parse(before?.snapshotJson ?? '{}');
    await env.DB.prepare('UPDATE serial_proof_photos SET snapshot_json = ? WHERE id = ?')
      .bind(JSON.stringify(old), id)
      .run();
    await call(ADMIN, 'serialProofs.restamp', { id: serialId });
    await drain();
    const after = await findProof(env.DB, id);
    expect(after?.fileId).not.toBe(before?.fileId);
    expect(JSON.parse(after?.snapshotJson ?? '{}').layout).toBe(STAMP_LAYOUT_VERSION);
  });

  test('dua permintaan serentak: hanya satu job per foto', async () => {
    const { serialId } = await savedSerial(2);
    const outs = await Promise.all([
      call(ADMIN, 'serialProofs.restamp', { id: serialId }),
      call(ADMIN, 'serialProofs.restamp', { id: serialId }),
    ]);
    expect(outs.map((out) => out.data.count).sort()).toEqual([0, 2]);
    const jobs = await rows(
      "SELECT id FROM jobs WHERE kind = 'serial_proof' AND JSON_VALUE(input, '$.restamp') IS NOT NULL",
    );
    expect(jobs).toHaveLength(2);
  });

  test('serial dihapus di tengah cap ulang: foto lama tetap terpasang, hasil baru dibuang', async () => {
    const { serialId, photoIds } = await savedSerial();
    const id = photoIds[0] as string;
    const before = await findProof(env.DB, id);
    await env.DB.prepare("UPDATE items SET model = 'Tipe Benar' WHERE id = 'i-a1'").run();
    const upload = env.BRIDGE.uploadFile.bind(env.BRIDGE);
    env.BRIDGE.uploadFile = async (...args) => {
      await env.DB.prepare(
        "UPDATE serials SET deleted_at = '2026-11-20T03:00:00.000Z' WHERE id = ?",
      )
        .bind(serialId)
        .run();
      return upload(...args);
    };
    await call(ADMIN, 'serialProofs.restamp', { id: serialId });
    await drain();
    expect(await findProof(env.DB, id)).toMatchObject({ state: 'done', fileId: before?.fileId });
    expect(await rows("SELECT id FROM files WHERE owner_type = 'serialproof'")).toHaveLength(1);
    expect(await env.PROOF_STORE?.totalBytes()).toBe(0);
  });

  test('hak: tanpa serial manage ditolak; tanpa foto selesai = CONFLICT', async () => {
    const { serialId } = await savedSerial(0);
    expect((await call(W, 'serialProofs.restamp', { id: serialId })).error?.code).toBe('FORBIDDEN');
    expect((await call(ADMIN, 'serialProofs.restamp', { id: serialId })).error?.code).toBe(
      'CONFLICT',
    );
    expect((await call(ADMIN, 'serialProofs.restamp', { id: 'tak-ada' })).error?.code).toBe(
      'NOT_FOUND',
    );
  });
});
