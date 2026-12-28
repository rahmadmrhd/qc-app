import { createSocket, type Socket } from 'node:dgram';
import type { MndpSearch } from '@countrylock/router';
import { afterEach, describe, expect, test } from 'vitest';
import { discoverBlank, type ListenMndpOptions, listenMndp } from './mndp-listener';

// Paket nyata dari router uji (identity "Country Lock - 03", 192.168.88.2).
const FIXTURE =
  '000000070001000664d15440099500050011436f756e747279204c6f636b202d20303300070023372e32322e322028737461626c652920323032362d30342d32322030383a30333a3537000800084d696b726f54696b000a0004fd3e0100000b00094a3646472d58525939000c00085242383530477832000e00010000100010427269646765416c6c2f65746865723500110004c0a858020012000100';

const LOOPBACK = '127.0.0.1';

/** Paket nyata dengan IPv4 di TLV diganti `127.0.0.1` supaya cocok dengan alamat pengirim di loopback. */
const LOOPBACK_FIXTURE = FIXTURE.replace('c0a85802', '7f000001');

function hex(text: string): Buffer {
  return Buffer.from(text, 'hex');
}

/** Paket MNDP minimal: platform MikroTik, softwareId unik, satu alamat IPv4. */
function packetFor(n: number, ipv4: number[] = [127, 0, 0, 1]): Buffer {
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
    tlv(17, Buffer.from(ipv4)),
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

/** Mulai mendengar; `ready` terpenuhi saat soket terikat, `received(n)` saat n pesan sudah diterima pendengar. */
function startListen(options: Omit<ListenMndpOptions, 'bind' | 'onListening' | 'onMessage'>) {
  let markReady!: () => void;
  const ready = new Promise<void>((resolve) => {
    markReady = resolve;
  });
  let count = 0;
  const waiters: Array<{ n: number; resolve: () => void }> = [];
  const search: Promise<MndpSearch> = listenMndp({
    ...options,
    bind: LOOPBACK,
    onListening: markReady,
    onMessage: (received) => {
      count = received;
      for (const waiter of waiters.filter((w) => received >= w.n)) waiter.resolve();
    },
  });
  const received = (n: number): Promise<void> =>
    count >= n ? Promise.resolve() : new Promise((resolve) => waiters.push({ n, resolve }));
  return { search, ready, received };
}

describe('listenMndp', () => {
  test('paket nyata (IPv4 TLV = alamat pengirim) terbaca menjadi satu perangkat', async () => {
    const port = await freePort();
    const { search, ready } = startListen({ seconds: 0.3, port });
    await ready;
    await sendTo(port, hex(LOOPBACK_FIXTURE));
    const result = await search;
    expect(result.listening).toBe(true);
    expect(result.devices).toHaveLength(1);
    expect(result.devices[0]?.addresses).toEqual(['127.0.0.1']);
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
    const { search, ready, received } = startListen({
      seconds: 30,
      signal: controller.signal,
      port,
    });
    await ready;
    const started = Date.now();
    await sendTo(port, hex(LOOPBACK_FIXTURE));
    await received(1);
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
    await new Promise<void>((resolve) => holder.close(resolve));
    sockets.pop();
    expect(await portIsFree(port)).toBe(true);
  });

  test('kelebihan paket dari batas dibuang: dengan batas 3 hanya tiga perangkat pertama yang terbaca', async () => {
    const port = await freePort();
    const controller = new AbortController();
    const { search, ready, received } = startListen({
      seconds: 30,
      signal: controller.signal,
      port,
      maxPackets: 3,
    });
    await ready;
    await sendTo(port, ...[1, 2, 3, 4, 5].map((n) => packetFor(n)));
    await received(5);
    controller.abort();
    const result = await search;
    expect(result.devices.map((d) => d.key).sort()).toEqual(['ID-1', 'ID-2', 'ID-3']);
  });

  test('paket yang IPv4 TLV-nya berbeda dari alamat pengirim dibuang dan tidak dihitung ke batas', async () => {
    const port = await freePort();
    const controller = new AbortController();
    const { search, ready, received } = startListen({
      seconds: 30,
      signal: controller.signal,
      port,
      maxPackets: 2,
    });
    await ready;
    // tiga paket berasal dari 127.0.0.1 tetapi mengaku 10.9.9.9; dua paket sah menyusul
    await sendTo(
      port,
      packetFor(1, [10, 9, 9, 9]),
      packetFor(2, [10, 9, 9, 9]),
      packetFor(3, [10, 9, 9, 9]),
      packetFor(4),
      packetFor(5),
    );
    await received(5);
    controller.abort();
    const result = await search;
    expect(result.devices.map((d) => d.key).sort()).toEqual(['ID-4', 'ID-5']);
    expect(result.devices.every((d) => d.addresses.join() === '127.0.0.1')).toBe(true);
  });

  test('banjir datagram (termasuk 60 KB) tak menambah kerja melewati batas keras; paket sah sebelum batas tetap terbaca', async () => {
    const port = await freePort();
    const controller = new AbortController();
    // batas 5 paket = batas keras 50 datagram
    const { search, ready, received } = startListen({
      seconds: 30,
      signal: controller.signal,
      port,
      maxPackets: 5,
    });
    await ready;
    const flood = Array.from({ length: 100 }, (_, i) => {
      const forged = packetFor(1000 + i, [10, 9, 9, 9]);
      return i % 10 === 0 ? Buffer.concat([forged, Buffer.alloc(60_000)]) : forged;
    });
    // #1 sah, 100 datagram palsu (IPv4 TLV bukan alamat pengirim), lalu #102 sah yang sudah melewati batas keras.
    // Satu per satu dan menunggu diterima: paket 60 KB akan melimpahi buffer terima soket bila dikirim beruntun.
    const all = [packetFor(1), ...flood, packetFor(2)];
    for (const [index, datagram] of all.entries()) {
      await sendTo(port, datagram);
      await received(index + 1);
    }
    controller.abort();
    const result = await search;
    expect(result.devices.map((d) => d.key)).toEqual(['ID-1']);
  });
});

/** Paket MNDP router kosong (MAC, platform, softwareId; IPv4 opsional). */
function blankPacket(n: number, ipv4?: number[]): Buffer {
  const tlv = (type: number, value: Buffer): Buffer => {
    const head = Buffer.alloc(4);
    head.writeUInt16BE(type, 0);
    head.writeUInt16BE(value.length, 2);
    return Buffer.concat([head, value]);
  };
  return Buffer.concat([
    Buffer.alloc(4),
    tlv(1, Buffer.from([2, 0, 0, 0, 0, n])),
    tlv(8, Buffer.from('MikroTik')),
    tlv(11, Buffer.from(`ID-${n}`)),
    tlv(16, Buffer.from('ether2')),
    ...(ipv4 ? [tlv(17, Buffer.from(ipv4))] : []),
  ]);
}

describe('discoverBlank', () => {
  test('meminta penemuan (4 byte nol); menerima tanpa IPv4, membuang IPv4 yang beda dari pengirim', async () => {
    // Router palsu di port lain: tes tak boleh menyiarkan ke jaringan nyata.
    const router = createSocket('udp4');
    sockets.push(router);
    await new Promise<void>((resolve) => router.bind(0, LOOPBACK, resolve));
    const requests: Buffer[] = [];
    router.on('message', (message, remote) => {
      requests.push(message);
      const replies = [
        blankPacket(1),
        blankPacket(2, [127, 0, 0, 1]),
        blankPacket(3, [10, 0, 0, 3]),
      ];
      for (const reply of replies) router.send(reply, remote.port, remote.address);
    });
    const port = await freePort();
    const found = await discoverBlank({
      bindAddress: LOOPBACK,
      routerIp: '127.0.0.1',
      seconds: 0.4,
      port,
      target: { address: LOOPBACK, port: router.address().port },
    });
    expect(requests).toEqual([Buffer.alloc(4)]);
    expect(found?.map((candidate) => [candidate.key, candidate.port])).toEqual([
      ['ID-1', 'ether2'],
      ['ID-2', 'ether2'],
    ]);
    expect(await portIsFree(port)).toBe(true);
  });

  test('soket tak dapat dibuka = null, bukan daftar kosong', async () => {
    const found = await discoverBlank({
      bindAddress: '203.0.113.9',
      routerIp: '10.0.0.1',
      seconds: 0.2,
      port: await freePort(),
      target: { address: LOOPBACK, port: 9 },
    });
    expect(found).toBeNull();
  });
});

describe('listenMndp dengan permintaan penemuan', () => {
  /** Router palsu di loopback yang menjawab tiap permintaan dengan `reply`. */
  async function fakeRouter(reply: Buffer) {
    const router = createSocket('udp4');
    sockets.push(router);
    await new Promise<void>((resolve) => router.bind(0, LOOPBACK, resolve));
    router.on('message', (_message, remote) => router.send(reply, remote.port, remote.address));
    return { address: LOOPBACK, port: router.address().port };
  }

  test.each([
    ['router bundel menjawab: selesai seketika', LOOPBACK, 500],
    ['perangkat lain menjawab: selesai sesudah jeda singkat', '10.0.0.1', 4_000],
  ])('%s', async (_name, routerIp, limitMs) => {
    const target = await fakeRouter(packetFor(1));
    const port = await freePort();
    const started = Date.now();
    const result = await listenMndp({
      seconds: 65,
      port,
      routerIp,
      discover: { bindAddress: LOOPBACK, target },
    });
    expect(Date.now() - started).toBeLessThan(limitMs);
    expect(result.devices[0]?.addresses).toEqual([LOOPBACK]);
    expect(await portIsFree(port)).toBe(true);
  });
});
