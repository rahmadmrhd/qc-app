// Tes `applyStep`/`applyPlan` (langkah 3, terapkan) atas server HTTP palsu NYATA (`fake-router-rest.ts`, diperluas
// langkah ini) -- bukan `fetchImpl` yang sepenuhnya palsu, supaya urutan dan bentuk permintaan REST (metode, jalur,
// badan) benar-benar teruji, bukan sekadar diasumsikan benar oleh level yang sama yang menulisnya.

import type { ApplyStep } from '@countrylock/router';
import { buildApplyPlan, diffRouter } from '@countrylock/router';
import { afterEach, describe, expect, test } from 'vitest';
import { type FakeRouterRest, startFakeRouterRest } from '../../../test-support/fake-router-rest';
import { applyPlan, applyStep } from './apply-client';
import { PATH_NAT, readRouterInventory } from './inventory-client';

const HOST = '127.0.0.1';

const PATH_BRIDGES = '/rest/interface/bridge';
const PATH_ADDRESSES = '/rest/ip/address';
const PATH_POOLS = '/rest/ip/pool';
const PATH_DHCP_SERVERS = '/rest/ip/dhcp-server';

let servers: FakeRouterRest[] = [];

afterEach(async () => {
  await Promise.all(servers.map((s) => s.close()));
  servers = [];
});

async function start(
  handler: (
    path: string,
  ) => import('../../../test-support/fake-router-rest').FakeMode | undefined = () => undefined,
  data: import('../../../test-support/fake-router-rest').FakeRouterData = {},
): Promise<FakeRouterRest> {
  const server = await startFakeRouterRest(handler, data);
  servers.push(server);
  return server;
}

function methods(server: FakeRouterRest): string[] {
  return server.requests.map((r) => `${r.method} ${r.path}`);
}

function optsFor(server: { port: number }) {
  return { host: HOST, port: server.port, username: 'admin', password: 'x', timeoutMs: 2000 };
}

describe('applyStep: dispatch dasar PUT/PATCH/DELETE', () => {
  test('op:add -> PUT koleksi tanpa id; op:update -> PATCH .id; op:remove -> DELETE .id', async () => {
    const addServer = await start();
    const addStep: ApplyStep = {
      op: 'add',
      type: 'bridge',
      key: 'br1',
      payload: { name: 'br1', disabled: 'false' },
    };
    const addResult = await applyStep(optsFor(addServer), addStep);
    expect(addResult).toEqual({ ok: true });
    expect(methods(addServer)).toEqual(['PUT /rest/interface/bridge']);
    expect(addServer.records(PATH_BRIDGES)).toEqual([
      { '.id': '*1', name: 'br1', disabled: 'false' },
    ]);

    const updateServer = await start(undefined, {
      bridges: [{ '.id': '*10', name: 'br2', disabled: 'false' }],
    });
    const updateStep: ApplyStep = {
      op: 'update',
      type: 'bridge',
      key: 'br2',
      actualId: '*10',
      payload: { disabled: 'true' },
      expectedActual: { name: 'br2', disabled: 'false' },
    };
    const updateResult = await applyStep(optsFor(updateServer), updateStep);
    expect(updateResult).toEqual({ ok: true });
    // Pengecekan sebelum menulis (K7): GET lebih dulu, lalu PATCH ke jalur ber-`.id` yang SAMA.
    expect(methods(updateServer)).toEqual([
      'GET /rest/interface/bridge/*10',
      'PATCH /rest/interface/bridge/*10',
    ]);
    expect(updateServer.records(PATH_BRIDGES)).toEqual([
      { '.id': '*10', name: 'br2', disabled: 'true' },
    ]);

    const removeServer = await start(undefined, {
      bridges: [{ '.id': '*20', name: 'br3', disabled: 'false' }],
    });
    const removeStep: ApplyStep = {
      op: 'remove',
      type: 'bridge',
      key: 'br3',
      actualId: '*20',
      payload: {},
      expectedActual: { name: 'br3', disabled: 'false' },
    };
    const removeResult = await applyStep(optsFor(removeServer), removeStep);
    expect(removeResult).toEqual({ ok: true });
    expect(methods(removeServer)).toEqual([
      'GET /rest/interface/bridge/*20',
      'DELETE /rest/interface/bridge/*20',
    ]);
    expect(removeServer.records(PATH_BRIDGES)).toEqual([]);
  });
});

