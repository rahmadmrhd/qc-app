import { createHash } from 'node:crypto';
import type { Env } from '@server/core/env';
import { nowOf } from '@server/core/env';
import { loadUserContext } from '@server/modules/access/context';
import type { OcrComputerDto } from '@shared/contract';
import {
  OCR_LINK_LIMITS,
  type OcrCommand,
  type OcrReplyResult,
  type OcrSnapshot,
} from '@shared/ocr-link';
import { hasLevel } from '@shared/permissions';
import { generateQrCode, hashQrCode, verifyOcrProof } from './proof';

/**
 * Hub SSE dalam memori untuk sambungan OCR ponsel <-> komputer (terpisah dari hub notifikasi agar batas koneksi
 * tidak saling menutup). Server hanya meneruskan pesan tanpa menyimpannya.
 */

export const OCR_STREAM_HEARTBEAT_MS = 5_000;
export const OCR_STREAM_MAX_TOTAL = 500;
/** Per akun, agar satu akun tak menghabiskan slot semua orang. Ditolak, bukan menggusur: penggusuran bergantian. */
const MAX_PER_USER = { computer: 3, phone: 5 } as const;
export const OCR_STREAM_REVALIDATE_MS = 5 * 60 * 1000;
/** Antrean keluar per aliran: satu potret 64 KB dan beberapa detak selalu muat. */
const QUEUE_MAX_BYTES = 2 * OCR_LINK_LIMITS.messageBytes;
const CODES_SWEEP_THRESHOLD = 100;
const RATE_BUCKETS_SWEEP_THRESHOLD = 500;

const encoder = new TextEncoder();

interface StreamConn {
  kind: 'phone' | 'computer';
  env: Env;
  email: string;
  expiresAt: number;
  validatedAt: number;
  write(text: string): void;
  close(): void;
  /** Putus dan buang antrean (shutdown): `close` menunggu antrean habis dibaca. */
  abort(): void;
  sendEvent(event: string, data: unknown): void;
  isClosed(): boolean;
}

interface PhoneConn extends StreamConn {
  kind: 'phone';
  ownerEmail: string;
  computerId: string;
}

interface ComputerConn extends StreamConn {
  kind: 'computer';
  computerId: string;
  epoch: string;
}

interface ComputerSlot {
  key: string;
  ownerEmail: string;
  computerId: string;
  name: string;
  epoch: string;
  stream: ComputerConn | null;
  phone: PhoneConn | null;
  /** Nomor potret terakhir pada aliran komputer ini; yang datang terlambat dibuang. */
  publishSeq?: number;
  offlineTimer: ReturnType<typeof setTimeout> | undefined;
}

interface PendingCode {
  key: string;
  ownerEmail: string;
  computerId: string;
  name: string;
  epoch: string;
  expiresAt: number;
}

interface RateBucket {
  windowStart: number;
  count: number;
}

export type OpenOcrStreamResult = { ok: true; response: Response } | { ok: false; reason: 'full' };
export type DeliverResult = 'ok' | 'not-found' | 'rate-limited';

export interface TargetComputer {
  key: string;
  ownerEmail: string;
  computerId: string;
  name: string;
  epoch: string;
  /** Hanya bila cocok lewat bukti. */
  proofExpiresAt?: number;
}

const activeStreams = new Set<StreamConn>();
const computers = new Map<string, ComputerSlot>();
const pendingCodes = new Map<string, PendingCode>();
const rateBuckets = new Map<string, RateBucket>();
let heartbeatTimer: ReturnType<typeof setInterval> | undefined;
let revalidateTimer: ReturnType<typeof setInterval> | undefined;

export function normEmail(email: string): string {
  return email.trim().toLowerCase();
}

function computerKey(ownerEmail: string, computerId: string): string {
  return `${normEmail(ownerEmail)}\n${computerId}`;
}

/** Pengenal buram "sambungan komputer saat ini": berganti tiap "Putuskan", tanpa membocorkan epoch. */
export function ocrLinkIdOf(computerId: string, epoch: string): string {
  return createHash('sha256')
    .update(`qc:ocr-link-id\n${computerId}\n${epoch}`)
    .digest('base64url')
    .slice(0, 22);
}

function sseHeaders(): Record<string, string> {
  return {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-store, no-transform',
    'x-accel-buffering': 'no',
    'x-content-type-options': 'nosniff',
  };
}

