// Klien MAC-Telnet minimum (spek router kosong §5.6): login EC-SRP5, lewati lisensi dan ganti sandi, kirim satu baris,
// tutup. Urutan sesi mengikuti MarginResearch/mikrotik_authentication `src/mactelnet.py` (Apache-2.0). Tidak pernah
// melempar; hasil gagal hanya berisi `outcome`, tanpa teks router atau sandi; soket selalu ditutup.

import { randomBytes, randomInt } from 'node:crypto';
import { createSocket } from 'node:dgram';
import { stripTerminalControl } from '@countrylock/bridge-contract';
import { normalizeMac } from '@countrylock/multi/lease';
import {
  ControlType,
  control,
  decodePacket,
  encodePacket,
  PacketType,
  splitPayload,
} from '@countrylock/router/mactelnet/packet';
import { srpKeys, srpProof } from '@countrylock/router/mactelnet/srp';

export interface MacTelnetRequest {
  bindAddress: string;
  srcMac: string;
  dstMac: string;
  user: string;
  password: string;
  command: string;
  /** Baris hasil yang ditunggu; tanpa ini sukses = perintah di-ACK. */
  expect?: (output: string) => boolean;
  /** Bawaan 20000, total. */
  timeoutMs?: number;
  /** Bawaan 255.255.255.255:20561. */
  target?: { address: string; port: number };
}

export type MacTelnetResult =
  | { ok: true; output: string }
  | {
      ok: false;
      outcome: 'unreachable' | 'auth-failed' | 'bad-response';
      /** Potongan terakhir perintah sudah dikirim, jadi router mungkin menjalankannya walau ACK-nya tak sampai. */
      sent?: true;
    };

type Failure = Extract<MacTelnetResult, { ok: false }>['outcome'];

const PORT = 20561;
/** Matikan warna dan deteksi terminal; lebar 4098, tinggi 512. */
const SUFFIX = '+cte4098w512h';
/** Jeda sebelum tiap kirim ulang (maks. 8). */
const RESEND_MS = [150, 250, 500, 1000, 1000, 1000, 1000, 1000];
/** Satu datagram di bawah MTU 1500. */
const CHUNK = 1000;
const MAX_OUTPUT = 64 * 1024;
/** Tanpa `expect`: menutup sesi seketika sesudah ACK dapat mematikan konsol sebelum barisnya dijalankan. */
const SETTLE_MS = 1000;
const KEEPALIVE_MS = 10_000;

const encoder = new TextEncoder();
const macBytes = (mac: string) => new Uint8Array(Buffer.from(mac.replaceAll(':', ''), 'hex'));
const uint16le = (value: number) => new Uint8Array([value & 0xff, value >> 8]);
const concat = (...parts: Uint8Array[]) => new Uint8Array(Buffer.concat(parts));

const clean = (bytes: Uint8Array) =>
  Buffer.from(bytes)
    .toString('utf8')
    .split(/[\r\n]+/)
    .map(stripTerminalControl)
    .join('\n');

interface Outgoing {
  type: PacketType;
  payload: Uint8Array;
  /** Potongan terakhir perintah. */
  lastOfCommand?: boolean;
}

