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
  ocrLinkIdOf,
  openComputerStream,
  openPhoneStream,
  resetOcrLinkState,
  resolveTargetComputer,
  revalidateOcrLinkStreams,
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
      expect.objectContaining({ computerId: 'same-id', name: 'PC-A', phoneConnected: false }),
    ]);
    expect(listOwnedComputers(OWNER_B)).toEqual([
      expect.objectContaining({ computerId: 'same-id', name: 'PC-B', phoneConnected: false }),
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
      const res = openComputerStream(env, `akun-${i}@gmail.com`, {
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

  test('batas per akun: 3 komputer dan 5 ponsel; menyambung ulang tidak dihitung', async () => {
    const env = fakeEnv({ now: BASE });
    const computer = (owner: string, computerId: string) =>
      openComputerStream(env, owner, {
        computerId,
        name: computerId,
        epoch: 'e',
        expiresAt: BASE + 600_000,
      });
    const phone = (computerId: string, proof?: string) =>
      openPhoneStream(env, OWNER_A, { computerId, proof, expiresAt: BASE + 600_000 });

    for (const id of ['a1', 'a2', 'a3']) expect(computer(OWNER_A, id).ok).toBe(true);
    expect(computer(OWNER_A, 'a4')).toEqual({ ok: false, reason: 'user-full' });
    expect(computer(OWNER_A, 'a1').ok).toBe(true);
    expect(computer(OWNER_B, 'b1').ok).toBe(true);

    for (const id of ['a1', 'a2', 'a3']) expect((await phone(id)).ok).toBe(true);
    // Ponsel ke-4 dan ke-5 menyambung ke komputer akun lain lewat bukti.
    const others = ['b1', 'b2', 'b3'];
    for (const id of others.slice(1)) expect(computer(OWNER_B, id).ok).toBe(true);
    const proofFor = (computerId: string) =>
      signOcrProof(
        SECRET,
        { phoneEmail: OWNER_A, ownerEmail: OWNER_B, computerId, epoch: 'e' },
        BASE,
      );
    for (const id of ['b1', 'b2']) expect((await phone(id, await proofFor(id))).ok).toBe(true);
    expect(await phone('b3', await proofFor('b3'))).toEqual({ ok: false, reason: 'user-full' });
    expect((await phone('a1')).ok).toBe(true);
  });

  test('komputer dalam jeda offline tetap memegang tempatnya dan diterima lagi', () => {
    const env = fakeEnv({ now: BASE });
    const open = (computerId: string) =>
      openComputerStream(env, OWNER_A, {
        computerId,
        name: computerId,
        epoch: 'e',
        expiresAt: BASE + 600_000,
      });
    const first = open('a1');
    for (const id of ['a2', 'a3']) expect(open(id).ok).toBe(true);
    if (!first.ok) throw new Error('aliran tidak terbuka');
    void first.response.body?.cancel();
    expect(activeOcrStreamCount()).toBe(2);
    expect(open('a4')).toEqual({ ok: false, reason: 'user-full' });
    expect(open('a1').ok).toBe(true);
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
    // Selama jeda offline komputer masih terdaftar (spek §6.3).
    expect(listOwnedComputers(OWNER_A)).toHaveLength(1);
    // Selama komputer offline, perintah tidak diantrekan
    expect(
      sendCommandToComputer(targetBefore, OWNER_A, sampleCommand('cmd-lost', 'V'), clock.now),
    ).toBe('not-found');

    // Melewati jeda offline -> ponsel mendapat `offline` dan aliran ditutup
    expect((await phoneFrames.next(300))?.event).toBe('offline');
    expect(activeOcrStreamCount()).toBe(0);
    expect(listOwnedComputers(OWNER_A)).toEqual([]);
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
    // Ponsel diberi `ready` lagi (agar melaporkan ulang kameranya), dan tidak mendapat `offline`
    expect((await phoneFrames.next())?.event).toBe('ready');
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
      expect.objectContaining({ computerId: 'pc-1', phoneConnected: false }),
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

  function computer(env: Env, epoch = 'ep-1', expiresAt = BASE + 600_000) {
    const opened = openComputerStream(env, OWNER_A, {
      computerId: 'pc-1',
      name: 'PC-1',
      epoch,
      expiresAt,
    });
    if (!opened.ok) throw new Error('comp gagal');
    return opened.response;
  }

  async function phoneOf(env: Env, email: string, proof?: string, linkId?: string) {
    const opened = await openPhoneStream(env, email, {
      computerId: 'pc-1',
      proof,
      linkId,
      expiresAt: BASE + 90_000_000,
    });
    if (!opened.ok) throw new Error('phone gagal');
    return readFrames(opened.response);
  }

  const proofFor = (expiresAt: number) =>
    signOcrProof(
      SECRET,
      { phoneEmail: PHONE, ownerEmail: OWNER_A, computerId: 'pc-1', epoch: 'ep-1' },
      expiresAt,
    );

  const bigSnapshot = (): OcrSnapshot => ({
    ...sampleSnapshot('x'),
    brandName: 'x'.repeat(65_000),
  });

  test('klien yang berhenti membaca diputus; satu potret 64 KB masih muat', async () => {
    const clock = { now: BASE };
    const env = fakeEnv(clock);
    computer(env);
    await phoneOf(env, OWNER_A);
    sendSnapshotToPhone(OWNER_A, 'pc-1', bigSnapshot(), clock.now);
    expect(activeOcrStreamCount()).toBe(2);
    sendSnapshotToPhone(OWNER_A, 'pc-1', bigSnapshot(), clock.now);
    sendSnapshotToPhone(OWNER_A, 'pc-1', bigSnapshot(), clock.now);
    expect(activeOcrStreamCount()).toBe(1);

    // Arah komputer: antrean perintah yang tak dibaca juga dibatasi.
    const target = await resolveTargetComputer(env, OWNER_A, 'pc-1', undefined);
    if (!target) throw new Error('target kosong');
    for (let i = 0; i < 700; i++) {
      clock.now += 1000;
      sendCommandToComputer(target, OWNER_A, sampleCommand(`c${i}`, 'V'.repeat(256)), clock.now);
    }
    expect(activeOcrStreamCount()).toBe(0);
  });

  test('aliran ponsel beda akun berakhir saat bukti kedaluwarsa', async () => {
    const clock = { now: BASE };
    const env = fakeEnv(clock);
    computer(env, 'ep-1', BASE + 90_000_000);
    const frames = await phoneOf(env, PHONE, await proofFor(BASE + 60_000));
    expect((await frames.next())?.event).toBe('ready');
    clock.now = BASE + 61_000;
    await revalidateOcrLinkStreams();
    expect(activeOcrStreamCount()).toBe(1);
  });

  test('akun pemilik: bukti diabaikan, juga yang sudah kedaluwarsa', async () => {
    const clock = { now: BASE };
    const env = fakeEnv(clock);
    computer(env);
    for (const proof of [await proofFor(BASE - 60_000), 'rusak', '']) {
      expect(await resolveTargetComputer(env, OWNER_A, 'pc-1', proof)).not.toBeNull();
    }
  });

  test('ponsel akun sama dengan linkId lama diberi disconnected tanpa menggusur ponsel aktif', async () => {
    const clock = { now: BASE };
    const env = fakeEnv(clock);
    computer(env, 'ep-1');
    const oldLinkId = listOwnedComputers(OWNER_A)[0]?.linkId;
    expect(oldLinkId).toBe(ocrLinkIdOf('pc-1', 'ep-1'));
    expect(oldLinkId).not.toContain('ep-1');
    computer(env, 'ep-2');
    const active = await phoneOf(env, OWNER_A, undefined, ocrLinkIdOf('pc-1', 'ep-2'));
    expect((await active.next())?.event).toBe('ready');

    const stale = await phoneOf(env, OWNER_A, undefined, oldLinkId);
    expect((await stale.next())?.event).toBe('disconnected');
    expect(await stale.next(50)).toBeNull();
    expect(await active.next(50)).toBeNull();
    expect(activeOcrStreamCount()).toBe(2);
  });

  test('galat DB saat periksa ulang dicoba lagi di sapuan berikutnya', async () => {
    const clock = { now: BASE };
    let reads = 0;
    const env = {
      ...fakeEnv(clock),
      DB: {
        prepare() {
          reads += 1;
          throw new Error('db mati');
        },
      },
    } as unknown as Env;
    computer(env, 'ep-1', BASE + 90_000_000);
    clock.now += 5 * 60_000;
    await revalidateOcrLinkStreams();
    clock.now += 30_000;
    await revalidateOcrLinkStreams();
    expect(reads).toBe(2);
    expect(activeOcrStreamCount()).toBe(1);
  });

  test('shutdown menutup aliran OCR sebelum server.stop()', async () => {
    const source = await Bun.file(new URL('../../main.ts', import.meta.url)).text();
    const close = source.indexOf('closeAllOcrLinkStreams();');
    expect(close).toBeGreaterThan(-1);
    expect(close).toBeLessThan(source.indexOf('await server.stop()'));
  });

  test('shutdown membuang antrean ponsel yang belum dibaca', async () => {
    const env = fakeEnv({ now: BASE });
    const comp = openComputerStream(env, OWNER_A, {
      computerId: 'pc-q',
      name: 'PC',
      epoch: 'e',
      expiresAt: BASE + 600_000,
    });
    const phone = await openPhoneStream(env, OWNER_A, {
      computerId: 'pc-q',
      proof: undefined,
      expiresAt: BASE + 600_000,
    });
    if (!comp.ok || !phone.ok) throw new Error('aliran tidak terbuka');
    sendSnapshotToPhone(OWNER_A, 'pc-q', sampleSnapshot('antre'), BASE);
    closeAllOcrLinkStreams();
    const reader = (phone.response.body as ReadableStream<Uint8Array>).getReader();
    await expect(reader.read()).rejects.toBeUndefined();
  });

  test('potret bernomor lama tidak diteruskan', async () => {
    const env = fakeEnv({ now: BASE });
    const comp = openComputerStream(env, OWNER_A, {
      computerId: 'pc-s',
      name: 'PC',
      epoch: 'e',
      expiresAt: BASE + 600_000,
    });
    const phone = await openPhoneStream(env, OWNER_A, {
      computerId: 'pc-s',
      proof: undefined,
      expiresAt: BASE + 600_000,
    });
    if (!comp.ok || !phone.ok) throw new Error('aliran tidak terbuka');
    const frames = readFrames(phone.response);
    expect((await frames.next())?.event).toBe('ready');
    sendSnapshotToPhone(OWNER_A, 'pc-s', sampleSnapshot('baru'), BASE, 2);
    sendSnapshotToPhone(OWNER_A, 'pc-s', sampleSnapshot('lama'), BASE, 1);
    expect((await frames.next())?.data).toContain('baru');
    expect(await frames.next(100)).toBeNull();
    await frames.cancel();
  });
});