function formatEvent(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

function ensureTimers(): void {
  if (heartbeatTimer === undefined) {
    heartbeatTimer = setInterval(() => {
      for (const conn of activeStreams) conn.write(': ping\n\n');
    }, OCR_STREAM_HEARTBEAT_MS);
    heartbeatTimer.unref();
  }
  if (revalidateTimer === undefined) {
    revalidateTimer = setInterval(() => {
      void revalidateOcrLinkStreams();
    }, 30_000);
    revalidateTimer.unref();
  }
}

function stopTimersIfIdle(): void {
  if (activeStreams.size > 0) return;
  if (heartbeatTimer !== undefined) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = undefined;
  }
  if (revalidateTimer !== undefined) {
    clearInterval(revalidateTimer);
    revalidateTimer = undefined;
  }
}

/** Komputer dihitung per slot, jadi yang sedang dalam jeda offline tetap memegang tempatnya. */
/** Komputer dihitung per slot, jadi yang sedang dalam jeda offline tetap memegang tempatnya. */
function userFull(kind: StreamConn['kind'], email: string): boolean {
  let count = 0;
  if (kind === 'computer') {
    for (const slot of computers.values()) if (slot.ownerEmail === email) count += 1;
  } else {
    for (const conn of activeStreams) if (conn.kind === kind && conn.email === email) count += 1;
  }
  return count >= MAX_PER_USER[kind];
}

function clearOfflineTimer(slot: ComputerSlot): void {
  if (slot.offlineTimer !== undefined) {
    clearTimeout(slot.offlineTimer);
    slot.offlineTimer = undefined;
  }
}

function dropPendingCodesFor(key: string, keepEpoch?: string): void {
  for (const [hash, entry] of pendingCodes) {
    if (entry.key === key && (keepEpoch === undefined || entry.epoch !== keepEpoch)) {
      pendingCodes.delete(hash);
    }
  }
}

function sweepExpiredCodes(nowMs: number): void {
  for (const [hash, entry] of pendingCodes) {
    if (nowMs >= entry.expiresAt) pendingCodes.delete(hash);
  }
}

function checkMessageRate(bucketKey: string, nowMs: number): boolean {
  if (rateBuckets.size >= RATE_BUCKETS_SWEEP_THRESHOLD) {
    for (const [key, bucket] of rateBuckets) {
      if (nowMs - bucket.windowStart >= 1000) rateBuckets.delete(key);
    }
  }
  const existing = rateBuckets.get(bucketKey);
  if (!existing || nowMs - existing.windowStart >= 1000) {
    rateBuckets.set(bucketKey, { windowStart: nowMs, count: 1 });
    return true;
  }
  if (existing.count >= OCR_LINK_LIMITS.perSecond) return false;
  existing.count += 1;
  return true;
}

function tearDownComputer(slot: ComputerSlot, notifyEvent: 'offline' | 'disconnected'): void {
  clearOfflineTimer(slot);
  dropPendingCodesFor(slot.key);
  if (slot.phone !== null) {
    const phone = slot.phone;
    slot.phone = null;
    rateBuckets.delete(`p:${slot.key}:${phone.email}`);
    phone.sendEvent(notifyEvent, {});
    phone.close();
  }
  rateBuckets.delete(`c:${slot.key}`);
  if (slot.stream !== null) {
    const stream = slot.stream;
    slot.stream = null;
    stream.close();
  }
  computers.delete(slot.key);
}

function makeStreamBody(
  init: (
    write: (text: string) => void,
    close: () => void,
    isClosed: () => boolean,
    abort: () => void,
  ) => StreamConn,
  onClose: (conn: StreamConn) => void,
  onReady?: (conn: StreamConn) => void,
): Response {
  let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
  let closed = false;
  let conn: StreamConn | undefined;

  const close = (): void => {
    if (closed) return;
    closed = true;
    if (conn) {
      activeStreams.delete(conn);
      stopTimersIfIdle();
      onClose(conn);
    }
    try {
      controller?.close();
    } catch {
      // Sudah ditutup klien.
    }
  };

  const abort = (): void => {
    if (closed) return;
    controller?.error();
    close();
  };

  const write = (text: string): void => {
    if (closed || controller === undefined) return;
    try {
      const bytes = encoder.encode(text);
      if (bytes.byteLength > (controller.desiredSize ?? 0)) {
        // Klien berhenti membaca. `error`, bukan `close`: antrean berisi sandi langsung dibuang.
        abort();
        return;
      }
      controller.enqueue(bytes);
    } catch {
      close();
    }
  };

  const body = new ReadableStream<Uint8Array>(
    {
      start(c) {
        controller = c;
        conn = init(write, close, () => closed, abort);
        activeStreams.add(conn);
        ensureTimers();
        write('retry: 3000\nevent: ready\ndata: {}\n\n');
        onReady?.(conn);
      },
      cancel() {
        close();
      },
    },
    new ByteLengthQueuingStrategy({ highWaterMark: QUEUE_MAX_BYTES }),
  );

  return new Response(body, { status: 200, headers: sseHeaders() });
}