export function runMacTelnet(request: MacTelnetRequest): Promise<MacTelnetResult> {
  const { command, expect, user, password } = request;
  const own = normalizeMac(request.srcMac);
  const router = normalizeMac(request.dstMac);
  // Karakter kontrol (CR, Ctrl-C, ...) akan menjadi baris atau tombol tambahan di terminal router.
  if (!own || !router || /\p{Cc}/u.test(command)) {
    return Promise.resolve({ ok: false, outcome: 'bad-response' });
  }
  const srcMac = macBytes(own);
  const dstMac = macBytes(router);
  const target = request.target ?? { address: '255.255.255.255', port: PORT };

  return new Promise((resolve) => {
    // `reuseAddr`: Winbox boleh sedang memakai port yang sama.
    const socket = createSocket({ type: 'udp4', reuseAddr: true });
    const sessionKey = randomInt(0x10000);
    const queue: Outgoing[] = [];
    let inflight: (Outgoing & { bytes: Uint8Array; end: number }) | null = null;
    let sent = 0;
    let received = 0;
    let bound = false;
    let done = false;

    let keys: ReturnType<typeof srpKeys> | null = null;
    let proofSent = false;
    let loggedIn = false;
    let licenseAnswered = false;
    let passwordAnswered = false;
    let commandQueued = false;
    let commandSent = false;
    let commandAcked = false;
    let screen: Buffer = Buffer.alloc(0);

    let resendTimer: NodeJS.Timeout | undefined;
    let settleTimer: NodeJS.Timeout | undefined;
    let keepalive: NodeJS.Timeout | undefined;

    const put = (bytes: Uint8Array, then: () => void = () => {}) =>
      socket.send(bytes, target.port, target.address, then);
    const packet = (type: PacketType, counter: number, payload?: Uint8Array) =>
      encodePacket({ type, srcMac, dstMac, sessionKey, counter, payload });

    const finish = (result: MacTelnetResult) => {
      if (done) return;
      done = true;
      clearTimeout(deadline);
      clearTimeout(resendTimer);
      clearTimeout(settleTimer);
      clearInterval(keepalive);
      const close = () => socket.close(() => resolve(result));
      if (!bound) return close();
      try {
        // Supaya router menutup sesinya; hilang pun tak apa.
        put(packet(PacketType.End, sent), close);
      } catch {
        close();
      }
    };
    const fail = (outcome: Failure) =>
      finish({ ok: false, outcome, ...(commandSent ? { sent: true } : {}) });
    const succeed = () => finish({ ok: true, output: clean(screen) });

    const deadline = setTimeout(() => {
      if (!commandAcked) fail('unreachable');
      else if (expect) fail('bad-response');
      else succeed();
    }, request.timeoutMs ?? 20_000);

    const transmit = (attempt: number) => {
      if (!inflight) return;
      put(inflight.bytes);
      resendTimer = setTimeout(
        () => (attempt < RESEND_MS.length ? transmit(attempt + 1) : fail('unreachable')),
        RESEND_MS[attempt] ?? 1000,
      );
    };

    /** Satu paket belum di-ACK pada satu waktu. */
    const pump = () => {
      if (inflight) return;
      const next = queue.shift();
      if (!next) return;
      inflight = {
        ...next,
        bytes: packet(next.type, sent, next.payload),
        end: sent + next.payload.length,
      };
      sent = inflight.end;
      if (next.lastOfCommand) commandSent = true;
      transmit(0);
    };

    const send = (payload: Uint8Array, lastOfCommand = false) => {
      queue.push({ type: PacketType.Data, payload, lastOfCommand });
      pump();
    };

    const acked = (counter: number) => {
      if (!inflight || counter < inflight.end) return;
      const { type, lastOfCommand } = inflight;
      clearTimeout(resendTimer);
      inflight = null;
      if (type === PacketType.Start) {
        keys = srpKeys(randomBytes(32));
        const name = encoder.encode(`${user}${SUFFIX}\0`);
        send(
          concat(control(ControlType.BeginAuth), control(ControlType.Salt, concat(name, keys.pub))),
        );
      }
      if (lastOfCommand) {
        commandAcked = true;
        if (!expect) settleTimer = setTimeout(succeed, SETTLE_MS);
      }
      pump();
    };

    const sendCommand = () => {
      commandQueued = true;
      screen = Buffer.alloc(0);
      const line = encoder.encode(`${command}\r`);
      for (let at = 0; at < line.length; at += CHUNK) {
        send(line.subarray(at, at + CHUNK), at + CHUNK >= line.length);
      }
    };

    const onScreen = (bytes: Uint8Array) => {
      screen = Buffer.concat([screen, bytes]).subarray(-MAX_OUTPUT);
      const shown = clean(screen);
      if (commandQueued) {
        if (expect?.(shown)) succeed();
        return;
      }
      if (shown.includes('Login failed')) return fail('auth-failed');
      if (!loggedIn) return;
      // Tiap pertanyaan dijawab sekali; layar dikosongkan supaya tak terbaca lagi.
      if (!licenseAnswered && shown.includes('[Y/n]:')) {
        licenseAnswered = true;
        screen = Buffer.alloc(0);
        send(encoder.encode('n'));
      } else if (!passwordAnswered && shown.includes('new password>')) {
        passwordAnswered = true;
        screen = Buffer.alloc(0);
        send(encoder.encode('\x03'));
      } else if (shown.includes('] > ')) {
        sendCommand();
      }
    };

    const onData = (payload: Uint8Array) => {
      const { controls, text } = splitPayload(payload);
      for (const { type, data } of controls) {
        if (type === ControlType.Salt && keys && !proofSent) {
          // Kunci publik server (33) lalu salt (16); `srpProof` melempar bila tidak sah.
          const proof = srpProof(keys, data.subarray(0, 33), data.subarray(33), user, password);
          proofSent = true;
          send(
            concat(
              control(ControlType.Password, proof),
              control(ControlType.Username, encoder.encode(`${user}${SUFFIX}`)),
              control(ControlType.TermType, encoder.encode('dumb')),
              control(ControlType.Width, uint16le(4098)),
              control(ControlType.Height, uint16le(512)),
            ),
          );
        } else if (type === ControlType.EndAuth && proofSent) {
          // Bukan tanda sukses: sandi salah baru ditolak sesudahnya lewat teks.
          loggedIn = true;
        }
      }
      if (text.length > 0 && !done) onScreen(text);
    };

    const onMessage = (message: Buffer) => {
      const got = decodePacket(message, { srcMac: dstMac, dstMac: srcMac, sessionKey });
      if (!got || done) return;
      if (got.type === PacketType.Ack) return acked(got.counter);
      if (got.type === PacketType.End) {
        if (commandAcked && !expect) return succeed();
        return fail('bad-response');
      }
      // Data: yang melompati urutan tidak di-ACK (dikirim ulang router), yang berulang di-ACK lalu dibuang.
      if (got.type !== PacketType.Data || got.counter > received) return;
      put(packet(PacketType.Ack, got.counter + got.payload.length));
      // Kirim ulang router boleh menggabung byte lama dan baru: hanya yang baru diproses.
      const fresh = got.payload.subarray(received - got.counter);
      if (fresh.length === 0) return;
      received += fresh.length;
      onData(fresh);
    };

    socket.on('error', () => fail('unreachable'));
    socket.on('message', (message) => {
      try {
        onMessage(message);
      } catch {
        // Masukan router yang tak sah (atau `expect`) tak boleh menjadi uncaught exception di proses utama.
        fail('bad-response');
      }
    });
    // Router tanpa IP menjawab lewat siaran, jadi port lokal = port tujuan; tes memakai port acak.
    socket.bind({ port: request.target ? 0 : PORT, address: request.bindAddress }, () => {
      try {
        bound = true;
        socket.setBroadcast(true);
        keepalive = setInterval(() => put(packet(PacketType.Ack, received)), KEEPALIVE_MS);
        queue.push({ type: PacketType.Start, payload: new Uint8Array(0) });
        pump();
      } catch {
        fail('unreachable');
      }
    });
  });
}
