import { afterEach, describe, expect, test } from 'bun:test';
import type { Env } from '@server/core/env';
import type { OcrCommand, OcrSnapshot } from '@shared/ocr-link';
import {
  activeOcrStreamCount,
  closeAllOcrLinkStreams,
  consumeQrCode,
  issueQrCode,
  listOwnedComputers,
  OCR_STREAM_MAX_TOTAL,
  openComputerStream,
  openPhoneStream,
  resetOcrLinkState,
  resolveTargetComputer,
  sendCommandToComputer,
  sendReplyToPhone,
  sendSnapshotToPhone,
} from './hub';
import { signOcrProof } from './proof';

const SECRET = 'rahasia-hub-uji-0123456789abcdef';
const BASE = Date.parse('2027-01-02T08:00:00.000Z');
const OWNER_A = 'meja-a@gmail.com';
const OWNER_B = 'meja-b@gmail.com';
const PHONE = 'ponsel@gmail.com';

function fakeEnv(nowRef: { now: number }): Env {
  return {
    SESSION_SECRET: SECRET,
    NOW: () => nowRef.now,
  } as Env;
}

interface SseFrame {
  event: string;
  data: string;
}

function readFrames(response: Response) {
  const reader = (response.body as ReadableStream<Uint8Array>).getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let pending: ReturnType<typeof reader.read> | undefined;
  return {
    async next(timeoutMs = 500): Promise<SseFrame | null> {
      for (;;) {
        const cut = buffer.indexOf('\n\n');
        if (cut >= 0) {
          const block = buffer.slice(0, cut);
          buffer = buffer.slice(cut + 2);
          const frame: SseFrame = { event: 'message', data: '' };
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

const sampleSnapshot = (val: string): OcrSnapshot => ({
  session: 's1',
  mode: 'single',
  brandId: 'b1',
  brandName: 'Mikrotik',
  format: { username: '{user}', password: '{pass}', charset: 'upper' },
  source: 'phone',
  rows: [{ id: 1, username: 'op', password: val, source: 'ocr-phone', state: 'waiting' }],
  more: 0,
});

const sampleCommand = (id: string, val: string): OcrCommand => ({
  id,
  type: 'add',
  username: 'op',
  password: val,
  seen: [],
  charset: 'upper',
  picked: false,
});

afterEach(() => {
  closeAllOcrLinkStreams();
  resetOcrLinkState();
});

describe('hub OCR link', () => {
  test('isolasi antar akun walau computerId sama', async () => {
    const clock = { now: BASE };
    const env = fakeEnv(clock);
    const compA = openComputerStream(env, OWNER_A, {
      computerId: 'same-id',
      name: 'PC-A',
      epoch: 'ep-a',
      expiresAt: BASE + 600_000,
    });
    const compB = openComputerStream(env, OWNER_B, {
      computerId: 'same-id',
      name: 'PC-B',
      epoch: 'ep-b',
      expiresAt: BASE + 600_000,
    });
    expect(compA.ok && compB.ok).toBe(true);
    if (!compA.ok || !compB.ok) return;
    const fA = readFrames(compA.response);
    const fB = readFrames(compB.response);
    expect((await fA.next())?.event).toBe('ready');
    expect((await fB.next())?.event).toBe('ready');

    expect(listOwnedComputers(OWNER_A)).toEqual([
      { computerId: 'same-id', name: 'PC-A', phoneConnected: false },
    ]);
    expect(listOwnedComputers(OWNER_B)).toEqual([
      { computerId: 'same-id', name: 'PC-B', phoneConnected: false },
    ]);

    const phoneA = await openPhoneStream(env, OWNER_A, {
      computerId: 'same-id',
      proof: undefined,
      expiresAt: BASE + 600_000,
    });
    expect(phoneA.ok).toBe(true);
    expect((await fA.next())?.event).toBe('phone-joined');
    expect(await fB.next(100)).toBeNull();

    const target = await resolveTargetComputer(env, OWNER_A, 'same-id', undefined);
    expect(target?.ownerEmail).toBe(OWNER_A);
    if (!target) throw new Error('target kosong');
    expect(sendCommandToComputer(target, OWNER_A, sampleCommand('cmd-1', 'VAL-A'), clock.now)).toBe(
      'ok',
    );
    const cmdFrame = await fA.next();
    expect(cmdFrame?.event).toBe('command');
    expect(JSON.parse(cmdFrame?.data ?? '{}').id).toBe('cmd-1');
    expect(await fB.next(100)).toBeNull();
  });

  test('kode QR sekali pakai, kedaluwarsa, dan batal saat epoch berubah', async () => {
    const clock = { now: BASE };
    const env = fakeEnv(clock);
    const comp = openComputerStream(env, OWNER_A, {
      computerId: 'pc-1',
      name: 'PC-1',
      epoch: 'ep-1',
      expiresAt: BASE + 600_000,
    });
    expect(comp.ok).toBe(true);

    const qr1 = await issueQrCode(OWNER_A, 'pc-1', clock.now);
    if (!qr1) throw new Error('qr1 kosong');
    // Pakai sekali sukses, pakai kedua gagal
    const claimed = await consumeQrCode(qr1.code, clock.now);
    expect(claimed).toEqual({
      ownerEmail: OWNER_A,
      computerId: 'pc-1',
      name: 'PC-1',
      epoch: 'ep-1',
    });
    expect(await consumeQrCode(qr1.code, clock.now)).toBeNull();

    // Kedaluwarsa
    const qr2 = await issueQrCode(OWNER_A, 'pc-1', clock.now);
    if (!qr2) throw new Error('qr2 kosong');
    expect(await consumeQrCode(qr2.code, clock.now + 120_001)).toBeNull();

    // Epoch berubah membatalkan kode lama
    const qr3 = await issueQrCode(OWNER_A, 'pc-1', clock.now);
    if (!qr3) throw new Error('qr3 kosong');
    openComputerStream(env, OWNER_A, {
      computerId: 'pc-1',
      name: 'PC-1',
      epoch: 'ep-2',
      expiresAt: BASE + 600_000,
    });
    expect(await consumeQrCode(qr3.code, clock.now)).toBeNull();
  });

  test('bukti tahan restart hub, ditolak untuk akun lain, dan ditolak sesudah epoch diganti', async () => {
    const clock = { now: BASE };
    const env = fakeEnv(clock);
    openComputerStream(env, OWNER_A, {
      computerId: 'pc-1',
      name: 'PC-1',
      epoch: 'ep-1',
      expiresAt: BASE + 600_000,
    });
    const proof = await signOcrProof(
      SECRET,
      { phoneEmail: PHONE, ownerEmail: OWNER_A, computerId: 'pc-1', epoch: 'ep-1' },
      clock.now + 3_600_000,
    );

    // Bukti sah untuk ponsel yang berbeda akun
    expect(await resolveTargetComputer(env, PHONE, 'pc-1', proof)).not.toBeNull();
    // Ditolak untuk akun ketiga
    expect(await resolveTargetComputer(env, OWNER_B, 'pc-1', proof)).toBeNull();

    // Simulasi server restart (hub dikosongkan, komputer menyambung ulang dengan epoch sama)
    closeAllOcrLinkStreams();
    resetOcrLinkState();
    const afterRestart = openComputerStream(env, OWNER_A, {
      computerId: 'pc-1',
      name: 'PC-1',
      epoch: 'ep-1',
      expiresAt: BASE + 600_000,
    });
    expect(afterRestart.ok).toBe(true);
    const reconnected = await openPhoneStream(env, PHONE, {
      computerId: 'pc-1',
      proof,
      expiresAt: BASE + 600_000,
    });
    expect(reconnected.ok).toBe(true);
    if (!reconnected.ok) return;
    const phoneFrames = readFrames(reconnected.response);
    expect((await phoneFrames.next())?.event).toBe('ready');

    // Komputer menyambung ulang dengan epoch baru -> ponsel beda akun diputus & bukti lama ditolak
    const rotated = openComputerStream(env, OWNER_A, {
      computerId: 'pc-1',
      name: 'PC-1',
      epoch: 'ep-2',
      expiresAt: BASE + 600_000,
    });
    expect(rotated.ok).toBe(true);
    expect((await phoneFrames.next())?.event).toBe('disconnected');
    expect(await resolveTargetComputer(env, PHONE, 'pc-1', proof)).toBeNull();
  });

  test('satu ponsel per komputer: ponsel baru menggantikan yang lama dengan peristiwa replaced', async () => {
    const clock = { now: BASE };
    const env = fakeEnv(clock);
    const comp = openComputerStream(env, OWNER_A, {
      computerId: 'pc-1',
      name: 'PC-1',
      epoch: 'ep-1',
      expiresAt: BASE + 600_000,
    });
    expect(comp.ok).toBe(true);
    const compFrames = readFrames((comp as { ok: true; response: Response }).response);
    expect((await compFrames.next())?.event).toBe('ready');

    const p1 = await openPhoneStream(env, OWNER_A, {
      computerId: 'pc-1',
      proof: undefined,
      expiresAt: BASE + 600_000,
    });
    expect(p1.ok).toBe(true);
    const f1 = readFrames((p1 as { ok: true; response: Response }).response);
    expect((await f1.next())?.event).toBe('ready');
    expect((await compFrames.next())?.event).toBe('phone-joined');

    const p2 = await openPhoneStream(env, OWNER_A, {
      computerId: 'pc-1',
      proof: undefined,
      expiresAt: BASE + 600_000,
    });
    expect(p2.ok).toBe(true);
    const f2 = readFrames((p2 as { ok: true; response: Response }).response);
    expect((await f2.next())?.event).toBe('ready');
    expect((await f1.next())?.event).toBe('replaced');

    expect(sendSnapshotToPhone(OWNER_A, 'pc-1', sampleSnapshot('S1'), clock.now)).toBe('ok');
    expect(sendReplyToPhone(OWNER_A, 'pc-1', 'cmd-1', 'ok', clock.now)).toBe('ok');
    expect((await f2.next())?.event).toBe('snapshot');
    expect((await f2.next())?.event).toBe('reply');
  });

  test('batas 20 pesan/detik per sambungan ditolak', async () => {
    const clock = { now: BASE };
    const env = fakeEnv(clock);
    openComputerStream(env, OWNER_A, {
      computerId: 'pc-1',
      name: 'PC-1',
      epoch: 'ep-1',
      expiresAt: BASE + 600_000,
    });
    await openPhoneStream(env, OWNER_A, {
      computerId: 'pc-1',
      proof: undefined,
      expiresAt: BASE + 600_000,
    });
    const target = await resolveTargetComputer(env, OWNER_A, 'pc-1', undefined);
    if (!target) throw new Error('target kosong');
    for (let i = 0; i < 20; i++) {
      expect(sendCommandToComputer(target, OWNER_A, sampleCommand(`c${i}`, 'V'), clock.now)).toBe(
        'ok',
      );
    }
    expect(sendCommandToComputer(target, OWNER_A, sampleCommand('c20', 'V'), clock.now)).toBe(
      'rate-limited',
    );
    // Detik berikutnya jendela reset
    clock.now += 1000;
    expect(sendCommandToComputer(target, OWNER_A, sampleCommand('c21', 'V'), clock.now)).toBe('ok');
  });

  test('batas total 500 koneksi ditolak full', async () => {
    const clock = { now: BASE };
    const env = fakeEnv(clock);
    for (let i = 0; i < OCR_STREAM_MAX_TOTAL; i++) {
      const res = openComputerStream(env, OWNER_A, {
        computerId: `pc-${i}`,
        name: `PC-${i}`,
        epoch: 'ep-1',
        expiresAt: BASE + 600_000,
      });
      expect(res.ok).toBe(true);
    }
    expect(activeOcrStreamCount()).toBe(OCR_STREAM_MAX_TOTAL);
    const overflow = openComputerStream(env, OWNER_A, {
      computerId: 'pc-overflow',
      name: 'Overflow',
      epoch: 'ep-1',
      expiresAt: BASE + 600_000,
    });
    expect(overflow).toEqual({ ok: false, reason: 'full' });
  });

  test('komputer putus melewati jeda offline -> ponsel menerima offline, tanpa antrean pesan', async () => {
    const clock = { now: BASE };
    const env = fakeEnv(clock);
    const comp = openComputerStream(env, OWNER_A, {
      computerId: 'pc-1',
      name: 'PC-1',
      epoch: 'ep-1',
      expiresAt: BASE + 600_000,
      offlineMs: 40,
    });
    if (!comp.ok) throw new Error('comp gagal');
    const compFrames = readFrames(comp.response);
    expect((await compFrames.next())?.event).toBe('ready');

    const phone = await openPhoneStream(env, OWNER_A, {
      computerId: 'pc-1',
      proof: undefined,
      expiresAt: BASE + 600_000,
    });
    if (!phone.ok) throw new Error('phone gagal');
    const phoneFrames = readFrames(phone.response);
    expect((await phoneFrames.next())?.event).toBe('ready');
    expect((await compFrames.next())?.event).toBe('phone-joined');

    const targetBefore = await resolveTargetComputer(env, OWNER_A, 'pc-1', undefined);
    if (!targetBefore) throw new Error('target kosong');

    // Komputer menutup aliran (mis. halaman ditutup/reload tanpa menyambung lagi)
    await compFrames.cancel();
    expect(listOwnedComputers(OWNER_A)).toEqual([]);
    // Selama komputer offline, perintah tidak diantrekan
    expect(
      sendCommandToComputer(targetBefore, OWNER_A, sampleCommand('cmd-lost', 'V'), clock.now),
    ).toBe('not-found');

    // Melewati jeda offline -> ponsel mendapat `offline` dan aliran ditutup
    expect((await phoneFrames.next(300))?.event).toBe('offline');
    expect(activeOcrStreamCount()).toBe(0);
  });

  test('komputer menyambung lagi dalam jeda offline dengan epoch sama -> ponsel bertahan dan komputer menerima phone-joined', async () => {
    const clock = { now: BASE };
    const env = fakeEnv(clock);
    const comp1 = openComputerStream(env, OWNER_A, {
      computerId: 'pc-1',
      name: 'PC-1',
      epoch: 'ep-1',
      expiresAt: BASE + 600_000,
      offlineMs: 120,
    });
    if (!comp1.ok) throw new Error('comp1 gagal');
    const compFrames1 = readFrames(comp1.response);
    expect((await compFrames1.next())?.event).toBe('ready');

    const phone = await openPhoneStream(env, OWNER_A, {
      computerId: 'pc-1',
      proof: undefined,
      expiresAt: BASE + 600_000,
    });
    if (!phone.ok) throw new Error('phone gagal');
    const phoneFrames = readFrames(phone.response);
    expect((await phoneFrames.next())?.event).toBe('ready');
    expect((await compFrames1.next())?.event).toBe('phone-joined');

    await compFrames1.cancel();
    // Sambung ulang sebelum 120 ms dengan epoch sama
    const comp2 = openComputerStream(env, OWNER_A, {
      computerId: 'pc-1',
      name: 'PC-1',
      epoch: 'ep-1',
      expiresAt: BASE + 600_000,
      offlineMs: 120,
    });
    if (!comp2.ok) throw new Error('comp2 gagal');
    const compFrames2 = readFrames(comp2.response);
    expect((await compFrames2.next())?.event).toBe('ready');
    const joined = await compFrames2.next();
    expect(joined?.event).toBe('phone-joined');
    expect(JSON.parse(joined?.data ?? '{}')).toEqual({ sameAccount: true });
    // Ponsel tidak mendapat `offline` walau melewati jeda offline awal
    expect(await phoneFrames.next(180)).toBeNull();
    expect(activeOcrStreamCount()).toBe(2);
  });

  test('ganti epoch juga memutus ponsel akun yang sama dengan peristiwa disconnected', async () => {
    const clock = { now: BASE };
    const env = fakeEnv(clock);
    const comp = openComputerStream(env, OWNER_A, {
      computerId: 'pc-1',
      name: 'PC-1',
      epoch: 'ep-1',
      expiresAt: BASE + 600_000,
    });
    if (!comp.ok) throw new Error('comp gagal');
    const phone = await openPhoneStream(env, OWNER_A, {
      computerId: 'pc-1',
      proof: undefined,
      expiresAt: BASE + 600_000,
    });
    if (!phone.ok) throw new Error('phone gagal');
    const phoneFrames = readFrames(phone.response);
    expect((await phoneFrames.next())?.event).toBe('ready');

    const rotated = openComputerStream(env, OWNER_A, {
      computerId: 'pc-1',
      name: 'PC-1',
      epoch: 'ep-2',
      expiresAt: BASE + 600_000,
    });
    expect(rotated.ok).toBe(true);
    expect((await phoneFrames.next())?.event).toBe('disconnected');
    expect(listOwnedComputers(OWNER_A)).toEqual([
      { computerId: 'pc-1', name: 'PC-1', phoneConnected: false },
    ]);
  });

  test('ponsel keluar memicu phone-left; ponsel lain tidak bisa mengirim perintah saat ponsel aktif terhubung', async () => {
    const clock = { now: BASE };
    const env = fakeEnv(clock);
    const comp = openComputerStream(env, OWNER_A, {
      computerId: 'pc-1',
      name: 'PC-1',
      epoch: 'ep-1',
      expiresAt: BASE + 600_000,
    });
    if (!comp.ok) throw new Error('comp gagal');
    const compFrames = readFrames(comp.response);
    expect((await compFrames.next())?.event).toBe('ready');

    // Tanpa ponsel: potret tidak disimpan/diantrekan
    expect(sendSnapshotToPhone(OWNER_A, 'pc-1', sampleSnapshot('NO-PHONE'), clock.now)).toBe(
      'not-found',
    );

    const proof = await signOcrProof(
      SECRET,
      { phoneEmail: PHONE, ownerEmail: OWNER_A, computerId: 'pc-1', epoch: 'ep-1' },
      clock.now + 3_600_000,
    );
    const phone = await openPhoneStream(env, PHONE, {
      computerId: 'pc-1',
      proof,
      expiresAt: BASE + 600_000,
    });
    if (!phone.ok) throw new Error('phone gagal');
    const phoneFrames = readFrames(phone.response);
    expect((await phoneFrames.next())?.event).toBe('ready');
    // Potret lama saat tanpa ponsel tidak tiba belakangan
    expect(await phoneFrames.next(80)).toBeNull();
    expect((await compFrames.next())?.event).toBe('phone-joined');
    expect(listOwnedComputers(OWNER_A)[0]?.phoneConnected).toBe(true);

    // Akun pemilik tidak bisa menyela kirim perintah ketika ponsel beda akun sedang aktif
    const ownerTarget = await resolveTargetComputer(env, OWNER_A, 'pc-1', undefined);
    if (!ownerTarget) throw new Error('ownerTarget kosong');
    expect(
      sendCommandToComputer(ownerTarget, OWNER_A, sampleCommand('hijack', 'V'), clock.now),
    ).toBe('not-found');

    await phoneFrames.cancel();
    expect((await compFrames.next())?.event).toBe('phone-left');
    expect(listOwnedComputers(OWNER_A)[0]?.phoneConnected).toBe(false);
  });

  test('batas 20 pesan/detik berlaku juga pada arah komputer -> ponsel (snapshot + reply)', async () => {
    const clock = { now: BASE };
    const env = fakeEnv(clock);
    openComputerStream(env, OWNER_A, {
      computerId: 'pc-1',
      name: 'PC-1',
      epoch: 'ep-1',
      expiresAt: BASE + 600_000,
    });
    await openPhoneStream(env, OWNER_A, {
      computerId: 'pc-1',
      proof: undefined,
      expiresAt: BASE + 600_000,
    });
    for (let i = 0; i < 10; i++) {
      expect(sendSnapshotToPhone(OWNER_A, 'pc-1', sampleSnapshot(`S${i}`), clock.now)).toBe('ok');
      expect(sendReplyToPhone(OWNER_A, 'pc-1', `cmd-${i}`, 'ok', clock.now)).toBe('ok');
    }
    expect(sendSnapshotToPhone(OWNER_A, 'pc-1', sampleSnapshot('S20'), clock.now)).toBe(
      'rate-limited',
    );
    expect(sendReplyToPhone(OWNER_A, 'pc-1', 'cmd-20', 'ok', clock.now)).toBe('rate-limited');
    clock.now += 1000;
    expect(sendReplyToPhone(OWNER_A, 'pc-1', 'cmd-21', 'ok', clock.now)).toBe('ok');
  });
});