// Perbaikan putaran review Task 4 (temuan Important: `verifyEcho` dihapus): sukses tulis kini status 2xx APA PUN,
// BUKAN status eksak (`201` untuk `PUT`, dst.) -- router boleh menjawab status 2xx mana pun untuk tulis yang
// SUNGGUH berhasil (bentuk REST RouterOS §5.2a belum diverifikasi di router nyata). `fetchImpl` di sini menukar
// `201` nyata server palsu jadi `200` SEBELUM `applyStep` melihatnya, membuktikan jalur itu tak menolaknya.
describe('applyStep: sukses tulis = status 2xx APA PUN, bukan status eksak', () => {
  test('PUT yang (lewat fetchImpl) dijawab 200, bukan 201 -- tetap ok:true', async () => {
    const server = await start();
    const relaxed: typeof fetch = async (input, init) => {
      const response = await fetch(input, init);
      if (init?.method === 'PUT' && response.status === 201) {
        return new Response(await response.text(), { status: 200, headers: response.headers });
      }
      return response;
    };
    const step: ApplyStep = {
      op: 'add',
      type: 'bridge',
      key: 'br1',
      payload: { name: 'br1', disabled: 'false' },
    };
    const result = await applyStep({ ...optsFor(server), fetchImpl: relaxed }, step);
    expect(result).toEqual({ ok: true });
    expect(server.records(PATH_BRIDGES)).toHaveLength(1);
  });
});

// Perbaikan putaran review (lanjutan): pemanggil `applyStep` sekarang mendapat `detail` RouterOS (§5.2a: badan
// galat `{"error":<kode>,"message":<pesan>,"detail":<alasan>}`) lewat `StepOutcome.routerDetail` -- FIELD
// TERPISAH dari `reason` (yang tetap kode internal tetap: `changed-since-review`/`pool-in-use`/dst., bukan teks
// bebas RouterOS) -- operator yang menulis ke router nyata butuh tahu MENGAPA tulisnya ditolak.
describe('applyStep: detail galat 4xx ikut terbawa ke routerDetail', () => {
  test('PUT yang dijawab 400 ber-detail -> routerDetail = detail (bukan message), reason TETAP kode tulis', async () => {
    const server = await start((path) => (path === PATH_BRIDGES ? 'bad-request' : undefined));
    const step: ApplyStep = {
      op: 'add',
      type: 'bridge',
      key: 'br1',
      payload: { name: 'br1', disabled: 'false' },
    };
    const result = await applyStep(optsFor(server), step);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.routerDetail).toBe('nilai field tidak valid');
      expect(result.reason).toBeUndefined();
    }
  });

  test('galat generik TANPA detail (hanya message) -> routerDetail = message', async () => {
    const server = await start((path) => (path === PATH_BRIDGES ? 'forbidden' : undefined));
    const step: ApplyStep = {
      op: 'add',
      type: 'bridge',
      key: 'br1',
      payload: { name: 'br1', disabled: 'false' },
    };
    const result = await applyStep(optsFor(server), step);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.outcome).toBe('auth-failed');
      expect(result.routerDetail).toBe('Forbidden');
    }
  });
});

