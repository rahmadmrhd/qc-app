import { beforeEach, describe, expect, test } from 'bun:test';
import { app } from '@server/app';
import { nowOf } from '@server/core/env';
import { createLocalFileStore } from '@server/core/file-store';
import { seedClBinaryFile, seedClFile } from '@server-test/countrylock-files';
import { settingsV2Json } from '@server-test/countrylock-settings';
import { brandIdOf, seedBrand } from '@server-test/item-fixtures';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import { publishClBundle, validatePublishClBundle } from './bundle-service';
import { saveClFile } from './files-service';
import { saveClFirmware, validateSaveClFirmware } from './firmware-service';
import { sha256Hex } from './hash';
import { DOWNLOAD_RATE_LIMIT, DOWNLOAD_RATE_WINDOW_MS } from './public-routes';
import { upgradeClTextFiles } from './text-upgrade';
import {
  finishClUpload,
  putClUploadChunk,
  startClUpload,
  validateChunkClUpload,
  validateFinishClUpload,
  validateStartClUpload,
} from './upload-service';
import { validateSaveClFile } from './validate';

const TOKEN = 't'.repeat(40);
const BASE = 'https://qc.test/api/desktop/countrylock';
const ACTOR = { email: 'admin@gmail.com' };
const SCRIPT = ':put {ipTarget}\n/file print file=/temp/os/boot.cfg';
const BINARY = Uint8Array.from({ length: 10 }, (_, index) => index * 7 + 3);

let env: TestEnv;

const get = (path: string, headers: Record<string, string> = {}, e: object = env) =>
  Promise.resolve(app.request(`${BASE}${path}`, { headers }, e));
const auth = { authorization: `Bearer ${TOKEN}` };

function settingsJson(): string {
  return settingsV2Json([{ brandId: brandIdOf('Mikrotik'), driver: 'mikrotik' }]);
}

async function readBytes(response: Response): Promise<Uint8Array> {
  return new Uint8Array(await response.arrayBuffer());
}

/** Bundel 1: settings.json, skrip teks, biner router (diunggah bertahap ke "Drive" palsu), satu firmware. */
async function publishBundle(): Promise<{ scriptSha: string; binarySha: string }> {
  await saveClFile(
    env,
    validateSaveClFile({ path: 'settings.json', role: 'settings', text: settingsJson() }),
    ACTOR,
  );
  await saveClFile(
    env,
    validateSaveClFile({ path: 'mikrotik/AC.rsc', role: 'script', text: SCRIPT }),
    ACTOR,
  );
  const binarySha = await sha256Hex(BINARY);
  const session = await startClUpload(
    env,
    validateStartClUpload({
      path: 'os/boot.cfg',
      role: 'router',
      size: BINARY.length,
      sha256: binarySha,
    }),
    ACTOR,
    { chunkBytes: 4 },
  );
  for (let index = 0; index * 4 < BINARY.length; index++) {
    await putClUploadChunk(
      env,
      validateChunkClUpload({
        id: session.uploadId,
        idx: String(index),
        bytes: BINARY.slice(index * 4, index * 4 + 4),
      }),
      ACTOR,
    );
  }
  await finishClUpload(env, validateFinishClUpload({ id: session.uploadId }), ACTOR);
  await saveClFirmware(
    env,
    validateSaveClFirmware({
      brandId: brandIdOf('Mikrotik'),
      code: 'AC',
      label: 'AC',
      scriptPath: 'mikrotik/AC.rsc',
      sort: 10,
    }),
    ACTOR,
  );
  await publishClBundle(env, validatePublishClBundle({ note: 'awal' }), ACTOR);
  return { scriptSha: await sha256Hex(SCRIPT), binarySha };
}

/** Skrip firmware ikut merujuk `path`, sehingga berkas itu masuk bundel (spek 2026-12-05 §5.8). */
async function referAlso(path: string): Promise<void> {
  await saveClFile(
    env,
    validateSaveClFile({
      path: 'mikrotik/AC.rsc',
      role: 'script',
      text: `${SCRIPT}\n/file print file=/temp/${path}`,
      baseSeq: 1,
    }),
    ACTOR,
  );
}