export function activeOcrStreamCount(): number {
  return activeStreams.size;
}

/** Menutup semua aliran dan menghapus seluruh timer (shutdown server / tes). */
export function closeAllOcrLinkStreams(): void {
  for (const slot of computers.values()) clearOfflineTimer(slot);
  for (const conn of [...activeStreams]) conn.abort();
  for (const slot of computers.values()) clearOfflineTimer(slot);
  computers.clear();
  stopTimersIfIdle();
}

/** Membersihkan seluruh state hub (khusus tes: simulasi server restart). */
export function resetOcrLinkState(): void {
  closeAllOcrLinkStreams();
  pendingCodes.clear();
  rateBuckets.clear();
}

/** Memeriksa ulang izin `countrylock: view` dan masa token seluruh aliran yang masih terbuka. */
export async function revalidateOcrLinkStreams(overrideEnv?: Env): Promise<void> {
  const snapshot = [...activeStreams];
  for (const conn of snapshot) {
    if (conn.isClosed()) continue;
    const env = overrideEnv ?? conn.env;
    const now = nowOf(env);
    const expired = now >= conn.expiresAt;
    const needsCheck =
      overrideEnv !== undefined || now - conn.validatedAt >= OCR_STREAM_REVALIDATE_MS;
    if (!expired && !needsCheck) continue;

    let allowed = !expired;
    if (allowed) {
      try {
        const user = await loadUserContext(env, conn.email);
        allowed = user !== null && hasLevel(user.permissions.countrylock, 'view');
        conn.validatedAt = now;
      } catch {
        continue; // Galat DB sementara: coba lagi di putaran berikutnya.
      }
    }
    if (!allowed) {
      if (conn.kind === 'computer') {
        const c = conn as ComputerConn;
        const slot = computers.get(computerKey(c.email, c.computerId));
        if (slot && slot.stream === c) {
          tearDownComputer(slot, 'offline');
          continue;
        }
      }
      conn.close();
    }
  }
}

export function openComputerStream(
  env: Env,
  ownerEmail: string,
  input: {
    computerId: string;
    name: string;
    epoch: string;
    expiresAt: number;
    offlineMs?: number;
  },
): OpenOcrStreamResult {
  const email = normEmail(ownerEmail);
  const key = computerKey(email, input.computerId);
  const existing = computers.get(key);
  const replacingActive = existing?.stream !== null && existing?.stream !== undefined;
  if (!replacingActive && activeStreams.size >= OCR_STREAM_MAX_TOTAL) {
    return { ok: false, reason: 'full' };
  }
  if (!existing && userFull('computer', email)) return { ok: false, reason: 'full' };

  let slot = existing;
  if (!slot) {
    slot = {
      key,
      ownerEmail: email,
      computerId: input.computerId,
      name: input.name,
      epoch: input.epoch,
      stream: null,
      phone: null,
      offlineTimer: undefined,
    };
    computers.set(key, slot);
  } else {
    clearOfflineTimer(slot);
    const epochChanged = slot.epoch !== input.epoch;
    slot.name = input.name;
    slot.epoch = input.epoch;
    if (epochChanged) {
      dropPendingCodesFor(key, input.epoch);
      if (slot.phone !== null) {
        const oldPhone = slot.phone;
        slot.phone = null;
        rateBuckets.delete(`p:${slot.key}:${oldPhone.email}`);
        oldPhone.sendEvent('disconnected', {});
        oldPhone.close();
      }
    }
  }

  const prevStream = slot.stream;
  const targetSlot = slot;
  const offlineMs = input.offlineMs ?? OCR_LINK_LIMITS.offlineMs;
  const response = makeStreamBody(
    (write, close, isClosed, abort) => {
      const conn: ComputerConn = {
        kind: 'computer',
        env,
        email,
        computerId: input.computerId,
        epoch: input.epoch,
        expiresAt: input.expiresAt,
        validatedAt: nowOf(env),
        write,
        close,
        abort,
        isClosed,
        sendEvent(event, data) {
          write(formatEvent(event, data));
        },
      };
      targetSlot.stream = conn;
      targetSlot.publishSeq = undefined;
      if (prevStream !== null) prevStream.close();
      return conn;
    },
    (closedConn) => {
      const current = computers.get(key);
      if (!current || current.stream !== closedConn) return;
      current.stream = null;
      clearOfflineTimer(current);
      current.offlineTimer = setTimeout(() => {
        const latest = computers.get(key);
        if (!latest || latest.stream !== null) return;
        tearDownComputer(latest, 'offline');
      }, offlineMs);
      current.offlineTimer.unref();
    },
    (conn) => {
      if (targetSlot.phone !== null) {
        conn.sendEvent('phone-joined', { sameAccount: targetSlot.phone.email === email });
        // Komputer lupa kamera ponsel terbuka; `ready` membuat ponsel melaporkannya lagi.
        targetSlot.phone.sendEvent('ready', {});
      }
    },
  );
  return { ok: true, response };
}