describe('applyStep: pengecekan sebelum menulis (K7)', () => {
  test('update: GET .id sebelum PATCH -- 404 (objek sudah hilang) berhenti tanpa PATCH', async () => {
    const server = await start(undefined, { addresses: [] });
    const step: ApplyStep = {
      op: 'update',
      type: 'address',
      key: '192.168.1.5/24@br1',
      actualId: '*5',
      payload: { disabled: 'true' },
      expectedActual: { address: '192.168.1.5/24', interface: 'br1', disabled: 'false' },
    };
    const result = await applyStep(optsFor(server), step);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.atStep).toBe(step);
      expect(result.reason).toBe('changed-since-review');
    }
    expect(methods(server)).toEqual(['GET /rest/ip/address/*5']);
  });

  test('remove: GET .id sebelum DELETE -- hasil beda dari expectedActual berhenti tanpa DELETE', async () => {
    const server = await start(undefined, {
      addresses: [{ '.id': '*5', address: '192.168.1.5/24', interface: 'br1', disabled: 'true' }],
    });
    const step: ApplyStep = {
      op: 'remove',
      type: 'address',
      key: '192.168.1.5/24@br1',
      actualId: '*5',
      payload: {},
      // expectedActual (ditinjau operator) bilang disabled:false, tapi router SEKARANG bilang disabled:true.
      expectedActual: { address: '192.168.1.5/24', interface: 'br1', disabled: 'false' },
    };
    const result = await applyStep(optsFor(server), step);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('changed-since-review');
    expect(methods(server)).toEqual(['GET /rest/ip/address/*5']);
    // Record tak tersentuh.
    expect(server.records(PATH_ADDRESSES)).toEqual([
      { '.id': '*5', address: '192.168.1.5/24', interface: 'br1', disabled: 'true' },
    ]);
  });

  test('add: TIDAK PERNAH melakukan pengecekan sebelum menulis -- hanya satu PUT, tanpa GET', async () => {
    const server = await start();
    const step: ApplyStep = {
      op: 'add',
      type: 'address',
      key: '192.168.1.6/24@br1',
      payload: { address: '192.168.1.6/24', interface: 'br1', disabled: 'false' },
    };
    const result = await applyStep(optsFor(server), step);
    expect(result).toEqual({ ok: true });
    expect(methods(server)).toEqual(['PUT /rest/ip/address']);
  });
});