beforeEach(async () => {
  env = await createTestEnv();
  env.clock.set(Date.parse('2026-11-28T00:00:00.000Z'));
  env.DESKTOP_CATALOG_TOKEN = TOKEN;
  await seedBrand(env, 'Mikrotik');
});

describe('manifest publik', () => {
  test('belum ada bundel: 404 problem+json; ada bundel: manifest terbaru dengan ETag dan no-store', async () => {
    const empty = await get('/manifest', auth);
    expect(empty.status).toBe(404);
    expect(empty.headers.get('content-type')).toContain('application/problem+json');

    await publishBundle();
    const res = await get('/manifest', auth);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('content-type')).toContain('application/json');
    const manifest = (await res.json()) as {
      schema: number;
      number: number;
      computerHash: string;
      routerHash: string;
      files: { path: string; sha256: string; size: number }[];
      firmwares: { brandId: string; code: string; label: string; scriptPath: string | null }[];
    };
    expect(manifest.schema).toBe(2);
    expect(manifest.firmwares).toEqual([
      { brandId: brandIdOf('Mikrotik'), code: 'AC', label: 'AC', scriptPath: 'mikrotik/AC.rsc' },
    ]);
    expect(manifest.number).toBe(1);
    expect(manifest.computerHash).toMatch(/^[0-9a-f]{64}$/);
    expect(manifest.files.map((file) => file.path)).toEqual([
      'mikrotik/AC.rsc',
      'os/boot.cfg',
      'settings.json',
    ]);
    expect(manifest.firmwares.map((firmware) => firmware.code)).toEqual(['AC']);
    expect(res.headers.get('etag')).toBe(`"1-${manifest.computerHash.slice(0, 16)}"`);
  });

  test('If-None-Match yang sama = 304', async () => {
    await publishBundle();
    const first = await get('/manifest', auth);
    const etag = first.headers.get('etag') as string;
    const cached = await get('/manifest', { ...auth, 'if-none-match': etag });
    expect(cached.status).toBe(304);
    expect((await get('/manifest', { ...auth, 'if-none-match': '"lain"' })).status).toBe(200);
  });
});

describe('akses: token', () => {
  test('tanpa token terkonfigurasi atau token salah/hilang/berformat lain: 404 identik', async () => {
    await publishBundle();
    env.DESKTOP_CATALOG_TOKEN = undefined;
    expect((await get('/manifest', auth)).status).toBe(404);
    env.DESKTOP_CATALOG_TOKEN = TOKEN;
    const bodies = new Set<string>();
    for (const headers of [
      {} as Record<string, string>,
      { authorization: 'Bearer salah' },
      { authorization: `Basic ${TOKEN}` },
      { authorization: TOKEN },
      { authorization: `Bearer ${TOKEN}x` },
    ]) {
      for (const path of ['/manifest', `/files/${'a'.repeat(64)}`]) {
        const res = await get(path, headers);
        expect(res.status).toBe(404);
        const body = (await res.json()) as { requestId?: string; [k: string]: unknown };
        body.requestId = undefined;
        bodies.add(JSON.stringify(body));
      }
    }
    expect(bodies.size).toBe(1);
  });

  test('kegagalan berulang dari IP yang sama dibatasi (seperti katalog); permintaan sah tetap dilayani', async () => {
    await publishBundle();
    const withIp = { ...env, clientIp: '203.0.113.9' };
    for (let i = 0; i < 20; i++) expect((await get('/manifest', {}, withIp)).status).toBe(404);
    expect((await get('/manifest', {}, withIp)).status).toBe(429);
    expect((await get('/manifest', auth, withIp)).status).toBe(200);
    expect((await get('/manifest', {}, { ...env, clientIp: '203.0.113.10' })).status).toBe(404);
  });
});