export async function resolveTargetComputer(
  env: Env,
  phoneEmail: string,
  computerId: string,
  proof: string | undefined,
): Promise<TargetComputer | null> {
  const normalizedPhone = normEmail(phoneEmail);
  const now = nowOf(env);
  // Komputer milik akun sendiri: bukti (boleh basi) diabaikan.
  const own = computers.get(computerKey(normalizedPhone, computerId));
  if (own && own.stream !== null) {
    return {
      key: own.key,
      ownerEmail: own.ownerEmail,
      computerId: own.computerId,
      name: own.name,
      epoch: own.epoch,
    };
  }
  if (proof === undefined || proof === '') return null;
  for (const slot of computers.values()) {
    if (slot.computerId !== computerId || slot.stream === null) continue;
    const valid = await verifyOcrProof(
      env.SESSION_SECRET,
      proof,
      {
        phoneEmail: normalizedPhone,
        ownerEmail: slot.ownerEmail,
        computerId: slot.computerId,
        epoch: slot.epoch,
      },
      now,
    );
    if (valid) {
      return {
        key: slot.key,
        ownerEmail: slot.ownerEmail,
        computerId: slot.computerId,
        name: slot.name,
        epoch: slot.epoch,
        // Bagian ke-3 token = detik kedaluwarsa (`signed-link.ts`), sudah diverifikasi di atas.
        proofExpiresAt: Number(proof.split('.')[2]) * 1000,
      };
    }
  }
  return null;
}

export async function openPhoneStream(
  env: Env,
  phoneEmail: string,
  input: { computerId: string; proof: string | undefined; linkId?: string; expiresAt: number },
): Promise<OpenOcrStreamResult | { ok: false; reason: 'not-found' }> {
  const target = await resolveTargetComputer(env, phoneEmail, input.computerId, input.proof);
  if (!target) return { ok: false, reason: 'not-found' };
  const slot = computers.get(target.key);
  if (!slot || slot.stream === null) return { ok: false, reason: 'not-found' };

  // Komputer memutus selagi ponsel akun ini tidur. Dicek sebelum menggusur ponsel aktif.
  if (
    input.linkId !== undefined &&
    slot.ownerEmail === normEmail(phoneEmail) &&
    input.linkId !== ocrLinkIdOf(slot.computerId, slot.epoch)
  ) {
    const gone = formatEvent('disconnected', {});
    return { ok: true, response: new Response(gone, { headers: sseHeaders() }) };
  }

  const normalizedPhone = normEmail(phoneEmail);
  if (slot.phone === null && activeStreams.size >= OCR_STREAM_MAX_TOTAL) {
    return { ok: false, reason: 'full' };
  }
  // Mengganti ponsel akun sendiri di komputer ini tidak menambah aliran.
  if (slot.phone?.email !== normalizedPhone && userFull('phone', normalizedPhone)) {
    return { ok: false, reason: 'full' };
  }

  const oldPhone = slot.phone;
  if (oldPhone !== null) {
    slot.phone = null;
    rateBuckets.delete(`p:${slot.key}:${oldPhone.email}`);
    oldPhone.sendEvent('replaced', {});
    oldPhone.close();
  }

  const response = makeStreamBody(
    (write, close, isClosed, abort) => {
      const conn: PhoneConn = {
        kind: 'phone',
        env,
        email: normalizedPhone,
        ownerEmail: slot.ownerEmail,
        computerId: slot.computerId,
        expiresAt: Math.min(input.expiresAt, target.proofExpiresAt ?? input.expiresAt),
        validatedAt: nowOf(env),
        write,
        close,
        abort,
        isClosed,
        sendEvent(event, data) {
          write(formatEvent(event, data));
        },
      };
      slot.phone = conn;
      slot.stream?.sendEvent('phone-joined', { sameAccount: normalizedPhone === slot.ownerEmail });
      return conn;
    },
    (closedConn) => {
      const current = computers.get(target.key);
      if (!current || current.phone !== closedConn) return;
      current.phone = null;
      rateBuckets.delete(`p:${target.key}:${normalizedPhone}`);
      current.stream?.sendEvent('phone-left', {});
    },
  );
  return { ok: true, response };
}