describe('applyStep: sub-operasi pool (K4)', () => {
  test('dhcpServer op:add ber-pool: pool DULU (dicari lalu PUT baru), baru dhcpServer; urutan permintaan benar', async () => {
    const server = await start();
    const step: ApplyStep = {
      op: 'add',
      type: 'dhcpServer',
      key: 'dhcp1',
      payload: {
        name: 'dhcp1',
        interface: 'bridge1',
        'lease-time': '1m',
        'address-pool': 'cl-dhcp1-pool',
      },
      pool: { name: 'cl-dhcp1-pool', ranges: '10.0.0.10-10.0.0.20' },
    };
    const result = await applyStep(optsFor(server), step);
    expect(result).toEqual({ ok: true });
    expect(methods(server)).toEqual([
      'GET /rest/ip/pool', // cari pool menurut nama -- tak ada
      'PUT /rest/ip/pool', // buat baru
      'PUT /rest/ip/dhcp-server', // BARU KEMUDIAN payload DHCP Server
    ]);
    expect(server.records(PATH_POOLS)).toEqual([
      { '.id': '*1', name: 'cl-dhcp1-pool', ranges: '10.0.0.10-10.0.0.20' },
    ]);
    expect(server.records(PATH_DHCP_SERVERS)).toEqual([
      {
        '.id': '*2',
        name: 'dhcp1',
        interface: 'bridge1',
        'lease-time': '1m',
        'address-pool': 'cl-dhcp1-pool',
      },
    ]);
  });

  test('dhcpServer step ber-pool: pool gagal ditulis -> payload dhcpServer TIDAK PERNAH dikirim, langkah gagal', async () => {
    const server = await start((path) => (path === PATH_POOLS ? 'error' : undefined));
    const step: ApplyStep = {
      op: 'add',
      type: 'dhcpServer',
      key: 'dhcp1',
      payload: {
        name: 'dhcp1',
        interface: 'bridge1',
        'lease-time': '1m',
        'address-pool': 'cl-dhcp1-pool',
      },
      pool: { name: 'cl-dhcp1-pool', ranges: '10.0.0.10-10.0.0.20' },
    };
    const result = await applyStep(optsFor(server), step);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.atStep).toBe(step);
    // Permintaan ke koleksi DHCP Server TIDAK PERNAH terjadi.
    expect(server.requests.some((r) => r.path.startsWith(PATH_DHCP_SERVERS))).toBe(false);
    expect(server.records(PATH_DHCP_SERVERS)).toEqual([]);
  });

  test('dhcpServer op:update ber-pool YANG SUDAH ADA dan rentangnya sama -> pool dilewati (tanpa PATCH), tetap menulis dhcpServer', async () => {
    const server = await start(undefined, {
      pools: [{ '.id': '*9', name: 'cl-dhcp1-pool', ranges: '10.0.0.10-10.0.0.20' }],
      dhcpServers: [
        {
          '.id': '*4',
          name: 'dhcp1',
          interface: 'bridge1',
          'lease-time': '1m',
          'address-pool': 'cl-dhcp1-pool',
        },
      ],
    });
    const step: ApplyStep = {
      op: 'update',
      type: 'dhcpServer',
      key: 'dhcp1',
      actualId: '*4',
      payload: { 'lease-time': '2m' },
      expectedActual: {
        name: 'dhcp1',
        interface: 'bridge1',
        'lease-time': '1m',
        'address-pool': 'cl-dhcp1-pool',
      },
      pool: { name: 'cl-dhcp1-pool', ranges: '10.0.0.10-10.0.0.20' },
    };
    const result = await applyStep(optsFor(server), step);
    expect(result).toEqual({ ok: true });
    expect(methods(server)).toEqual([
      'GET /rest/ip/dhcp-server/*4', // K7 pre-write check pada objek dhcpServer utama
      'GET /rest/ip/pool', // cari pool -- ADA, rentang sudah sama
      'PATCH /rest/ip/dhcp-server/*4', // langsung payload dhcpServer, TANPA PATCH/PUT pool
    ]);
    expect(server.records(PATH_POOLS)).toEqual([
      { '.id': '*9', name: 'cl-dhcp1-pool', ranges: '10.0.0.10-10.0.0.20' },
    ]);
  });

  test('dhcpServer op:update ber-pool YANG SUDAH ADA tapi rentangnya beda, field dhcpServer SENDIRI sama -- pool di-PATCH lewat .id-nya, PATCH dhcpServer kosong DILEWATI', async () => {
    const server = await start(undefined, {
      pools: [{ '.id': '*9', name: 'cl-dhcp1-pool', ranges: '10.0.0.10-10.0.0.20' }],
      dhcpServers: [
        {
          '.id': '*4',
          name: 'dhcp1',
          interface: 'bridge1',
          'lease-time': '1m',
          'address-pool': 'cl-dhcp1-pool',
        },
      ],
    });
    const step: ApplyStep = {
      op: 'update',
      type: 'dhcpServer',
      key: 'dhcp1',
      actualId: '*4',
      // `payload` KOSONG -- hanya `ranges` pool yang beda (lihat `pool` di bawah), field dhcpServer MILIKNYA
      // SENDIRI (name/interface/lease-time/address-pool) semuanya sudah sama dengan `expectedActual`.
      payload: {},
      expectedActual: {
        name: 'dhcp1',
        interface: 'bridge1',
        'lease-time': '1m',
        'address-pool': 'cl-dhcp1-pool',
      },
      pool: { name: 'cl-dhcp1-pool', ranges: '10.0.0.30-10.0.0.40' },
    };
    const result = await applyStep(optsFor(server), step);
    expect(result).toEqual({ ok: true });
    // Perbaikan putaran review (lanjutan): TANPA `PATCH /rest/ip/dhcp-server/*4` di akhir -- `payload`-nya kosong,
    // jadi tulisan ke koleksinya sendiri DILEWATI sepenuhnya; tulisan SUNGGUHAN sudah terjadi lewat pool.
    expect(methods(server)).toEqual([
      'GET /rest/ip/dhcp-server/*4',
      'GET /rest/ip/pool',
      'PATCH /rest/ip/pool/*9',
    ]);
    expect(
      server.requests.some((r) => r.path.startsWith(PATH_DHCP_SERVERS) && r.method !== 'GET'),
    ).toBe(false);
    expect(server.records(PATH_POOLS)).toEqual([
      { '.id': '*9', name: 'cl-dhcp1-pool', ranges: '10.0.0.30-10.0.0.40' },
    ]);
    // dhcpServer sendiri TAK TERSENTUH (field-nya memang sudah sama sebelum apply).
    expect(server.records(PATH_DHCP_SERVERS)).toEqual([
      {
        '.id': '*4',
        name: 'dhcp1',
        interface: 'bridge1',
        'lease-time': '1m',
        'address-pool': 'cl-dhcp1-pool',
      },
    ]);
  });

  test('dhcpServer op:add ber-pool: payload SELALU lengkap, guard PATCH-kosong tak berlaku', async () => {
    const server = await start();
    const step: ApplyStep = {
      op: 'add',
      type: 'dhcpServer',
      key: 'dhcp2',
      payload: {
        name: 'dhcp2',
        interface: 'bridge2',
        'lease-time': '1m',
        'address-pool': 'cl-dhcp2-pool',
      },
      pool: { name: 'cl-dhcp2-pool', ranges: '10.0.1.10-10.0.1.20' },
    };
    const result = await applyStep(optsFor(server), step);
    expect(result).toEqual({ ok: true });
    expect(methods(server)).toEqual([
      'GET /rest/ip/pool',
      'PUT /rest/ip/pool',
      'PUT /rest/ip/dhcp-server', // guard hanya untuk op:'update'; add SELALU dikirim.
    ]);
  });
});