describe('batas laju permintaan sah (600 per 10 menit per IP)', () => {
  const seedCount = (ip: string, count: number) =>
    env.DB.prepare('INSERT INTO rate_limits (`key`, count, window_start) VALUES (?, ?, ?)')
      .bind(`desktop-countrylock-ok:${ip}`, count, nowOf(env))
      .run();

  test('di bawah atau tepat di batas dilayani; di atas batas = 429 problem+json dengan Retry-After; IP lain tak terpengaruh', async () => {
    await publishBundle();
    const ip = '203.0.113.50';
    const withIp = { ...env, clientIp: ip };
    await seedCount(ip, DOWNLOAD_RATE_LIMIT - 1);
    expect((await get('/manifest', auth, withIp)).status).toBe(200); // permintaan ke-600
    const over = await get('/manifest', auth, withIp);
    expect(over.status).toBe(429);
    expect(over.headers.get('content-type')).toContain('application/problem+json');
    const retry = Number(over.headers.get('retry-after'));
    expect(retry).toBeGreaterThanOrEqual(1);
    expect(retry).toBeLessThanOrEqual(DOWNLOAD_RATE_WINDOW_MS / 1000);
    expect((await get(`/files/${'a'.repeat(64)}`, auth, withIp)).status).toBe(429);
    expect((await get('/manifest', auth, { ...env, clientIp: '203.0.113.51' })).status).toBe(200);
  });

  test('jendela baru setelah 10 menit melayani lagi; pembatas kegagalan dihitung terpisah', async () => {
    await publishBundle();
    const ip = '203.0.113.60';
    const withIp = { ...env, clientIp: ip };
    await seedCount(ip, DOWNLOAD_RATE_LIMIT + 5);
    expect((await get('/manifest', auth, withIp)).status).toBe(429);
    // Kegagalan tidak memakai kunci "-ok": tanpa token tetap 404 (belum 20 kegagalan) walau jatah sah habis.
    expect((await get('/manifest', {}, withIp)).status).toBe(404);
    env.clock.advance(DOWNLOAD_RATE_WINDOW_MS + 1000);
    expect((await get('/manifest', auth, withIp)).status).toBe(200);
  });
});

