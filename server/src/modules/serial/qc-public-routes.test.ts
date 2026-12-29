import { beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { app } from '@server/app';
import { newId } from '@server/core/id';
import { serveStatic } from '@server/http/static';
import { runPendingJobs } from '@server/jobs/runner';
import { loadUserContext } from '@server/modules/access/context';
import { insertFileStmt } from '@server/modules/files/repo';
import { ensureDriveFolder } from '@server/modules/files/service';
import { saveQcForm } from '@server/modules/qcform/service';
import { restCall } from '@server-test/rest-call';
import { SERIAL_USERS, seedSerialWorld } from '@server-test/serial-fixtures';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import type { QcFormField } from '@shared/qc-form';
import { encodePngRgba } from './proof/png';
import { loadBuLogoForPdf } from './qc-pdf/store';

// Halaman publik hasil Form QC (`/api/public/qc-results/:token[/files/:fileId]`; rancangan 2026-12-17 §5.7).

setDefaultTimeout(60_000);

// biome-ignore lint/suspicious/noExplicitAny: bentuk data respons beragam, diperiksa per tes
type Json = any;

let env: TestEnv;
const W = SERIAL_USERS.writer;
const IP = '203.0.113.9';
const NOW = '2026-11-14T03:00:00.000Z';

let counter = 0;
const cid = () => `cid${String(++counter).padStart(8, '0')}-0000-4000-8000-000000000000`;

function field(key: string, extra: Partial<QcFormField> = {}): QcFormField {
  return {
    key,
    type: 'text',
    label: key,
    help: '',
    required: false,
    unit: '',
    options: [],
    ...extra,
  };
}

async function rows(sql: string, ...binds: unknown[]): Promise<Json[]> {
  return (
    await env.DB.prepare(sql)
      .bind(...binds)
      .all<Json>()
  ).results;
}

async function saveResult(serial = 'QC1', extra: Record<string, unknown> = {}): Promise<Json> {
  const admin = await loadUserContext(env, 'admin@gmail.com');
  if (!admin) throw new Error('admin tidak termuat');
  const form = await saveQcForm(
    env,
    {
      name: `Form ${serial}`,
      description: '',
      fields: [
        field('a', { required: true, label: 'Catatan visual' }),
        field('s', { type: 'select', label: 'Pilihan', options: ['x', 'y'] }),
      ],
      itemIds: ['i-a1'],
    },
    admin,
  );
  const out = (await restCall(env, W, 'serials.saveBatch', {
    rows: [
      {
        clientId: cid(),
        serial,
        itemId: 'i-a1',
        buId: 'bu-a',
        testDate: '2026-11-01',
        locationId: 'loc-sby',
        sample: false,
        note: '',
        stickers: [],
        qcForm: {
          versionId: form.versionId,
          answers: { a: 'baik' },
          verdict: 'pass',
          failNote: '',
        },
        ...extra,
      },
    ],
  })) as Json;
  expect(out.data.results[0].result).toBe('created');
  return (
    await rows('SELECT * FROM serial_qc_results WHERE serial_id = ?', out.data.results[0].id)
  )[0];
}

async function addDonePhoto(result: Json, id = newId()): Promise<string> {
  const rgba = new Uint8Array(16 * 16 * 4).fill(200);
  const webp = await new Bun.Image(await encodePngRgba({ width: 16, height: 16, rgba }))
    .webp()
    .bytes();
  const folder = await ensureDriveFolder(env);
  const uploaded = await env.BRIDGE.uploadFile(folder, `proof-${id}.webp`, 'image/webp', webp);
  const fileId = newId();
  await insertFileStmt(env.DB, {
    id: fileId,
    driveId: uploaded.id,
    storage: 'drive',
    mime: 'image/webp',
    size: webp.length,
    width: 16,
    height: 16,
    ownerType: 'serialproof',
    ownerId: result.serial_id,
    createdAt: NOW,
    createdBy: W,
    status: 'active',
  }).run();
  await env.DB.prepare(
    "INSERT INTO serial_proof_photos (id, serial_id, event_id, state, created_by, created_at, updated_at, file_id, mime) VALUES (?, ?, ?, 'done', ?, ?, ?, ?, 'image/webp')",
  )
    .bind(id, result.serial_id, result.event_id, W, NOW, NOW, fileId)
    .run();
  return fileId;
}

async function fetchPublic(path: string, ip = IP): Promise<Response> {
  return app.request(`https://qc.test/api/public${path}`, {}, { ...env, clientIp: ip });
}
const page = (token: string, ip?: string) => fetchPublic(`/qc-results/${token}`, ip);
const photo = (token: string, fileId: string, ip?: string) =>
  fetchPublic(`/qc-results/${token}/files/${fileId}`, ip);
const pdf = (token: string, ip?: string) => fetchPublic(`/qc-results/${token}/pdf`, ip);

const problemShape = async (response: Response) => {
  const body = (await response.json()) as Json;
  return {
    status: response.status,
    type: body.type,
    title: body.title,
    detail: body.detail,
    code: body.code,
  };
};

function expectSecurityHeaders(response: Response): void {
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(response.headers.get('referrer-policy')).toBe('no-referrer');
  expect(response.headers.get('x-robots-tag')).toBe('noindex');
}

const randomToken = () =>
  Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64url');

beforeEach(async () => {
  env = await createTestEnv();
  env.clock.set(Date.parse(NOW));
  await seedSerialWorld(env);
  await env.DB.prepare("UPDATE users SET name = 'Wati Pencatat' WHERE email = ?").bind(W).run();
});

describe('GET /api/public/qc-results/:token/logo', () => {
  test('hanya logo BU milik hasil token: tanpa logo 404 dan hasLogo false; dengan logo PNG ber-header aman', async () => {
    const result = await saveResult();
    const logo = () => fetchPublic(`/qc-results/${result.public_token}/logo`);
    expect((await logo()).status).toBe(404);
    expect(((await (await page(result.public_token)).json()) as Json).hasLogo).toBe(false);

    const fileId = await addDonePhoto(result);
    await env.DB.prepare("UPDATE business_units SET logo_file_id = ? WHERE id = 'bu-a'")
      .bind(fileId)
      .run();
    expect(((await (await page(result.public_token)).json()) as Json).hasLogo).toBe(true);
    const response = await logo();
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/png');
    expectSecurityHeaders(response);
    // Permintaan berikutnya memakai olahan yang sama (tanpa decode ulang).
    const first = await loadBuLogoForPdf(env, 'bu-a');
    expect((await loadBuLogoForPdf(env, 'bu-a'))?.bytes).toBe(first?.bytes as Uint8Array);
    expect((await fetchPublic(`/qc-results/${randomToken()}/logo`)).status).toBe(404);
  });
});

describe('GET /api/public/qc-results/:token', () => {
  test('token sah tanpa sesi: 200 DTO daftar putih tanpa stok, surel, atau id internal', async () => {
    const result = await saveResult();
    await env.DB.prepare(
      "INSERT INTO sticker_stock (sticker_id, location_id, qty, updated_at) VALUES ('s1', 'loc-sby', 77, '')",
    ).run();
    const response = await page(result.public_token);
    expect(response.status).toBe(200);
    expectSecurityHeaders(response);
    const text = await response.text();
    const body = JSON.parse(text) as Json;
    expect(Object.keys(body).sort()).toEqual([
      'answers',
      'buLabel',
      'fields',
      'formName',
      'hasLogo',
      'itemLabel',
      'locationLabel',
      'pdfAvailable',
      'photos',
      'resultId',
      'serials',
      'testDate',
      'verdict',
    ]);
    expect(body).toMatchObject({
      resultId: result.id,
      formName: 'Form QC1',
      verdict: 'pass',
      serials: ['QC1'],
      itemLabel: 'Merk Alfa',
      buLabel: 'A - A',
      locationLabel: 'Surabaya',
      testDate: '2026-11-01',
      answers: { a: 'baik' },
      photos: [],
      pdfAvailable: false,
    });
    expect(body.fields).toHaveLength(2);
    expect(body.fields[0]).toMatchObject({ label: 'Catatan visual', required: true });
    // `resultId` sengaja ada (untuk pemegang tautan yang login); id internal lain dan token tidak boleh bocor.
    for (const secret of [W, result.serial_id, result.event_id, result.public_token]) {
      expect(text).not.toContain(secret);
    }
    expect(text).not.toMatch(/stock|stok|qty|email|createdBy|pdfFileId|pdfUrl/i);

    // Setelah PDF selesai dibuat: `pdfAvailable` true, id berkas internal tetap tak bocor.
    await runPendingJobs(env);
    const [fresh] = await rows('SELECT pdf_file_id FROM serial_qc_results WHERE id = ?', result.id);
    const readyText = await (await page(result.public_token)).text();
    const readyBody = JSON.parse(readyText) as Json;
    expect(readyBody.pdfAvailable).toBe(true);
    expect(readyText).not.toContain(fresh.pdf_file_id);
  });

  test('verdict fail memuat failNote; teks dibersihkan dari karakter kontrol dan pengatur arah; markup tetap teks', async () => {
    const ok = await saveResult('QC3');
    await env.DB.prepare(
      "UPDATE serial_qc_results SET verdict = 'fail', fail_note = ?, answers_json = ? WHERE id = ?",
    )
      .bind(
        'retak\u202e <script>alert(1)</script>\u0007 &amp;\nbaris dua',
        JSON.stringify({ a: 'bagus\u202e\u0000 <b>x</b>', s: ['x\u2028y'] }),
        ok.id,
      )
      .run();
    const response = await page(ok.public_token);
    expect(response.status).toBe(200);
    const body = (await response.json()) as Json;
    expect(body.verdict).toBe('fail');
    expect(body.failNote).toBe('retak <script>alert(1)</script> &amp;\nbaris dua');
    expect(body.answers).toEqual({ a: 'bagus <b>x</b>', s: ['xy'] });
    const flat = JSON.stringify(body);
    for (const bad of [
      '\u202e',
      '\u2028',
      '\u0007',
      '\u0000',
      '\\u202e',
      '\\u2028',
      '\\u0007',
      '\\u0000',
    ]) {
      expect(flat).not.toContain(bad);
    }
    expect(response.headers.get('content-type')).toContain('application/json');
  });

  test('S7: label BU hasil lama pada halaman publik tetap BU pada waktu kejadian setelah serial pindah BU', async () => {
    await env.DB.prepare("UPDATE business_units SET name = 'Alfa' WHERE id = 'bu-a'").run();
    await env.DB.prepare("UPDATE business_units SET name = 'Beta' WHERE id = 'bu-b'").run();
    const first = await saveResult('QC-HIST-BU');
    env.clock.advance(5000);
    const moved = (await restCall(env, SERIAL_USERS.both, 'serials.saveBatch', {
      rows: [
        {
          clientId: cid(),
          serial: 'QC-HIST-BU',
          itemId: 'i-a1',
          buId: 'bu-b',
          testDate: '2026-11-12',
          locationId: 'loc-sby',
          sample: false,
          note: '',
          stickers: [],
          qcForm: {
            versionId: first.version_id,
            answers: { a: 'pindah' },
            verdict: 'pass',
            failNote: '',
          },
        },
      ],
    })) as Json;
    expect(moved.data.results[0].result).toBe('rechecked');
    const res = await page(first.public_token);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Json;
    expect(body.buLabel).toBe('A - Alfa');
    expect(body.buMove).toBeUndefined();

    // F1: hasil cek ulang yang memindahkan BU membawa `buMove` (asal -> tujuan) di samping `buLabel` tujuan.
    const movedResults = await rows(
      'SELECT * FROM serial_qc_results WHERE serial_id = ? ORDER BY created_at ASC, id ASC',
      first.serial_id,
    );
    expect(movedResults).toHaveLength(2);
    const movedRes = await page(movedResults[1].public_token);
    expect(movedRes.status).toBe(200);
    const movedBody = (await movedRes.json()) as Json;
    expect(movedBody.buLabel).toBe('B - Beta');
    expect(movedBody.buMove).toEqual({ from: 'A - Alfa', to: 'B - Beta' });
  });

  test('S8: jawaban DB dengan kunci prototype (__proto__/toString) & nilai bukan string tidak menimbulkan error atau bocor', async () => {
    const result = await saveResult('QC-PROTO');
    await env.DB.prepare('UPDATE serial_qc_results SET answers_json = ? WHERE id = ?')
      .bind(
        '{"__proto__":{"polluted":true},"constructor":"c","toString":"x","num":123,"a":"tetap-baik"}',
        result.id,
      )
      .run();
    const res = await page(result.public_token);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Json;
    expect(body.answers).toEqual({ a: 'tetap-baik' });
  });

  test('unit pair: kedua SN tampil', async () => {
    await env.DB.prepare("UPDATE items SET serial_count = 2 WHERE id = 'i-a1'").run();
    const result = await saveResult('QC4', { serial2: 'QC4B' });
    const body = (await (await page(result.public_token)).json()) as Json;
    expect(body.serials).toEqual(['QC4', 'QC4B']);
  });

  test('hasil tetap terbaca walau Tipe dilepas dari form atau form dihapus', async () => {
    const result = await saveResult();
    await env.DB.prepare("UPDATE items SET qc_form_id = NULL WHERE id = 'i-a1'").run();
    await env.DB.prepare("UPDATE qc_forms SET deleted_at = ?, deleted_by = 'x' WHERE id = ?")
      .bind(NOW, result.form_id)
      .run();
    const response = await page(result.public_token);
    expect(response.status).toBe(200);
    expect(((await response.json()) as Json).formName).toBe('Form QC1');
  });

  test('semua penolakan = 404 problem+json IDENTIK: acak, cacat, dicabut, hasil terhapus, serial terhapus', async () => {
    const live = await saveResult('QC5');
    const revoked = await saveResult('QC6');
    await env.DB.prepare('UPDATE serial_qc_results SET revoked_at = ? WHERE id = ?')
      .bind(NOW, revoked.id)
      .run();
    const deleted = await saveResult('QC7');
    await env.DB.prepare('UPDATE serial_qc_results SET deleted_at = ? WHERE id = ?')
      .bind(NOW, deleted.id)
      .run();
    const serialGone = await saveResult('QC8');
    await env.DB.prepare('UPDATE serials SET deleted_at = ? WHERE id = ?')
      .bind(NOW, serialGone.serial_id)
      .run();
    expect((await page(live.public_token)).status).toBe(200);
    const tokens = [
      randomToken(),
      'abc',
      `${live.public_token}x`, // 23 karakter
      live.public_token.slice(0, 21),
      `${live.public_token.slice(0, 21)}.`,
      "' OR 1=1 --xxxxxxxxxxxxxxxxx",
      '%00%00%00%00%00%00%00%00%00%00%00%00',
      'a'.repeat(5000),
      revoked.public_token,
      deleted.public_token,
      serialGone.public_token,
    ];
    const shapes: Json[] = [];
    for (const [index, token] of tokens.entries()) {
      const response = await page(token, `198.51.100.${index + 1}`);
      expect(response.status).toBe(404);
      expect(response.headers.get('content-type')).toContain('application/problem+json');
      expectSecurityHeaders(response);
      shapes.push(await problemShape(response));
    }
    for (const shape of shapes) expect(shape).toEqual(shapes[0]);
    expect(shapes[0].code).toBe('NOT_FOUND');
  });

  test('21 kegagalan beruntun per IP dibatasi (429); tautan sah tidak pernah diblokir; IP lain tak terpengaruh', async () => {
    const result = await saveResult();
    for (let i = 0; i < 20; i++) expect((await page(randomToken())).status).toBe(404);
    const blocked = await page(randomToken());
    expect(blocked.status).toBe(429);
    expectSecurityHeaders(blocked);
    // Tautan sah tetap 200 walau IP sedang dibatasi; token cacat dari IP yang sama tetap dibatasi.
    expect((await page(result.public_token)).status).toBe(200);
    expect((await page('abc')).status).toBe(429);
    expect((await page(randomToken(), '198.51.100.77')).status).toBe(404);
    const [limit] = await rows(
      "SELECT `key`, count FROM rate_limits WHERE `key` LIKE 'qc-result:%' ORDER BY count DESC",
    );
    expect(limit.key).toBe(`qc-result:${IP}`);
    expect(Number(limit.count)).toBeGreaterThanOrEqual(20);
    // Jendela 10 menit berlalu: pembatas longgar kembali.
    env.clock.advance(11 * 60_000);
    expect((await page(randomToken())).status).toBe(404);
  });

  test('token tidak dicatat ke log server', async () => {
    const result = await saveResult();
    const logged: string[] = [];
    const names = ['log', 'error', 'warn', 'info'] as const;
    const originals = {
      log: console.log,
      error: console.error,
      warn: console.warn,
      info: console.info,
    };
    for (const name of names) {
      console[name] = (...args: unknown[]) => {
        logged.push(args.map(String).join(' '));
      };
    }
    try {
      await page(result.public_token);
      await page(randomToken());
      await photo(result.public_token, 'tidak-ada');
      await pdf(result.public_token);
      await pdf(randomToken());
    } finally {
      for (const name of names) console[name] = originals[name];
    }
    expect(logged.join('\n')).not.toContain(result.public_token);
  });
});

describe('GET /api/public/qc-results/:token/files/:fileId', () => {
  test('hanya foto bukti milik hasil itu: inline, tipe gambar, header aman', async () => {
    const first = await saveResult('QC1');
    const second = await saveResult('QC2');
    const mine = await addDonePhoto(first);
    const other = await addDonePhoto(second);
    // Foto yang belum selesai tak ikut tampil dan tak dapat diambil.
    await env.DB.prepare(
      "INSERT INTO serial_proof_photos (id, serial_id, event_id, state, created_by, created_at, updated_at) VALUES ('ph-wait', ?, ?, 'processing', ?, ?, ?)",
    )
      .bind(first.serial_id, first.event_id, W, NOW, NOW)
      .run();
    const dto = (await (await page(first.public_token)).json()) as Json;
    expect(dto.photos).toEqual([{ id: mine, label: 'Foto 1' }]);

    const ok = await photo(first.public_token, mine);
    expect(ok.status).toBe(200);
    expect(ok.headers.get('content-type')).toBe('image/webp');
    expect(ok.headers.get('content-disposition')).toBe('inline');
    expect(ok.headers.get('x-content-type-options')).toBe('nosniff');
    expectSecurityHeaders(ok);
    const meta = await new Bun.Image(new Uint8Array(await ok.arrayBuffer())).metadata();
    expect(meta.width).toBe(16);

    const wrong = await photo(first.public_token, other);
    const unknown = await photo(first.public_token, 'tidak-ada');
    const longId = await photo(first.public_token, 'x'.repeat(300));
    expect(wrong.status).toBe(404);
    const shapes: Json[] = [
      await problemShape(wrong),
      await problemShape(unknown),
      await problemShape(longId),
    ];
    for (const shape of shapes) expect(shape).toEqual(shapes[0]);
    // Token salah / dicabut tidak membuka foto.
    expect((await photo(randomToken(), mine)).status).toBe(404);
    await env.DB.prepare('UPDATE serial_qc_results SET revoked_at = ? WHERE id = ?')
      .bind(NOW, first.id)
      .run();
    expect((await photo(first.public_token, mine)).status).toBe(404);
  });

  test('foto sah yang hilang dari Drive = 404 tanpa menghitung kegagalan pembatas', async () => {
    const result = await saveResult();
    const fileId = await addDonePhoto(result);
    const [file] = await rows('SELECT drive_id FROM files WHERE id = ?', fileId);
    env.BRIDGE.state.files.delete(file.drive_id);
    for (let i = 0; i < 25; i++)
      expect((await photo(result.public_token, fileId)).status).toBe(404);
    expect((await page(result.public_token)).status).toBe(200);
    expect(await rows("SELECT 1 FROM rate_limits WHERE `key` LIKE 'qc-result:%'")).toHaveLength(0);
  });
});

describe('GET /api/public/qc-results/:token/pdf', () => {
  test('PDF ready: 200 application/pdf, attachment qc-<SN>.pdf dibersihkan, header aman', async () => {
    const result = await saveResult('SN 01/A');
    await runPendingJobs(env);
    const response = await pdf(result.public_token);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/pdf');
    expect(response.headers.get('content-disposition')).toBe(
      'attachment; filename="qc-SN_01_A.pdf"',
    );
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expectSecurityHeaders(response);
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe('%PDF-');
  });

  test('PDF belum siap (pending/failed) = 404 seragam dan tidak menambah pembatas laju', async () => {
    const result = await saveResult('QC-PEND');
    const pendingRes = await pdf(result.public_token);
    expect(pendingRes.status).toBe(404);
    expectSecurityHeaders(pendingRes);
    const pendingShape = await problemShape(pendingRes);

    await env.DB.prepare("UPDATE serial_qc_results SET pdf_state = 'failed' WHERE id = ?")
      .bind(result.id)
      .run();
    const failedRes = await pdf(result.public_token);
    expect(failedRes.status).toBe(404);
    expectSecurityHeaders(failedRes);
    const failedShape = await problemShape(failedRes);

    const unknownRes = await pdf(randomToken(), '198.51.100.40');
    expect(unknownRes.status).toBe(404);
    const unknownShape = await problemShape(unknownRes);

    expect(pendingShape).toEqual(unknownShape);
    expect(failedShape).toEqual(unknownShape);
    expect(await rows('SELECT 1 FROM rate_limits WHERE `key` = ?', `qc-result:${IP}`)).toHaveLength(
      0,
    );
  });

  test('PDF lama tetap tersedia (pdfAvailable true dan /pdf 200) walau pdf_state kembali pending atau failed', async () => {
    const result = await saveResult('QC-KEEP-PUB');
    await runPendingJobs(env);
    for (const state of ['pending', 'failed'] as const) {
      await env.DB.prepare('UPDATE serial_qc_results SET pdf_state = ? WHERE id = ?')
        .bind(state, result.id)
        .run();
      const dto = (await (await page(result.public_token)).json()) as Json;
      expect(dto.pdfAvailable).toBe(true);
      const res = await pdf(result.public_token);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('application/pdf');
    }
  });

  test('token salah/cacat/dicabut/terhapus = 404 seragam dan ikut batas laju; berkas asing/hilang = 404 tanpa batas laju', async () => {
    const first = await saveResult('QC-P1');
    const second = await saveResult('QC-P2');
    await runPendingJobs(env);

    // Berkas milik hasil lain ditolak 404 tanpa batas laju.
    const [other] = await rows('SELECT pdf_file_id FROM serial_qc_results WHERE id = ?', second.id);
    await env.DB.prepare('UPDATE serial_qc_results SET pdf_file_id = ? WHERE id = ?')
      .bind(other.pdf_file_id, first.id)
      .run();
    expect((await pdf(first.public_token)).status).toBe(404);
    expect(await rows('SELECT 1 FROM rate_limits WHERE `key` = ?', `qc-result:${IP}`)).toHaveLength(
      0,
    );

    // Dicabut / hasil terhapus / serial terhapus -> 404 seragam.
    await env.DB.prepare('UPDATE serial_qc_results SET revoked_at = ? WHERE id = ?')
      .bind(NOW, second.id)
      .run();
    const revokedRes = await pdf(second.public_token, '198.51.100.41');
    expect(revokedRes.status).toBe(404);
    expectSecurityHeaders(revokedRes);
    const badRes = await pdf('abc', '198.51.100.42');
    expect(await problemShape(revokedRes)).toEqual(await problemShape(badRes));

    // 20 kegagalan -> ke-21 dibatasi 429; tautan sah yang siap tetap 200.
    const live = await saveResult('QC-P3');
    await runPendingJobs(env);
    for (let i = 0; i < 20; i++)
      expect((await pdf(randomToken(), '198.51.100.55')).status).toBe(404);
    const blocked = await pdf(randomToken(), '198.51.100.55');
    expect(blocked.status).toBe(429);
    expectSecurityHeaders(blocked);
    expect((await pdf(live.public_token, '198.51.100.55')).status).toBe(200);
  });
});

describe('cangkang klien /hasil-qc/', () => {
  test('/hasil-qc/<token> dijawab index.html (noindex); berkas bertitik di luar awalan tetap 404', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'qc-static-'));
    mkdirSync(join(dir, 'assets'));
    writeFileSync(join(dir, 'index.html'), '<html></html>');
    const shell = serveStatic(dir, 'GET', '/hasil-qc/Ab_dEfGh-jKlMnOpQrSt.v');
    expect(shell?.status).toBe(200);
    expect(shell?.headers.get('x-robots-tag')).toBe('noindex');
    expect(serveStatic(dir, 'GET', '/hasil-qcx/a.b')?.status).toBe(404);
    expect(serveStatic(dir, 'GET', '/foo/hasil-qc/a.b')?.status).toBe(404);
  });
});