describe('applyStep: pengecekan pool yatim (K8)', () => {
  test('remove type:pool: ADA entri dhcp-server yang masih merujuk pool -> batalkan, TANPA DELETE', async () => {
    const server = await start(undefined, {
      pools: [{ '.id': '*9', name: 'cl-old-pool', ranges: '10.0.0.1-10.0.0.9' }],
      dhcpServers: [
        {
          '.id': '*4',
          name: 'dhcp1',
          interface: 'bridge1',
          'lease-time': '1m',
          'address-pool': 'cl-old-pool',
        },
      ],
    });
    const step: ApplyStep = {
      op: 'remove',
      type: 'pool',
      key: 'cl-old-pool',
      actualId: '*9',
      payload: {},
      expectedActual: { name: 'cl-old-pool', ranges: '10.0.0.1-10.0.0.9' },
    };
    const result = await applyStep(optsFor(server), step);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('pool-in-use');
    expect(server.requests.some((r) => r.method === 'DELETE')).toBe(false);
    expect(server.records(PATH_POOLS)).toEqual([
      { '.id': '*9', name: 'cl-old-pool', ranges: '10.0.0.1-10.0.0.9' },
    ]);
  });

  test('remove type:pool: TAK ADA entri dhcp-server yang merujuk pool -> lanjut DELETE', async () => {
    const server = await start(undefined, {
      pools: [{ '.id': '*9', name: 'cl-old-pool', ranges: '10.0.0.1-10.0.0.9' }],
      dhcpServers: [],
    });
    const step: ApplyStep = {
      op: 'remove',
      type: 'pool',
      key: 'cl-old-pool',
      actualId: '*9',
      payload: {},
      expectedActual: { name: 'cl-old-pool', ranges: '10.0.0.1-10.0.0.9' },
    };
    const result = await applyStep(optsFor(server), step);
    expect(result).toEqual({ ok: true });
    expect(methods(server)).toEqual([
      'GET /rest/ip/pool/*9', // K7
      'GET /rest/ip/dhcp-server', // K8
      'DELETE /rest/ip/pool/*9',
    ]);
    expect(server.records(PATH_POOLS)).toEqual([]);
  });
});