describe('berkas menurut sha256', () => {
  test('berkas teks dan biner terunduh persis, tanpa boleh disimpan cache, dengan Accept-Ranges', async () => {
    const { scriptSha, binarySha } = await publishBundle();
    const text = await get(`/files/${scriptSha}`, auth);
    expect(text.status).toBe(200);
    expect(text.headers.get('content-type')).toBe('application/octet-stream');
    expect(text.headers.get('accept-ranges')).toBe('bytes');
    expect(text.headers.get('cache-control')).toBe('no-store');
    expect(text.headers.get('referrer-policy')).toBe('no-referrer');
    expect(text.headers.get('x-content-type-options')).toBe('nosniff');
    expect(new TextDecoder().decode(await readBytes(text))).toBe(SCRIPT);

    const binary = await get(`/files/${binarySha}`, auth);
    expect(binary.status).toBe(200);
    expect(binary.headers.get('content-length')).toBe(String(BINARY.length));
    expect(await readBytes(binary)).toEqual(BINARY);
  });

  test('Range: 206 + Content-Range untuk teks dan biner; di luar ukuran atau tak sah = 416', async () => {
    const { scriptSha, binarySha } = await publishBundle();
    const textPart = await get(`/files/${scriptSha}`, { ...auth, range: 'bytes=0-1' });
    expect(textPart.status).toBe(206);
    expect(textPart.headers.get('content-range')).toBe(
      `bytes 0-1/${new TextEncoder().encode(SCRIPT).length}`,
    );
    expect(new TextDecoder().decode(await readBytes(textPart))).toBe(SCRIPT.slice(0, 2));

    const part = await get(`/files/${binarySha}`, { ...auth, range: 'bytes=0-1' });
    expect(part.status).toBe(206);
    expect(part.headers.get('content-range')).toBe(`bytes 0-1/${BINARY.length}`);
    expect(part.headers.get('content-length')).toBe('2');
    expect(await readBytes(part)).toEqual(BINARY.slice(0, 2));

    const tail = await get(`/files/${binarySha}`, { ...auth, range: 'bytes=8-' });
    expect(tail.status).toBe(206);
    expect(await readBytes(tail)).toEqual(BINARY.slice(8));
    const clamped = await get(`/files/${binarySha}`, { ...auth, range: 'bytes=8-999' });
    expect(clamped.headers.get('content-range')).toBe(`bytes 8-9/${BINARY.length}`);

    for (const range of [
      'bytes=999999-',
      'bytes=5-2',
      'bytes=-0',
      'bytes=0-1,4-5',
      'items=0-1',
      'bytes=a-b',
    ]) {
      const bad = await get(`/files/${binarySha}`, { ...auth, range });
      expect(bad.status, range).toBe(416);
      expect(bad.headers.get('content-range')).toBe(`bytes */${BINARY.length}`);
      expect(bad.headers.get('cache-control')).toBe('no-store');
    }
  });

  test('Range akhiran bytes=-N = N byte terakhir (dijepit ke ukuran), untuk teks dan biner', async () => {
    const { scriptSha, binarySha } = await publishBundle();
    const last = await get(`/files/${binarySha}`, { ...auth, range: 'bytes=-3' });
    expect(last.status).toBe(206);
    expect(last.headers.get('content-range')).toBe(
      `bytes ${BINARY.length - 3}-${BINARY.length - 1}/${BINARY.length}`,
    );
    expect(await readBytes(last)).toEqual(BINARY.slice(-3));
    const all = await get(`/files/${binarySha}`, { ...auth, range: 'bytes=-999' });
    expect(all.headers.get('content-range')).toBe(`bytes 0-${BINARY.length - 1}/${BINARY.length}`);
    const textBytes = new TextEncoder().encode(SCRIPT);
    const textLast = await get(`/files/${scriptSha}`, { ...auth, range: 'bytes=-2' });
    expect(textLast.status).toBe(206);
    expect(await readBytes(textLast)).toEqual(textBytes.slice(-2));
  });

  test('sha256 tak dirujuk bundel, bukan 64 heksa, atau huruf besar: 404 yang sama', async () => {
    await publishBundle();
    const unknown = await get(`/files/${'a'.repeat(64)}`, auth);
    expect(unknown.status).toBe(404);
    const bodies = new Set<string>();
    for (const sha of ['a'.repeat(64), 'zz', 'A'.repeat(64), 'a'.repeat(63)]) {
      const res = await get(`/files/${sha}`, auth);
      expect(res.status).toBe(404);
      const body = (await res.json()) as { requestId?: string; [k: string]: unknown };
      body.requestId = undefined;
      bodies.add(JSON.stringify(body));
    }
    expect(bodies.size).toBe(1);
  });

  test('teks bundel terbit tetap terunduh setelah jalur berkasnya berubah', async () => {
    const { scriptSha } = await publishBundle();
    await env.DB.prepare('UPDATE cl_files SET path = ?, path_key = ? WHERE path = ?')
      .bind('mikrotik/lain.rsc', 'mikrotik/lain.rsc', 'mikrotik/AC.rsc')
      .run();
    const res = await get(`/files/${scriptSha}`, auth);
    expect(res.status).toBe(200);
    expect(new TextDecoder().decode(await readBytes(res))).toBe(SCRIPT);
  });

  test('berkas router teks hasil unggahan (BOM, CRLF, tanpa baris akhir) terunduh sama persis byte demi byte', async () => {
    await publishBundle();
    const bytes = new TextEncoder().encode('\uFEFFa=1\r\nnama=é\r\nakhir');
    const sha256 = await sha256Hex(bytes);
    const session = await startClUpload(
      env,
      validateStartClUpload({ path: 'os/M.cfg', role: 'router', size: bytes.length, sha256 }),
      ACTOR,
    );
    await putClUploadChunk(
      env,
      validateChunkClUpload({ id: session.uploadId, idx: '0', bytes }),
      ACTOR,
    );
    const file = await finishClUpload(env, validateFinishClUpload({ id: session.uploadId }), ACTOR);
    expect(file).toMatchObject({ kind: 'text', sha256 });
    await referAlso('os/M.cfg');
    await publishClBundle(env, validatePublishClBundle({ note: 'cfg' }), ACTOR);
    const res = await get(`/files/${sha256}`, auth);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-length')).toBe(String(bytes.length));
    expect(await readBytes(res)).toEqual(bytes);
  });

  test('biner lama yang diubah menjadi teks: bundel terbit tak berubah dan tetap terunduh sama persis', async () => {
    await publishBundle();
    const bytes = new TextEncoder().encode('\uFEFFlama=1\r\n');
    await seedClBinaryFile(env, { path: 'os/lama.cfg', revisions: [bytes] });
    await referAlso('os/lama.cfg');
    await publishClBundle(env, validatePublishClBundle({ note: 'lama' }), ACTOR);
    const manifest = await (await get('/manifest', auth)).text();
    expect(await upgradeClTextFiles(env)).toEqual({ converted: 1 });
    expect(await (await get('/manifest', auth)).text()).toBe(manifest);
    const res = await get(`/files/${await sha256Hex(bytes)}`, auth);
    expect(res.status).toBe(200);
    expect(await readBytes(res)).toEqual(bytes);
  });

  test('berkas dari bundel lama tetap terunduh walau draf sudah berubah', async () => {
    const { scriptSha } = await publishBundle();
    await saveClFile(
      env,
      validateSaveClFile({
        path: 'mikrotik/AC.rsc',
        role: 'script',
        text: `${SCRIPT}\n:put baru`,
        baseSeq: 1,
      }),
      ACTOR,
    );
    await publishClBundle(env, validatePublishClBundle({ note: 'dua' }), ACTOR);
    const old = await get(`/files/${scriptSha}`, auth);
    expect(old.status).toBe(200);
    expect(new TextDecoder().decode(await readBytes(old))).toBe(SCRIPT);
  });
});

