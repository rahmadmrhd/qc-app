import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { app } from '@server/app';
import { signDesktopToken, signSessionToken } from '@server/core/session';
import { seedRole, seedUser } from '@server-test/access-fixtures';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import { OCR_LINK_CODE_RE, OCR_LINK_PROOF_HEADER, type OcrSnapshot } from '@shared/ocr-link';
import {
  activeOcrStreamCount,
  closeAllOcrLinkStreams,
  resetOcrLinkState,
  revalidateOcrLinkStreams,
} from './hub';

setDefaultTimeout(60_000);

const BASE = Date.parse('2027-01-02T08:00:00.000Z');
const OWNER_A = 'ocr-a@gmail.com';
const OWNER_B = 'ocr-b@gmail.com';
const PHONE = 'ocr-phone@gmail.com';
const NO_PERM = 'ocr-noperm@gmail.com';
const API_BASE = 'https://qc.test/api/v1';

let env: TestEnv;

beforeEach(async () => {
  env = await createTestEnv();
  env.clock.set(BASE);
  await seedRole(env, { id: 'r-cl', name: 'CL view', permissions: { countrylock: 'view' } });
  await seedRole(env, { id: 'r-none', name: 'Tanpa CL', permissions: { item: 'view' } });
  await seedUser(env, { id: 'u-a', email: OWNER_A, roleIds: ['r-cl'] });
  await seedUser(env, { id: 'u-b', email: OWNER_B, roleIds: ['r-cl'] });
  await seedUser(env, { id: 'u-p', email: PHONE, roleIds: ['r-cl'] });
  await seedUser(env, { id: 'u-n', email: NO_PERM, roleIds: ['r-none'] });
});

afterEach(() => {
  closeAllOcrLinkStreams();
  resetOcrLinkState();
});

async function cookieHeader(email: string): Promise<string> {
  const token = await signSessionToken(env, email, env.clock.now());
  return `qc_session=${token}`;
}

async function bearerHeader(email: string): Promise<string> {
  const token = await signDesktopToken(env, email, env.clock.now());
  return `Bearer ${token}`;
}

async function openComputer(
  email: string,
  computerId: string,
  name: string,
  epoch: string,
): Promise<Response> {
  const auth = await bearerHeader(email);
  const url = `${API_BASE}/ocr-link/computer-stream?computerId=${encodeURIComponent(computerId)}&name=${encodeURIComponent(name)}&epoch=${encodeURIComponent(epoch)}`;
  return app.request(url, { headers: { authorization: auth } }, { ...env, clientIp: '127.0.0.1' });
}

async function openPhone(email: string, computerId: string, proof?: string): Promise<Response> {
  const cookie = await cookieHeader(email);
  const headers: Record<string, string> = { cookie };
  if (proof !== undefined) headers[OCR_LINK_PROOF_HEADER] = proof;
  const url = `${API_BASE}/ocr-link/phone-stream?computerId=${encodeURIComponent(computerId)}`;
  return app.request(url, { headers }, { ...env, clientIp: '127.0.0.1' });
}

async function postJson(
  path: string,
  email: string,
  body: unknown,
  opts: { ip?: string; bearer?: boolean } = {},
): Promise<Response> {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'x-requested-with': 'qc',
  };
  if (opts.bearer) headers.authorization = await bearerHeader(email);
  else headers.cookie = await cookieHeader(email);
  return app.request(
    `${API_BASE}${path}`,
    { method: 'POST', headers, body: JSON.stringify(body) },
    { ...env, clientIp: opts.ip ?? '203.0.113.10' },
  );
}

async function getJson(path: string, email: string): Promise<Response> {
  const headers: Record<string, string> = { cookie: await cookieHeader(email) };
  return app.request(`${API_BASE}${path}`, { headers }, { ...env, clientIp: '203.0.113.10' });
}

function readFrames(response: Response) {
  const reader = (response.body as ReadableStream<Uint8Array>).getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let pending: ReturnType<typeof reader.read> | undefined;
  return {
    async next(timeoutMs = 1500): Promise<{ event: string; data: string } | null> {
      for (;;) {
        const cut = buffer.indexOf('\n\n');
        if (cut >= 0) {
          const block = buffer.slice(0, cut);
          buffer = buffer.slice(cut + 2);
          const frame = { event: 'message', data: '' };
          let any = false;
          for (const line of block.split('\n')) {
            if (line.startsWith(':')) continue;
            const colon = line.indexOf(':');
            if (colon < 0) continue;
            const key = line.slice(0, colon);
            const value = line.slice(colon + 1).trim();
            if (key === 'event') frame.event = value;
            else if (key === 'data') frame.data += value;
            else continue;
            any = true;
          }
          if (any) return frame;
          continue;
        }
        pending ??= reader.read();
        const chunk = await Promise.race([
          pending,
          new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs)),
        ]);
        if (chunk === null) return null;
        pending = undefined;
        if (chunk.done) return null;
        buffer += decoder.decode(chunk.value, { stream: true });
      }
    },
    cancel: () => reader.cancel(),
  };
}