describe('applyPlan: eksekusi berurutan dan progres', () => {
  test('berhenti pada kegagalan pertama; completed/failedAt/remaining dan onProgress sesuai posisi', async () => {
    let putCount = 0;
    const server = await start((path) => {
      if (path !== PATH_BRIDGES) return undefined;
      putCount++;
      return putCount === 2 ? 'error' : undefined;
    });
    const plan: ApplyStep[] = [
      { op: 'add', type: 'bridge', key: 'br1', payload: { name: 'br1', disabled: 'false' } },
      { op: 'add', type: 'bridge', key: 'br2', payload: { name: 'br2', disabled: 'false' } },
      { op: 'add', type: 'bridge', key: 'br3', payload: { name: 'br3', disabled: 'false' } },
    ];
    const progressCalls: Array<{ done: ApplyStep[]; remaining: ApplyStep[] }> = [];
    const result = await applyPlan(optsFor(server), plan, (done, remaining) => {
      progressCalls.push({ done, remaining });
    });
    expect(result.completed).toEqual([plan[0]]);
    expect(result.failedAt).toBe(plan[1]);
    expect(result.remaining).toEqual([plan[2]]);
    // Berurutan, BUKAN paralel: langkah 3 (br3) tak pernah dicoba -- hanya 2 PUT dikirim.
    expect(methods(server)).toEqual(['PUT /rest/interface/bridge', 'PUT /rest/interface/bridge']);

    expect(progressCalls).toHaveLength(2);
    expect(progressCalls[0]).toEqual({ done: [plan[0]], remaining: [plan[1], plan[2]] });
    // Panggilan `onProgress` TERAKHIR sama persis dengan `completed`/`remaining` hasil akhir.
    expect(progressCalls[1]).toEqual({ done: result.completed, remaining: result.remaining });
  });

  test('plan kosong -> selesai tanpa permintaan apa pun dan tanpa panggilan onProgress', async () => {
    const server = await start();
    let calls = 0;
    const result = await applyPlan(optsFor(server), [], () => {
      calls++;
    });
    expect(result).toEqual({ completed: [], failedAt: null, remaining: [] });
    expect(calls).toBe(0);
    expect(server.requests).toHaveLength(0);
  });

  test('plan yang seluruhnya sukses -> completed berisi semua langkah, failedAt null, remaining kosong', async () => {
    const server = await start();
    const plan: ApplyStep[] = [
      { op: 'add', type: 'bridge', key: 'br1', payload: { name: 'br1', disabled: 'false' } },
      { op: 'add', type: 'bridge', key: 'br2', payload: { name: 'br2', disabled: 'false' } },
    ];
    const result = await applyPlan(optsFor(server), plan, () => undefined);
    expect(result).toEqual({ completed: plan, failedAt: null, remaining: [] });
  });
});

// Temuan Task 4 (DIAMKAN, bukan diperbaiki di sini -- lihat laporan): `natFields` (apply-plan.ts, Task 3, SUDAH
// MERGE) menulis `chain: value.kind` ('src-nat'/'dst-nat', dengan strip) ke badan PUT/PATCH, tetapi RouterOS NYATA
// memakai `chain: 'srcnat'/'dstnat'` (TANPA strip, dikonfirmasi `mapNat` di `inventory-client.ts`: `chain !==
// 'srcnat' && chain !== 'dstnat'`). Akibatnya pengecekan-sebelum-tulis (K7) untuk NAT update/remove akan SELALU
// gagal "changed-since-review" (expectedActual.chain tak pernah cocok dengan hasil GET yang chain-nya 'srcnat'),
// dan `add` akan menulis `chain: 'src-nat'` yang salah ke router sungguhan. Tes ini membuktikan perilaku `applyStep`
// yang BENAR terhadap data seperti itu (gagal tertutup, bukan menulis data yang salah secara diam-diam) -- bukan
// bukti bahwa `natFields` sendiri benar.
describe('applyStep: NAT -- bukti perilaku apa adanya (lihat catatan di atas)', () => {
  test('update NAT: expectedActual.chain "src-nat" tak pernah cocok dengan chain RouterOS nyata "srcnat" -> gagal tertutup, tanpa PATCH', async () => {
    const server = await start(undefined, {
      nat: [
        {
          '.id': '*6',
          chain: 'srcnat',
          'dst-address': '192.168.1.0/24',
          'to-addresses': '1.2.3.4',
        },
      ],
    });
    const step: ApplyStep = {
      op: 'update',
      type: 'nat',
      key: 'src-nat@192.168.1.0/24',
      actualId: '*6',
      payload: { disabled: 'true' },
      expectedActual: {
        chain: 'src-nat',
        'dst-address': '192.168.1.0/24',
        'to-addresses': '1.2.3.4',
        disabled: 'false',
      },
    };
    const result = await applyStep(optsFor(server), step);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('changed-since-review');
    expect(server.requests.some((r) => r.method === 'PATCH')).toBe(false);
  });
});