describe('berkas lama yang kini terlarang (spek 2026-12-04 §7.8)', () => {
  test('tidak menghalangi Terbitkan dan tetap terunduh', async () => {
    await publishBundle();
    await seedClFile(env, { path: 'hotspot/logo.png', role: 'router', text: 'lama' });
    await referAlso('hotspot/logo.png');
    await publishClBundle(env, validatePublishClBundle({ note: 'dengan logo' }), ACTOR);
    expect(await (await get('/manifest', auth)).text()).toContain('hotspot/logo.png');
    const res = await get(`/files/${await sha256Hex('lama')}`, auth);
    expect(res.status).toBe(200);
    expect(new TextDecoder().decode(await readBytes(res))).toBe('lama');
  });
});

describe('penyimpanan lokal (FILES_STORAGE_DEFAULT=local)', () => {
  beforeEach(() => {
    env.FILES_STORAGE_DEFAULT = 'local';
  });

  test('biner terunduh persis dan Range 206/416 dari disk; tanpa berkas atau unggahan di Drive', async () => {
    const { binarySha } = await publishBundle();
    expect(env.BRIDGE.calls.some((call) => call.action === 'uploadFile')).toBe(false);
    const row = await env.DB.prepare('SELECT drive_file_id, storage FROM cl_blobs WHERE sha256 = ?')
      .bind(binarySha)
      .first<{ drive_file_id: string; storage: string }>();
    expect(row).toMatchObject({ drive_file_id: '', storage: 'local' });

    const full = await get(`/files/${binarySha}`, auth);
    expect(full.status).toBe(200);
    expect(full.headers.get('content-length')).toBe(String(BINARY.length));
    expect(await readBytes(full)).toEqual(BINARY);

    const part = await get(`/files/${binarySha}`, { ...auth, range: 'bytes=2-4' });
    expect(part.status).toBe(206);
    expect(part.headers.get('content-range')).toBe(`bytes 2-4/${BINARY.length}`);
    expect(part.headers.get('content-length')).toBe('3');
    expect(await readBytes(part)).toEqual(BINARY.slice(2, 5));

    const clamped = await get(`/files/${binarySha}`, { ...auth, range: 'bytes=8-999' });
    expect(clamped.headers.get('content-range')).toBe(`bytes 8-9/${BINARY.length}`);
    expect(await readBytes(clamped)).toEqual(BINARY.slice(8));

    const bad = await get(`/files/${binarySha}`, { ...auth, range: 'bytes=999999-' });
    expect(bad.status).toBe(416);
  });

  test('404 seragam: tanpa token, blob tak tercatat, dan berkas lokal hilang dari disk', async () => {
    const { binarySha } = await publishBundle();
    expect((await get(`/files/${binarySha}`)).status).toBe(404);
    expect((await get(`/files/${'f'.repeat(64)}`, auth)).status).toBe(404);
    await createLocalFileStore(env.FILES_DIR as string).delete(binarySha);
    const missing = await get(`/files/${binarySha}`, auth);
    expect(missing.status).toBe(404);
    const strip = async (response: Response) => {
      const { requestId: _id, ...rest } = (await response.json()) as Record<string, unknown>;
      return rest;
    };
    expect(await strip(missing)).toEqual(await strip(await get(`/files/${'f'.repeat(64)}`, auth)));
  });
});
