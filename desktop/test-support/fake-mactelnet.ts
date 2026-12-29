// Server MAC-Telnet palsu di 127.0.0.1, hanya untuk tes. Sisi server EC-SRP5 diterjemahkan dari
// MarginResearch/mikrotik_authentication `src/winbox_server.py` (Apache-2.0; lihat NOTICE di
// `countrylock/src/router/mactelnet`), dengan paritas validator dari i*G, bukan ditanam 1.

import { randomBytes } from 'node:crypto';
import { createSocket } from 'node:dgram';
import {
  ControlType,
  control,
  encodePacket,
  PacketType,
  splitPayload,
} from '@countrylock/router/mactelnet/packet';
import { curve } from '@countrylock/router/mactelnet/srp';

export const FAKE_ROUTER_MAC = '02:00:00:00:00:01';
export const FAKE_PC_MAC = '02:00:00:00:00:02';
export const PROMPT = '[admin@MikroTik] > ';

export interface FakeMacTelnetOptions {
  password?: string;
  /** Terminal menggemakan baris perintah sebelum jawabannya. */
  echo?: boolean;
  license?: boolean;
  changePassword?: boolean;
  /** Nomor urut datagram (dari 1, dua arah dihitung bersama) yang hilang. */
  drop?: number[];
  /** Tiap datagram server dikirim dua kali. */
  duplicate?: boolean;
  silentAfterLogin?: boolean;
  /** Masukan terminal diterima tanpa ACK, seperti ACK yang tak pernah sampai. */
  deafToInput?: boolean;
  /** Kirim kedua jawaban mengulang awalnya di penghitung lama, seperti data ulang gabungan. */
  overlap?: boolean;
  /** Menimpa kunci publik server (mis. titik di luar kurva). */
  serverKey?: Uint8Array;
  /** Jawaban perintah; `null` = perintah diterima tanpa keluaran. */
  respond?: (command: string) => string | null;
}

export interface FakeMacTelnet {
  port: number;
  /** Perintah utuh yang diterima terminal (data ulang sudah dibuang). */
  commands: string[];
  /** Semua masukan terminal, per paket. */
  inputs: string[];
  /** Nama user apa adanya (dengan akhiran). */
  userNames: string[];
  /** Ukuran tiap datagram klien, termasuk yang dibuang. */
  sizes: number[];
  /** Jumlah login yang buktinya diterima. */
  logins: () => number;
  /** Jumlah paket End dari klien. */
  ends: () => number;
  close: () => Promise<void>;
}

const macBytes = (mac: string) => new Uint8Array(Buffer.from(mac.replaceAll(':', ''), 'hex'));
const text = (value: string) => new TextEncoder().encode(value);
const join = (...parts: Uint8Array[]) => new Uint8Array(Buffer.concat(parts));