describe('applyStep: data router tak dipercaya -- tak pernah ditempel mentah ke URL', () => {
  test('actualId yang bukan `*<heksadesimal>` ditolak SEBELUM permintaan apa pun dikirim', async () => {
    const bad = ['1', '*1/x', '%2A1', '', '*'];
    for (const actualId of bad) {
      const server = await start();
      const step: ApplyStep = {
        op: 'update',
        type: 'bridge',
        key: 'br1',
        actualId,
        payload: { disabled: 'true' },
        expectedActual: { name: 'br1', disabled: 'false' },
      };
      const result = await applyStep(optsFor(server), step);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.reason).toBe('changed-since-review');
      // TAK ADA permintaan sama sekali -- `actualId` tak sah tak pernah ditempel ke jalur mana pun.
      expect(server.requests).toHaveLength(0);
    }
  });

  test('pool.ranges kosong (belum terhitung) ditolak SEBELUM permintaan apa pun dikirim', async () => {
    const server = await start();
    const step: ApplyStep = {
      op: 'add',
      type: 'dhcpServer',
      key: 'dhcp1',
      payload: {
        name: 'dhcp1',
        interface: 'bridge1',
        'lease-time': '1m',
        'address-pool': 'cl-dhcp1-pool',
      },
      pool: { name: 'cl-dhcp1-pool', ranges: '' },
    };
    const result = await applyStep(optsFor(server), step);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('pool-ranges-missing');
    expect(server.requests).toHaveLength(0);
  });
});

// Perbaikan putaran review Task 4 (temuan Minor #5): `fake-router-rest.ts` menolak `PUT`/`PATCH` tanpa
// `content-type: application/json` dengan `415` -- `apply-client.ts` sendiri SELALU mengirim header itu dengan
// benar (lihat `sendRouterRequest`), jadi jalur ini tak pernah tersentuh lewat `applyStep`; tes ini memukul server
// palsu LANGSUNG lewat `fetch` biasa untuk membuktikan perilakunya nyata, bukan cuma diasumsikan.
describe('fake-router-rest: 415 pada PUT/PATCH tanpa content-type application/json', () => {
  test('PUT /rest/interface/bridge tanpa content-type -> 415', async () => {
    const server = await start();
    const response = await fetch(`http://${HOST}:${server.port}${PATH_BRIDGES}`, {
      method: 'PUT',
      body: JSON.stringify({ name: 'br1' }),
    });
    expect(response.status).toBe(415);
    await response.body?.cancel();
  });
});