export function listOwnedComputers(ownerEmail: string): OcrComputerDto[] {
  const email = normEmail(ownerEmail);
  const out: OcrComputerDto[] = [];
  for (const slot of computers.values()) {
    // Slot tanpa aliran hanya ada selama jeda offline; masih terdaftar (spek §6.3).
    if (slot.ownerEmail !== email) continue;
    out.push({
      linkId: ocrLinkIdOf(slot.computerId, slot.epoch),
      computerId: slot.computerId,
      name: slot.name,
      phoneConnected: slot.phone !== null,
    });
  }
  return out.sort(
    (a, b) => a.name.localeCompare(b.name) || a.computerId.localeCompare(b.computerId),
  );
}

export async function issueQrCode(
  ownerEmail: string,
  computerId: string,
  nowMs: number,
): Promise<{ code: string; expiresAt: string } | null> {
  const slot = computers.get(computerKey(ownerEmail, computerId));
  if (!slot || slot.stream === null) return null;
  if (pendingCodes.size >= CODES_SWEEP_THRESHOLD) sweepExpiredCodes(nowMs);
  const code = generateQrCode();
  const hash = await hashQrCode(code);
  const expiresAtMs = nowMs + OCR_LINK_LIMITS.codeMs;
  pendingCodes.set(hash, {
    key: slot.key,
    ownerEmail: slot.ownerEmail,
    computerId: slot.computerId,
    name: slot.name,
    epoch: slot.epoch,
    expiresAt: expiresAtMs,
  });
  return { code, expiresAt: new Date(expiresAtMs).toISOString() };
}

export async function consumeQrCode(
  code: string,
  nowMs: number,
): Promise<{ ownerEmail: string; computerId: string; name: string; epoch: string } | null> {
  const hash = await hashQrCode(code);
  const entry = pendingCodes.get(hash);
  if (!entry) return null;
  // Sekali pakai: hapus sebelum pengecekan lain.
  pendingCodes.delete(hash);
  if (nowMs >= entry.expiresAt) return null;
  const slot = computers.get(entry.key);
  if (!slot || slot.stream === null || slot.epoch !== entry.epoch) return null;
  return {
    ownerEmail: slot.ownerEmail,
    computerId: slot.computerId,
    name: slot.name,
    epoch: slot.epoch,
  };
}

export function sendSnapshotToPhone(
  ownerEmail: string,
  computerId: string,
  snapshot: OcrSnapshot,
  nowMs: number,
  seq?: number,
): DeliverResult {
  const slot = computers.get(computerKey(ownerEmail, computerId));
  if (!slot || slot.stream === null || slot.phone === null) return 'not-found';
  if (!checkMessageRate(`c:${slot.key}`, nowMs)) return 'rate-limited';
  if (seq !== undefined) {
    if (seq <= (slot.publishSeq ?? 0)) return 'ok';
    slot.publishSeq = seq;
  }
  slot.phone.sendEvent('snapshot', snapshot);
  return 'ok';
}

export function sendReplyToPhone(
  ownerEmail: string,
  computerId: string,
  commandId: string,
  result: OcrReplyResult,
  nowMs: number,
): DeliverResult {
  const slot = computers.get(computerKey(ownerEmail, computerId));
  if (!slot || slot.stream === null || slot.phone === null) return 'not-found';
  if (!checkMessageRate(`c:${slot.key}`, nowMs)) return 'rate-limited';
  slot.phone.sendEvent('reply', { commandId, result });
  return 'ok';
}

export function sendCommandToComputer(
  target: TargetComputer,
  phoneEmail: string,
  command: OcrCommand,
  nowMs: number,
): DeliverResult {
  const slot = computers.get(target.key);
  if (!slot || slot.stream === null) return 'not-found';
  const normalizedPhone = normEmail(phoneEmail);
  if (slot.phone !== null && slot.phone.email !== normalizedPhone) return 'not-found';
  if (!checkMessageRate(`p:${slot.key}:${normalizedPhone}`, nowMs)) return 'rate-limited';
  slot.stream.sendEvent('command', command);
  return 'ok';
}
