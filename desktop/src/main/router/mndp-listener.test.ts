import { createSocket, type Socket } from 'node:dgram';
import { afterEach, describe, expect, test } from 'vitest';
import { listenMndp } from './mndp-listener';

// Paket nyata dari router uji (identity "Country Lock - 03", 192.168.88.2).
const FIXTURE =
  '000000070001000664d15440099500050011436f756e747279204c6f636b202d20303300070023372e32322e322028737461626c652920323032362d30342d32322030383a30333a3537000800084d696b726f54696b000a0004fd3e0100000b00094a3646472d58525939000c00085242383530477832000e00010000100010427269646765416c6c2f65746865723500110004c0a858020012000100';

const LOOPBACK = '127.0.0.1';
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function hex(text: string): Buffer {
  return Buffer.from(text, 'hex');
}

/** Paket MNDP minimal: platform MikroTik, softwareId unik, satu alamat IPv4. */
function packetFor(n: number): Buffer {
  const tlv = (type: number, value: Buffer): Buffer => {
    const head = Buffer.alloc(4);
    head.writeUInt16BE(type, 0);
    head.writeUInt16BE(value.length, 2);
    return Buffer.concat([head, value]);
  };
  return Buffer.concat([
    Buffer.alloc(4),
    tlv(8, Buffer.from('MikroTik')),
    tlv(11, Buffer.from(`ID-${n}`)),
    tlv(17, Buffer.from([10, 0, (n >> 8) & 255, n & 255])),
  ]);
}

const sockets: Socket[] = [];

afterEach(async () => {
  for (const socket of sockets.splice(0)) {
    try {
      socket.close();
    } catch {
      // sudah tertutup
    }
  }
});

/** Port UDP bebas di loopback (dibuka lalu ditutup). */
async function freePort(): Promise<number> {
  const socket = createSocket('udp4');
  await new Promise<void>((resolve) => socket.bind(0, LOOPBACK, resolve));
  const { port } = socket.address();
  await new Promise<void>((resolve) => socket.close(resolve));
  return port;
}

function sendTo(port: number, ...messages: Buffer[]): Promise<void> {
  const client = createSocket('udp4');
  sockets.push(client);
  return (async () => {
    for (const message of messages) {
      await new Promise<void>((resolve, reject) =>
        client.send(message, port, LOOPBACK, (error) => (error ? reject(error) : resolve())),
      );
    }
  })();
}

/** Port masih dapat dipakai bind biasa (tanpa reuseAddr) = soket pendengar sudah tertutup. */
async function portIsFree(port: number): Promise<boolean> {
  const socket = createSocket({ type: 'udp4', reuseAddr: false });
  sockets.push(socket);
  return new Promise<boolean>((resolve) => {
    socket.once('error', () => resolve(false));
    socket.bind(port, LOOPBACK, () => resolve(true));
  });
}

describe('listenMndp', () => {
  test('paket nyata terbaca menjadi satu perangkat beralamat 192.168.88.2', async () => {
    const port = await freePort();
    const search = listenMndp({ seconds: 0.5, port, bind: LOOPBACK });
    await sleep(150);
    await sendTo(port, hex(FIXTURE));
    const result = await search;
    expect(result.listening).toBe(true);
    expect(result.devices).toHaveLength(1);
    expect(result.devices[0]?.addresses).toEqual(['192.168.88.2']);
    expect(result.devices[0]?.identity).toBe('Country Lock - 03');
    expect(await portIsFree(port)).toBe(true);
  });

  test('jendela habis tanpa paket = listening true, devices kosong', async () => {
    const port = await freePort();
    const result = await listenMndp({ seconds: 0.15, port, bind: LOOPBACK });
    expect(result).toEqual({ listening: true, devices: [] });
    expect(await portIsFree(port)).toBe(true);
  });

  test('abort menutup lebih awal dan mengembalikan hasil sejauh itu', async () => {
    const port = await freePort();
    const controller = new AbortController();
    const started = Date.now();
    const search = listenMndp({ seconds: 30, signal: controller.signal, port, bind: LOOPBACK });
    await sleep(150);
    await sendTo(port, hex(FIXTURE));
    await sleep(100);
    controller.abort();
    const result = await search;
    expect(Date.now() - started).toBeLessThan(5000);
    expect(result.listening).toBe(true);
    expect(result.devices).toHaveLength(1);
    expect(await portIsFree(port)).toBe(true);
  });

  test('sinyal yang sudah teraborsi = tanpa membuka soket', async () => {
    const port = await freePort();
    const controller = new AbortController();
    controller.abort();
    const result = await listenMndp({
      seconds: 30,
      signal: controller.signal,
      port,
      bind: LOOPBACK,
    });
    expect(result.devices).toEqual([]);
    expect(await portIsFree(port)).toBe(true);
  });

  test('bind gagal = listening false dan tidak ada soket bocor', async () => {
    // Alamat yang bukan milik mesin ini: bind selalu gagal (EADDRNOTAVAIL), apa pun aturan reuse port di OS.
    const port = await freePort();
    const result = await listenMndp({ seconds: 5, port, bind: '203.0.113.77' });
    expect(result).toEqual({ listening: false, devices: [] });
    expect(await portIsFree(port)).toBe(true);
  });

  test('port dipegang soket lain tanpa reuseAddr: tidak crash, dan soket pendengar tertutup', async () => {
    const holder = createSocket({ type: 'udp4', reuseAddr: false });
    sockets.push(holder);
    await new Promise<void>((resolve) => holder.bind(0, LOOPBACK, resolve));
    const { port } = holder.address();
    const result = await listenMndp({ seconds: 0.2, port, bind: LOOPBACK });
    // Windows menolak dengan EACCES, Linux dengan EADDRINUSE: pemegang tanpa reuseAddr tak dapat dibagi.
    expect(result).toEqual({ listening: false, devices: [] });
    holder.close();
    sockets.pop();
    await sleep(50);
    expect(await portIsFree(port)).toBe(true);
  });

  test('maksimal 200 paket diproses, kelebihan dibuang', async () => {
    const port = await freePort();
    const search = listenMndp({ seconds: 1.5, port, bind: LOOPBACK });
    await sleep(150);
    const messages = Array.from({ length: 250 }, (_, n) => packetFor(n + 1));
    await sendTo(port, ...messages);
    const result = await search;
    expect(result.devices.length).toBeLessThanOrEqual(200);
    expect(result.devices.length).toBeGreaterThan(150);
  });
});