// Perbaikan putaran review Task 4: tes regresi lintas-task (K7 blocking finding -- Task 3's `natFields` dulu salah,
// sudah diperbaiki `70b192c7`). Memanggil FUNGSI NYATA dari SETIAP task (1: `ClRouterDesired`/`ClNat` bentuk
// fixture; 2: `readRouterInventory`; 3: `diffRouter`/`buildApplyPlan`; 4: `applyPlan` milik berkas ini sendiri)
// berurutan lewat server HTTP palsu yang SAMA, dua kali (sebelum dan sesudah menerapkan): membuktikan lapisan
// baca/tulis/selisih kodebase ini SALING SEPAKAT satu sama lain untuk tiga jenis field yang pernah salah
// (bridge disabled, NAT chain/action, dhcpServer+pool) -- TIDAK membuktikan apa pun tentang RouterOS NYATA
// (server palsu ini masih sekadar tiruan HTTP atas bentuk REST yang didokumentasikan, §5.2a; itu tetap menunggu
// uji router sungguhan seperti sudah dicatat spek).
describe('round-trip lintas-task: baca -> selisih -> terapkan -> baca ulang -> selisih bersih', () => {
  test('bridge disabled diaktifkan kembali, NAT to-addresses diperbaiki, dhcpServer+pool baru ditambah -> diff bersih', async () => {
    const server = await start(undefined, {
      bridges: [{ '.id': '*1', name: 'br1', disabled: 'true' }],
      addresses: [],
      pools: [],
      dhcpServers: [],
      dhcpNetworks: [],
      nat: [
        {
          '.id': '*6',
          chain: 'dstnat',
          'dst-address': '192.168.1.50',
          'to-addresses': '10.0.0.99',
        },
      ],
    });

    const desired = {
      routerDesired: {
        bridges: [{ name: 'br1' }],
        addresses: [],
        dhcpServers: [
          {
            name: 'dhcp1',
            bridge: 'br1',
            poolLabel: 'mikrotik-only' as const,
            leaseTime: '1m',
            lockedAddress: '10.0.0.5',
          },
        ],
        dhcpNetworks: [],
      },
      nat: [{ srcNat: null, dstNat: { dstAddress: '192.168.1.50', toAddresses: '10.0.0.9' } }],
      network: { computerIp: '10.0.0.1', prefixLength: 24 },
    };

    // 1) Baca (Task 2, fungsi nyata).
    const before = await readRouterInventory(optsFor(server));
    expect(before.ok).toBe(true);
    if (!before.ok) return;

    // 2) Selisih (Task 3, fungsi nyata) -- tiga perbedaan: bridge disabled, NAT to-addresses, dhcpServer hilang.
    const diffBefore = diffRouter(desired, before.inventory);
    expect(diffBefore.clean).toBe(false);
    expect(diffBefore.bridges.map((i) => i.kind)).toEqual(['differs']);
    expect(diffBefore.nat.map((i) => i.kind)).toEqual(['differs']);
    expect(diffBefore.dhcpServers.map((i) => i.kind)).toEqual(['missing']);

    // 3) Rencana (Task 3, fungsi nyata).
    const plan = buildApplyPlan(diffBefore, before.inventory, '203.0.113.1');
    expect(plan.blockedBySelfConnection).toEqual([]);
    expect(plan.steps).toHaveLength(3);

    // 4) Terapkan (Task 4, fungsi berkas ini SENDIRI) atas SERVER PALSU YANG SAMA.
    const applyResult = await applyPlan(optsFor(server), plan.steps, () => undefined);
    expect(applyResult.failedAt).toBeNull();
    expect(applyResult.completed).toEqual(plan.steps);

    // 5) Baca ULANG (Task 2) lalu selisih ULANG (Task 3) atas keadaan PASCA-TULIS -- bersih untuk SEMUA jenis.
    const after = await readRouterInventory(optsFor(server));
    expect(after.ok).toBe(true);
    if (!after.ok) return;
    const diffAfter = diffRouter(desired, after.inventory);
    expect(diffAfter.bridges.every((i) => i.kind === 'matches')).toBe(true);
    expect(diffAfter.nat.every((i) => i.kind === 'matches')).toBe(true);
    expect(diffAfter.dhcpServers.every((i) => i.kind === 'matches')).toBe(true);
    expect(diffAfter.orphanPools).toEqual([]);
    expect(diffAfter.clean).toBe(true);

    // `diffAfter.nat` "matches" membuktikan `chain` secara TAK LANGSUNG saja (nilai salah membuat `mapNat`
    // melewatkan rule itu sama sekali, bukan membandingkannya) dan TIDAK membuktikan `action` sama sekali
    // (`mapNat` tak pernah membacanya, jadi tak pernah ikut diff). Periksa badan NAT yang SUNGGUH tersimpan di
    // server palsu secara langsung -- buktikan `chain`/`action` (bug Task 3 yang sudah diperbaiki `70b192c7`)
    // sungguh terkirim dengan benar lewat PATCH, bukan cuma lolos karena diff tak melihatnya.
    const natRecords = server.records(PATH_NAT);
    expect(natRecords).toHaveLength(1);
    expect(natRecords[0]).toMatchObject({
      chain: 'dstnat',
      action: 'dst-nat',
      'dst-address': '192.168.1.50',
      'to-addresses': '10.0.0.9',
    });
  });
});