export async function startFakeMacTelnet(
  options: FakeMacTelnetOptions = {},
): Promise<FakeMacTelnet> {
  const socket = createSocket('udp4');
  const commands: string[] = [];
  const inputs: string[] = [];
  const userNames: string[] = [];
  const sizes: number[] = [];
  let ends = 0;
  let logins = 0;

  let datagrams = 0;
  const lost = () => {
    datagrams += 1;
    return options.drop?.includes(datagrams) ?? false;
  };

  let peer = 0;
  let sessionKey = 0;
  let received = 0;
  let sent = 0;
  const queue: { type: PacketType; payload: Uint8Array; rewind?: number }[] = [];
  let inflight: { end: number; timer: ReturnType<typeof setInterval> } | null = null;

  const transmit = (type: PacketType, counter: number, payload?: Uint8Array) => {
    const bytes = encodePacket({
      type,
      srcMac: macBytes(FAKE_ROUTER_MAC),
      dstMac: macBytes(FAKE_PC_MAC),
      sessionKey,
      counter,
      payload,
    });
    // Arah server: jenis klien di offset 14, kunci sesi di offset 16.
    const wire = Buffer.from(bytes);
    wire.set(bytes.subarray(16, 18), 14);
    wire.set(bytes.subarray(14, 16), 16);
    for (let i = 0; i < (options.duplicate ? 2 : 1); i += 1) {
      if (!lost()) socket.send(wire, peer, '127.0.0.1');
    }
  };

  const pump = () => {
    if (inflight) return;
    const next = queue.shift();
    if (!next) return;
    const counter = sent - (next.rewind ?? 0);
    sent = counter + next.payload.length;
    transmit(next.type, counter, next.payload);
    if (next.type === PacketType.End) return;
    inflight = {
      end: sent,
      timer: setInterval(() => transmit(next.type, counter, next.payload), 40),
    };
  };

  const send = (payload: Uint8Array, type: PacketType = PacketType.Data) => {
    let at = 0;
    do {
      queue.push({ type, payload: payload.subarray(at, at + 1000) });
      at += 1000;
    } while (at < payload.length);
    pump();
  };

  const reset = () => {
    if (inflight) clearInterval(inflight.timer);
    inflight = null;
    queue.length = 0;
    received = 0;
    sent = 0;
  };

  // EC-SRP5 sisi server.
  const b = curve.toBigInt(randomBytes(32));
  const salt = new Uint8Array(randomBytes(16));
  let validator = 0n;
  let proof = '';

  const publicKey = (user: string, clientKey: Uint8Array) => {
    validator = curve.toBigInt(
      curve.sha256(salt, curve.sha256(text(`${user}:${options.password ?? ''}`))),
    );
    const verifier = curve.multiply(validator, curve.G);
    const gamma = curve.redp1(curve.montgomeryX(verifier), false);
    const point = curve.add(curve.multiply(b, curve.G), gamma);
    const key =
      options.serverKey ??
      new Uint8Array([...curve.montgomeryX(point), Number((point?.y ?? 0n) & 1n)]);

    const clientX = clientKey.subarray(0, 32);
    const client = curve.liftX(curve.toBigInt(clientX), clientKey[32] !== 0);
    const j = curve.sha256(clientX, key.subarray(0, 32));
    const sum = curve.add(curve.multiply(curve.toBigInt(j), verifier), client);
    proof = Buffer.from(curve.sha256(j, curve.montgomeryX(curve.multiply(b, sum)))).toString('hex');
    return join(key, salt);
  };

  let waiting: 'license' | 'password' | 'command' = 'command';
  let line = '';

  const advance = (stage: 'start' | 'license' | 'password') => {
    if (stage === 'start' && options.license) {
      waiting = 'license';
      send(text('Do you want to see the software license? [Y/n]: '));
    } else if (stage !== 'password' && options.changePassword) {
      waiting = 'password';
      send(text('Change your password\r\nnew password> '));
    } else {
      waiting = 'command';
      send(text(`\r\n\u001b[1mMikroTik\u001b[0m RouterOS 7\r\n\r\n${PROMPT}`));
    }
  };

  const terminal = (input: string) => {
    inputs.push(input);
    if (waiting === 'license') {
      if (input === 'n') advance('license');
      return;
    }
    if (waiting === 'password') {
      if (input === '\x03') advance('password');
      return;
    }
    line += input;
    if (!line.endsWith('\r')) return;
    const command = line.slice(0, -1);
    line = '';
    commands.push(command);
    const answer = options.respond ? options.respond(command) : 'ok';
    if (answer === null) return;
    const echo = options.echo ? `${PROMPT}${command}\r\n` : '';
    const reply = text(`${echo}${answer}\r\n${PROMPT}`);
    if (!options.overlap) return send(reply);
    queue.push({ type: PacketType.Data, payload: reply.subarray(0, 4) });
    queue.push({ type: PacketType.Data, payload: reply, rewind: 4 });
    pump();
  };

  const data = (payload: Uint8Array) => {
    const { controls, text: typed } = splitPayload(payload);
    const find = (type: ControlType) => controls.find((entry) => entry.type === type)?.data;
    const hello = find(ControlType.Salt);
    const answer = find(ControlType.Password);
    if (hello) {
      const zero = hello.indexOf(0);
      const name = Buffer.from(hello.subarray(0, zero)).toString();
      userNames.push(name);
      const key = publicKey(name.split('+')[0] ?? '', hello.subarray(zero + 1));
      send(control(ControlType.Salt, key));
    } else if (answer) {
      send(control(ControlType.EndAuth));
      if (Buffer.from(answer).toString('hex') !== proof) {
        send(text('Login failed, incorrect username or password\r\n'));
        send(new Uint8Array(0), PacketType.End);
      } else {
        logins += 1;
        if (!options.silentAfterLogin) advance('start');
      }
    } else if (typed.length > 0) {
      terminal(Buffer.from(typed).toString());
    }
  };

  socket.on('message', (message, remote) => {
    sizes.push(message.length);
    if (lost()) return;
    const type = message[1] as PacketType;
    const counter = message.readUInt32BE(18);
    peer = remote.port;
    if (type === PacketType.Start) {
      if (sessionKey !== message.readUInt16BE(14)) reset();
      sessionKey = message.readUInt16BE(14);
      transmit(PacketType.Ack, 0);
    } else if (type === PacketType.Ack) {
      if (inflight && counter >= inflight.end) {
        clearInterval(inflight.timer);
        inflight = null;
        pump();
      }
    } else if (type === PacketType.End) {
      ends += 1;
      reset();
    } else if (counter <= received) {
      const payload = new Uint8Array(message.subarray(22));
      if (options.deafToInput && splitPayload(payload).text.length > 0) return;
      transmit(PacketType.Ack, counter + payload.length);
      if (counter < received) return;
      received += payload.length;
      data(payload);
    }
  });

  await new Promise<void>((resolve) => socket.bind(0, '127.0.0.1', resolve));

  return {
    port: socket.address().port,
    commands,
    inputs,
    userNames,
    sizes,
    logins: () => logins,
    ends: () => ends,
    close: () => {
      reset();
      return new Promise<void>((resolve) => socket.close(() => resolve()));
    },
  };
}