describe('rute REST dan SSE ocrLink', () => {
  test('tanpa sesi -> 401; tanpa izin countrylock: view -> 403', async () => {
    const noAuth = await app.request(
      `${API_BASE}/ocr-link/computer-stream?computerId=pc1&name=PC1&epoch=ep1`,
      {},
      env,
    );
    expect(noAuth.status).toBe(401);
    const noPermStream = await openComputer(NO_PERM, 'pc1', 'PC1', 'ep1');
    expect(noPermStream.status).toBe(403);
    const noPermList = await getJson('/ocr-link/computers', NO_PERM);
    expect(noPermList.status).toBe(403);
  });

  test('alur penuh komputer <-> ponsel beda akun via QR, isolasi, dan header SSE', async () => {
    const compRes = await openComputer(OWNER_A, 'pc-shared', 'Meja-A', 'ep-1');
    expect(compRes.status).toBe(200);
    expect(compRes.headers.get('content-type')).toContain('text/event-stream');
    expect(compRes.headers.get('cache-control')).toContain('no-store');
    expect(compRes.headers.get('x-accel-buffering')).toBe('no');
    const compFrames = readFrames(compRes);
    expect((await compFrames.next())?.event).toBe('ready');

    // Komputer milik akun B dengan id kembar tidak tampil pada daftar akun A
    const compBRes = await openComputer(OWNER_B, 'pc-shared', 'Meja-B', 'ep-b');
    expect(compBRes.status).toBe(200);
    const listA = (await (await getJson('/ocr-link/computers', OWNER_A)).json()) as Array<{
      computerId: string;
      name: string;
      phoneConnected: boolean;
    }>;
    expect(listA).toEqual([
      expect.objectContaining({ computerId: 'pc-shared', name: 'Meja-A', phoneConnected: false }),
    ]);

    // Buat kode QR untuk komputer A
    const codeRes = await postJson(
      '/ocr-link/codes',
      OWNER_A,
      { computerId: 'pc-shared' },
      { bearer: true },
    );
    expect(codeRes.status).toBe(200);
    const { code } = (await codeRes.json()) as { code: string; expiresAt: string };
    expect(code).toMatch(OCR_LINK_CODE_RE);

    // Ponsel akun lain mengklaim kode QR
    const claimRes = await postJson('/ocr-link/claim', PHONE, { code });
    expect(claimRes.status).toBe(200);
    const claimed = (await claimRes.json()) as { computerId: string; name: string; proof: string };
    expect(claimed.computerId).toBe('pc-shared');
    expect(claimed.name).toBe('Meja-A');

    // Kode sekali pakai: klaim kedua ditolak 404
    const replayRes = await postJson('/ocr-link/claim', PHONE, { code });
    expect(replayRes.status).toBe(404);

    // Ponsel menyambung SSE dengan bukti
    const phoneRes = await openPhone(PHONE, 'pc-shared', claimed.proof);
    expect(phoneRes.status).toBe(200);
    expect(phoneRes.headers.get('x-accel-buffering')).toBe('no');
    const phoneFrames = readFrames(phoneRes);
    expect((await phoneFrames.next())?.event).toBe('ready');
    expect((await compFrames.next())?.event).toBe('phone-joined');

    // Bukti milik ponsel lain ditolak 404 (akun ini tak punya komputer ber-id itu)
    await seedUser(env, { id: 'u-x', email: 'ocr-x@gmail.com', roleIds: ['r-cl'] });
    const wrongAccount = await openPhone('ocr-x@gmail.com', 'pc-shared', claimed.proof);
    expect(wrongAccount.status).toBe(404);

    // Perintah dari ponsel ke komputer A tidak masuk ke komputer B yang id-nya kembar
    const compBFrames = readFrames(compBRes);
    expect((await compBFrames.next())?.event).toBe('ready');
    const cmdRes = await postJson('/ocr-link/commands', PHONE, {
      computerId: 'pc-shared',
      proof: claimed.proof,
      command: { id: 'cmd-iso', type: 'camera', open: true },
    });
    expect(cmdRes.status).toBe(200);
    expect(cmdRes.headers.get('cache-control')).toContain('no-store');
    const gotA = await compFrames.next();
    expect(gotA?.event).toBe('command');
    expect(JSON.parse(gotA?.data ?? '{}').id).toBe('cmd-iso');
    expect(await compBFrames.next(150)).toBeNull();

    await compFrames.cancel();
    await phoneFrames.cancel();
    await compBFrames.cancel();
  });

  test('kode QR kedaluwarsa sesudah 2 menit ditolak 404 dan CSRF wajib pada POST', async () => {
    const compRes = await openComputer(OWNER_A, 'pc-exp', 'Meja-Exp', 'ep-1');
    expect(compRes.status).toBe(200);
    const codeRes = await postJson(
      '/ocr-link/codes',
      OWNER_A,
      { computerId: 'pc-exp' },
      { bearer: true },
    );
    expect(codeRes.status).toBe(200);
    const { code } = (await codeRes.json()) as { code: string; expiresAt: string };

    env.clock.advance(120_001);
    const expired = await postJson('/ocr-link/claim', PHONE, { code });
    expect(expired.status).toBe(404);

    // Tanpa header CSRF ditolak 403
    const noCsrf = await app.request(
      `${API_BASE}/ocr-link/claim`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: await cookieHeader(PHONE) },
        body: JSON.stringify({ code }),
      },
      { ...env, clientIp: '203.0.113.10' },
    );
    expect(noCsrf.status).toBe(403);
    await compRes.body?.cancel();
  });

  test('bukti tetap sah sesudah hub dikosongkan (restart) dan ditolak sesudah epoch ganti', async () => {
    const comp1 = await openComputer(OWNER_A, 'pc-rst', 'Meja-Rst', 'ep-1');
    expect(comp1.status).toBe(200);
    const codeRes = await postJson(
      '/ocr-link/codes',
      OWNER_A,
      { computerId: 'pc-rst' },
      { bearer: true },
    );
    const { code } = (await codeRes.json()) as { code: string };
    const claimRes = await postJson('/ocr-link/claim', PHONE, { code });
    expect(claimRes.status).toBe(200);
    const { proof } = (await claimRes.json()) as { proof: string };

    // Simulasi server restart: seluruh state hub dikosongkan
    resetOcrLinkState();
    const comp2 = await openComputer(OWNER_A, 'pc-rst', 'Meja-Rst', 'ep-1');
    expect(comp2.status).toBe(200);
    const phoneAfterRestart = await openPhone(PHONE, 'pc-rst', proof);
    expect(phoneAfterRestart.status).toBe(200);
    const phoneFrames = readFrames(phoneAfterRestart);
    expect((await phoneFrames.next())?.event).toBe('ready');
    const cmdOk = await postJson('/ocr-link/commands', PHONE, {
      computerId: 'pc-rst',
      proof,
      command: { id: 'cmd-rst', type: 'camera', open: true },
    });
    expect(cmdOk.status).toBe(200);

    // Ganti epoch -> ponsel diputus dan bukti lama ditolak di SSE maupun POST perintah
    const comp3 = await openComputer(OWNER_A, 'pc-rst', 'Meja-Rst', 'ep-2');
    expect(comp3.status).toBe(200);
    expect((await phoneFrames.next())?.event).toBe('disconnected');
    expect((await openPhone(PHONE, 'pc-rst', proof)).status).toBe(404);
    const cmdRejected = await postJson('/ocr-link/commands', PHONE, {
      computerId: 'pc-rst',
      proof,
      command: { id: 'cmd-old', type: 'camera', open: false },
    });
    expect(cmdRejected.status).toBe(404);

    await comp3.body?.cancel();
  });

  test('batas 20 pesan/detik per sambungan ditolak 429 lewat REST', async () => {
    const compRes = await openComputer(OWNER_A, 'pc-rl', 'Meja-RL', 'ep-1');
    const phoneRes = await openPhone(OWNER_A, 'pc-rl');
    expect(compRes.status).toBe(200);
    expect(phoneRes.status).toBe(200);

    for (let i = 0; i < 20; i++) {
      const res = await postJson('/ocr-link/commands', OWNER_A, {
        computerId: 'pc-rl',
        command: { id: `c-${i}`, type: 'camera', open: i % 2 === 0 },
      });
      expect(res.status).toBe(200);
    }
    const overPhone = await postJson('/ocr-link/commands', OWNER_A, {
      computerId: 'pc-rl',
      command: { id: 'c-20', type: 'camera', open: false },
    });
    expect(overPhone.status).toBe(429);

    for (let i = 0; i < 20; i++) {
      const res = await postJson(
        '/ocr-link/replies',
        OWNER_A,
        { computerId: 'pc-rl', commandId: `c-${i}`, result: 'ok' },
        { bearer: true },
      );
      expect(res.status).toBe(200);
    }
    const overComp = await postJson(
      '/ocr-link/replies',
      OWNER_A,
      { computerId: 'pc-rl', commandId: 'c-20', result: 'ok' },
      { bearer: true },
    );
    expect(overComp.status).toBe(429);

    await compRes.body?.cancel();
    await phoneRes.body?.cancel();
  });

  test('komputer ke-4 satu akun ditolak 429', async () => {
    for (const id of ['lim1', 'lim2', 'lim3']) {
      expect((await openComputer(OWNER_A, id, id, 'ep')).status).toBe(200);
    }
    expect((await openComputer(OWNER_A, 'lim4', 'lim4', 'ep')).status).toBe(429);
  });

  test('klaim gagal dibatasi rate_limits 20 per 10 menit per IP', async () => {
    const ip = '198.51.100.77';
    for (let i = 0; i < 20; i++) {
      const res = await postJson('/ocr-link/claim', PHONE, { code: 'A'.repeat(43) }, { ip });
      expect(res.status).toBe(404);
    }
    const blocked = await postJson('/ocr-link/claim', PHONE, { code: 'A'.repeat(43) }, { ip });
    expect(blocked.status).toBe(429);
  });

  test('izin dicabut saat aliran terbuka menutup aliran dan mengirim offline ke ponsel', async () => {
    const compRes = await openComputer(OWNER_A, 'pc-1', 'Meja-1', 'ep-1');
    const compFrames = readFrames(compRes);
    expect((await compFrames.next())?.event).toBe('ready');

    const phoneRes = await openPhone(OWNER_A, 'pc-1');
    const phoneFrames = readFrames(phoneRes);
    expect((await phoneFrames.next())?.event).toBe('ready');
    expect((await compFrames.next())?.event).toBe('phone-joined');

    await env.DB.prepare("UPDATE roles SET permissions = '{}' WHERE id = 'r-cl'").run();
    await revalidateOcrLinkStreams(env);

    expect((await phoneFrames.next())?.event).toBe('offline');
    expect(activeOcrStreamCount()).toBe(0);
  });

  test('izin ponsel saja yang dicabut hanya menutup aliran ponsel dan mengirim phone-left ke komputer', async () => {
    await seedRole(env, { id: 'r-phone', name: 'CL phone', permissions: { countrylock: 'view' } });
    await seedUser(env, { id: 'u-p2', email: 'ocr-phone-only@gmail.com', roleIds: ['r-phone'] });

    const compRes = await openComputer(OWNER_A, 'pc-p', 'Meja-P', 'ep-1');
    const compFrames = readFrames(compRes);
    expect((await compFrames.next())?.event).toBe('ready');

    const codeRes = await postJson(
      '/ocr-link/codes',
      OWNER_A,
      { computerId: 'pc-p' },
      { bearer: true },
    );
    const { code } = (await codeRes.json()) as { code: string };
    const claimRes = await postJson('/ocr-link/claim', 'ocr-phone-only@gmail.com', { code });
    const { proof } = (await claimRes.json()) as { proof: string };

    const phoneRes = await openPhone('ocr-phone-only@gmail.com', 'pc-p', proof);
    const phoneFrames = readFrames(phoneRes);
    expect((await phoneFrames.next())?.event).toBe('ready');
    expect((await compFrames.next())?.event).toBe('phone-joined');

    await env.DB.prepare("UPDATE roles SET permissions = '{}' WHERE id = 'r-phone'").run();
    await revalidateOcrLinkStreams(env);

    expect((await compFrames.next())?.event).toBe('phone-left');
    expect(activeOcrStreamCount()).toBe(1);
    await compFrames.cancel();
  });

  test('pesan > 64 KB ditolak 413 dan nilai rahasia tidak bocor ke log, galat, atau audit_log', async () => {
    const sentinel = ['OCR', 'S3NT', '9842'].join('-');
    const captured: string[] = [];
    const origLog = console.log;
    const origWarn = console.warn;
    const origError = console.error;
    console.log = (...args: unknown[]) => captured.push(JSON.stringify(args));
    console.warn = (...args: unknown[]) => captured.push(JSON.stringify(args));
    console.error = (...args: unknown[]) => captured.push(JSON.stringify(args));

    try {
      const compRes = await openComputer(OWNER_A, 'pc-sec', 'Meja-Sec', 'ep-1');
      const compFrames = readFrames(compRes);
      expect((await compFrames.next())?.event).toBe('ready');
      const phoneRes = await openPhone(OWNER_A, 'pc-sec');
      const phoneFrames = readFrames(phoneRes);
      expect((await phoneFrames.next())?.event).toBe('ready');

      // Kirim perintah valid membawa sentinel
      const okCmd = await postJson('/ocr-link/commands', OWNER_A, {
        computerId: 'pc-sec',
        command: {
          id: 'cmd-sec',
          type: 'add',
          username: 'op',
          password: sentinel,
          seen: [],
          charset: 'upper',
          picked: false,
        },
      });
      expect(okCmd.status).toBe(200);

      // Kirim perintah tidak valid membawa sentinel (karakter kontrol)
      const badCmd = await postJson('/ocr-link/commands', OWNER_A, {
        computerId: 'pc-sec',
        command: {
          id: 'cmd-bad',
          type: 'add',
          username: 'op',
          password: `${sentinel}\n`,
          seen: [],
          charset: 'upper',
          picked: false,
        },
      });
      expect(badCmd.status).toBe(422);
      const errText = await badCmd.text();
      expect(errText).not.toContain(sentinel);

      // Kirim snapshot tidak valid membawa sentinel (karakter kontrol)
      const badSnap = await postJson(
        '/ocr-link/snapshot',
        OWNER_A,
        {
          computerId: 'pc-sec',
          snapshot: {
            session: 's1',
            mode: 'single',
            brandId: 'b1',
            brandName: 'Mikrotik',
            format: { username: '{u}', password: '{p}', charset: 'upper' },
            source: 'phone',
            rows: [
              {
                id: 1,
                username: 'op',
                password: `${sentinel}\r`,
                source: 'ocr-phone',
                state: 'waiting',
              },
            ],
            more: 0,
          },
        },
        { bearer: true },
      );
      expect(badSnap.status).toBe(422);
      expect(await badSnap.text()).not.toContain(sentinel);

      // Kirim snapshot > 64 KB membawa sentinel
      const bigSnapshot: OcrSnapshot = {
        session: 's1',
        mode: 'single',
        brandId: 'b1',
        brandName: 'Mikrotik',
        format: { username: '{u}', password: '{p}', charset: 'upper' },
        source: 'phone',
        rows: Array.from({ length: 100 }, (_, i) => ({
          id: i + 1,
          username: 'u'.repeat(128),
          password: sentinel.padEnd(256, 'X'),
          source: 'ocr-phone',
          state: 'waiting',
          original: 'O'.repeat(256),
        })),
        more: 0,
      };
      const tooBig = await postJson(
        '/ocr-link/snapshot',
        OWNER_A,
        { computerId: 'pc-sec', snapshot: bigSnapshot },
        { bearer: true },
      );
      expect(tooBig.status).toBe(413);
      expect(await tooBig.text()).not.toContain(sentinel);

      // Periksa log, audit_log, dan rate_limits
      expect(captured.join('\n')).not.toContain(sentinel);
      const auditRows = await env.DB.prepare(
        'SELECT target, `before`, `after` FROM audit_log',
      ).all<{
        target: string;
      }>();
      expect(JSON.stringify(auditRows.results)).not.toContain(sentinel);
      const rlRows = await env.DB.prepare('SELECT `key` FROM rate_limits').all<{ key: string }>();
      expect(JSON.stringify(rlRows.results)).not.toContain(sentinel);

      await compFrames.cancel();
      await phoneFrames.cancel();
    } finally {
      console.log = origLog;
      console.warn = origWarn;
      console.error = origError;
    }
  });

  test('aliran ponsel: linkId basi = disconnected, linkId tak sah = 422', async () => {
    const compRes = await openComputer(OWNER_A, 'pc-link', 'Meja-Link', 'ep-1');
    const cookie = await cookieHeader(OWNER_A);
    const open = (linkId: string) =>
      app.request(
        `${API_BASE}/ocr-link/phone-stream?computerId=pc-link&linkId=${linkId}`,
        { headers: { cookie } },
        { ...env, clientIp: '127.0.0.1' },
      );
    const stale = await open('basi');
    expect(stale.status).toBe(200);
    expect(await stale.text()).toContain('event: disconnected');
    expect((await open('a.b')).status).toBe(422);
    await compRes.body?.cancel();
  });

  test('perintah ber-linkId basi dari akun sendiri ditolak 404', async () => {
    const compRes = await openComputer(OWNER_A, 'pc-cmd', 'Meja-Cmd', 'ep-1');
    const res = await postJson('/ocr-link/commands', OWNER_A, {
      computerId: 'pc-cmd',
      linkId: 'basi',
      command: { id: 'cmd-basi', type: 'camera', open: true },
    });
    expect(res.status).toBe(404);
    await compRes.body?.cancel();
  });
});
