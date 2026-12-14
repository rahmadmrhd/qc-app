// Tes `applyStep`/`applyPlan` (langkah 3, terapkan) atas server HTTP palsu NYATA (`fake-router-rest.ts`, diperluas
// langkah ini) -- bukan `fetchImpl` yang sepenuhnya palsu, supaya urutan dan bentuk permintaan REST (metode, jalur,
// badan) benar-benar teruji, bukan sekadar diasumsikan benar oleh level yang sama yang menulisnya.
//
// Langkah 4 (penanda penuh, 2026-12-12): tes `resolveActiveMode`/`readBridgePortBridges`/`writeMarker` MENGIKUTI
// pola yang SAMA (server palsu nyata, bukan `fetchImpl` palsu terpisah) -- `fake-router-rest.ts` diperluas lagi
// (bukan diduplikasi) agar `/rest/system/script` dan `/rest/interface/bridge/port` ikut mendukung tulis/jadi
// koleksi, lihat komentar di sana.

import type { ApplyStep } from '@countrylock/router';
import {
  buildApplyPlan,
  diffRouter,
  MARKER_SCRIPT_NAME,
  markerState,
  parseMarker,
} from '@countrylock/router';
import type { ClProfile } from '@shared/countrylock-bundle';
import { afterEach, describe, expect, test } from 'vitest';
import { type FakeRouterRest, startFakeRouterRest } from '../../../test-support/fake-router-rest';
import {
  applyPlan,
  applyStep,
  readBridgePortBridges,
  resolveActiveMode,
  writeMarker,
} from './apply-client';
import {
  PATH_ADDRESSES,
  PATH_BRIDGE_PORTS,
  PATH_BRIDGES,
  PATH_DHCP_SERVERS,
  PATH_NAT,
  PATH_POOLS,
  readRouterInventory,
} from './inventory-client';
import { PATH_SCRIPT } from './rest-client';

const HOST = '127.0.0.1';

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

// Sukses tulis = status 2xx APA PUN, BUKAN status eksak (`201` untuk `PUT`, dst.) -- router boleh menjawab status
// 2xx mana pun untuk tulis yang SUNGGUH berhasil (bentuk REST RouterOS §5.2a belum diverifikasi di router nyata).
// `fetchImpl` di sini menukar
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

// Pemanggil `applyStep` mendapat `detail` RouterOS (§5.2a: badan galat `{"error":<kode>,"message":<pesan>,
// "detail":<alasan>}`) lewat `StepOutcome.routerDetail` -- FIELD TERPISAH dari `reason` (yang tetap kode internal
// tetap: `changed-since-review`/`pool-in-use`/dst., bukan teks bebas RouterOS) -- operator yang menulis ke router
// nyata butuh tahu MENGAPA tulisnya ditolak.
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
    if (!result.ok) {
      expect(result.atStep).toBe(step);
      // GET /rest/ip/pool (findPoolByName) dijawab 500 ber-message (tanpa detail) -- routerDetail lewat
      // failUnexpectedStatus, bukan hanya pada jalur TULIS: jalur BACA yang tak terduga statusnya pun ikut.
      expect(result.routerDetail).toBe('Internal Server Error');
    }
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
      // `pool.expectedActual` WAJIB diisi di sini sejak perbaikan final #2a (K-final, whole-branch): pool ini
      // DIPAKAI ULANG (sudah ada di fixture router), bukan disintesis baru -- tanpa `expectedActual`, `writePool`
      // kini menganggap SETIAP pool yang ditemukan tapi tak dibawa `expectedActual` sebagai drift (pool baru yang
      // ternyata sudah ada) dan menolak "changed-since-review" TANPA PATCH, bahkan saat rentangnya sudah sama.
      pool: {
        name: 'cl-dhcp1-pool',
        ranges: '10.0.0.10-10.0.0.20',
        expectedActual: { ranges: '10.0.0.10-10.0.0.20' },
      },
    };
    const result = await applyStep(optsFor(server), step);
    expect(result).toEqual({ ok: true });
    expect(methods(server)).toEqual([
      'GET /rest/ip/dhcp-server/*4', // K7 pre-write check pada objek dhcpServer utama
      'GET /rest/ip/pool', // cari pool -- ADA, rentang sudah sama dengan expectedActual DAN desired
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
      // `pool.expectedActual` WAJIB diisi (lihat komentar pada tes sebelumnya) -- pool ini DIPAKAI ULANG, rentang
      // AKTUALnya (sebelum diubah) = '10.0.0.10-10.0.0.20', sama dengan fixture di atas.
      pool: {
        name: 'cl-dhcp1-pool',
        ranges: '10.0.0.30-10.0.0.40',
        expectedActual: { ranges: '10.0.0.10-10.0.0.20' },
      },
    };
    const result = await applyStep(optsFor(server), step);
    expect(result).toEqual({ ok: true });
    // TANPA `PATCH /rest/ip/dhcp-server/*4` di akhir -- `payload`-nya kosong, jadi tulisan ke koleksinya sendiri
    // DILEWATI sepenuhnya; tulisan SUNGGUHAN sudah terjadi lewat pool.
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

  test('dhcpServer op:update ber-pool DIPAKAI ULANG: pool.expectedActual.ranges tak cocok dengan ranges nyata -> gagal "changed-since-review", TANPA PATCH/PUT ke pool maupun ke dhcpServer (K11)', async () => {
    const server = await start(undefined, {
      pools: [{ '.id': '*9', name: 'cl-dhcp1-pool', ranges: '10.0.0.99-10.0.0.100' }],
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
      pool: {
        name: 'cl-dhcp1-pool',
        ranges: '10.0.0.30-10.0.0.40',
        // Snapshot diff-time -- BERBEDA dari `ranges` nyata ('10.0.0.99-10.0.0.100') yang diseed di atas, seolah
        // pool berubah di router SETELAH diff dihitung tapi SEBELUM terapkan berjalan.
        expectedActual: { ranges: '10.0.0.10-10.0.0.20' },
      },
    };
    const result = await applyStep(optsFor(server), step);
    expect(result).toEqual({
      ok: false,
      outcome: 'bad-response',
      atStep: step,
      reason: 'changed-since-review',
    });
    // K7 pada dhcpServer sendiri lolos (expectedActual cocok), K11 pada pool-nya yang menggagalkan -- TANPA
    // PATCH/PUT ke koleksi pool ATAU dhcpServer sama sekali.
    expect(methods(server)).toEqual(['GET /rest/ip/dhcp-server/*4', 'GET /rest/ip/pool']);
    expect(server.records(PATH_POOLS)).toEqual([
      { '.id': '*9', name: 'cl-dhcp1-pool', ranges: '10.0.0.99-10.0.0.100' },
    ]);
    expect(server.records(PATH_DHCP_SERVERS)[0]?.['lease-time']).toBe('1m');
  });

  test('dhcpServer op:update ber-pool DIPAKAI ULANG: pool.expectedActual.ranges COCOK -> K11 lolos, lanjut PATCH pool seperti biasa', async () => {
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
      payload: {},
      expectedActual: {
        name: 'dhcp1',
        interface: 'bridge1',
        'lease-time': '1m',
        'address-pool': 'cl-dhcp1-pool',
      },
      pool: {
        name: 'cl-dhcp1-pool',
        ranges: '10.0.0.30-10.0.0.40',
        expectedActual: { ranges: '10.0.0.10-10.0.0.20' }, // cocok dengan ranges nyata di atas
      },
    };
    const result = await applyStep(optsFor(server), step);
    expect(result).toEqual({ ok: true });
    expect(methods(server)).toEqual([
      'GET /rest/ip/dhcp-server/*4',
      'GET /rest/ip/pool',
      'PATCH /rest/ip/pool/*9',
    ]);
    expect(server.records(PATH_POOLS)).toEqual([
      { '.id': '*9', name: 'cl-dhcp1-pool', ranges: '10.0.0.30-10.0.0.40' },
    ]);
  });

  test('dhcpServer op:add ber-pool BARU (expectedActual TAK ADA): pool itu TERNYATA sudah ada di router (drift sejak diff dihitung) -> gagal "changed-since-review" TANPA PATCH/PUT ke pool maupun ke dhcpServer (perbaikan final #2a, K-final: menutup celah yang K11 belum tutup sepenuhnya untuk pool BARU)', async () => {
    const server = await start(undefined, {
      // Pool ini lahir ANTARA diff dihitung dan apply ini dijalankan (mis. operator lain memakai WinBox
      // bersamaan, atau operator ini sendiri mengulang "Coba lagi" setelah percobaan sebelumnya SETENGAH
      // berhasil) -- `step.pool` di bawah TAK membawa `expectedActual` karena saat diff dihitung pool ini
      // seharusnya TAK ADA sama sekali (disintesis baru untuk dhcpServer yang juga belum ada).
      pools: [{ '.id': '*9', name: 'cl-dhcp1-pool', ranges: '10.0.0.50-10.0.0.60' }],
    });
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
    expect(result).toEqual({
      ok: false,
      outcome: 'bad-response',
      atStep: step,
      reason: 'changed-since-review',
    });
    // HANYA GET ke `/ip/pool` (pencarian nama) -- TANPA PUT/PATCH ke pool ATAU ke dhcpServer sama sekali, sama
    // persis dengan pola K11 untuk pool yang DIPAKAI ULANG (perilaku LAMA di sini: diam-diam PATCH pool yang
    // "kebetulan" ditemukan, seolah itu memang pool yang disintesis rencana ini).
    expect(methods(server)).toEqual(['GET /rest/ip/pool']);
    expect(server.records(PATH_POOLS)).toEqual([
      { '.id': '*9', name: 'cl-dhcp1-pool', ranges: '10.0.0.50-10.0.0.60' },
    ]);
    expect(server.records(PATH_DHCP_SERVERS)).toEqual([]);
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
    // Perbaikan final #1 (K-final): `failure` membawa `outcome`/`routerDetail` dari kegagalan NYATA (status 500
    // tak terduga -> `outcomeForStatus` 'unavailable', badan `{message:'Internal Server Error'}` -> `routerDetail`
    // dari `errorDetail`), bukan DIBUANG begitu saja seperti sebelumnya -- operator kini tahu KENAPA, bukan cuma
    // "1 gagal". Tanpa `reason` (bukan kegagalan dari pengecekan `applyStep` sendiri).
    expect(result.failure).toEqual({
      outcome: 'unavailable',
      routerDetail: 'Internal Server Error',
    });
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
    // `failure` TAK ADA sama sekali (bukan `undefined` eksplisit) saat seluruh rencana sukses.
    expect('failure' in result).toBe(false);
  });

  // Perbaikan final #1 (K-final): dua penyebab kegagalan yang BERBEDA (satu `reason` kode tetap dari
  // pengecekan `applyStep` sendiri K7, satu status tak terduga dari router) harus SAMA-SAMA sampai ke
  // `result.failure` dengan bentuk yang DAPAT DIBEDAKAN -- sebelumnya KEDUANYA dibuang sama rata di sini,
  // sehingga dialog tak dapat menampilkan teks berbeda untuk sebab yang berbeda (lihat tes dialog web untuk
  // pembuktian "sampai ke render Selesai dengan teks berbeda").
  test('failure.reason "changed-since-review" (K7) ikut sampai ke hasil applyPlan, berbeda bentuk dari kegagalan status tak terduga', async () => {
    const server = await start(undefined, {
      bridges: [{ '.id': '*1', name: 'bridge1', disabled: false }],
    });
    const plan: ApplyStep[] = [
      {
        op: 'update',
        type: 'bridge',
        key: 'bridge1',
        actualId: '*1',
        payload: { disabled: 'true' },
        // `expectedActual` SENGAJA tak cocok dengan keadaan nyata di atas -- K7 menolak "changed-since-review"
        // SEBELUM mencoba PATCH sama sekali.
        expectedActual: { name: 'bridge1', disabled: 'true' },
      },
    ];
    const result = await applyPlan(optsFor(server), plan, () => undefined);
    expect(result.failedAt).toBe(plan[0]);
    expect(result.failure).toEqual({ outcome: 'bad-response', reason: 'changed-since-review' });
    // Beda bentuk persis dari tes "status 500" di atas (`{outcome:'unavailable', routerDetail: '...'}`): salah
    // satu bawa `reason` tanpa `routerDetail`, yang lain bawa `routerDetail` tanpa `reason` -- tak pernah tercampur.
    expect(result.failure).not.toEqual({
      outcome: 'unavailable',
      routerDetail: 'Internal Server Error',
    });
    expect(methods(server)).toEqual(['GET /rest/interface/bridge/*1']);
  });
});

// `natFields` (apply-plan.ts, Task 3) DULU menulis `chain: value.kind` ('src-nat'/'dst-nat', dengan strip) ke
// badan PUT/PATCH, padahal RouterOS NYATA memakai `chain: 'srcnat'/'dstnat'` (TANPA strip, dikonfirmasi `mapNat`
// di `inventory-client.ts`: `chain !== 'srcnat' && chain !== 'dstnat'`) -- bug itu sudah diperbaiki `70b192c7`
// (lihat `natChain` di `apply-plan.ts`), jadi `buildApplyPlan` TAK LAGI menghasilkan `expectedActual.chain` yang
// hyphenated seperti ini. Tes di bawah tetap berguna sebagai dokumentasi perilaku `applyStep` SENDIRI terhadap
// data semacam itu (`expectedActual.chain` apa pun isinya, cocok atau tidak dengan apa yang sungguh dibaca dari
// router) -- gagal tertutup dengan "changed-since-review", tanpa pernah menulis data yang mungkin salah secara
// diam-diam. Bukan lagi bukti bahwa `natFields` butuh perbaikan (sudah); kini murni jaminan K7 bekerja apa adanya.
describe('applyStep: NAT -- K7 gagal tertutup apa adanya terhadap expectedActual apa pun', () => {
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

// `fake-router-rest.ts` menolak `PUT`/`PATCH` yang `content-type`-nya BUKAN `application/json` dengan `415` --
// `apply-client.ts` sendiri SELALU mengirim header itu dengan benar (lihat `sendRouterRequest`), jadi jalur ini
// tak pernah tersentuh lewat `applyStep`; tes ini memukul server palsu LANGSUNG lewat `fetch` biasa untuk
// membuktikan perilakunya nyata, bukan cuma diasumsikan. `fetch` dengan `body` string SELALU melekatkan
// `content-type` bawaannya sendiri (`text/plain;charset=UTF-8`) bila tak diberi `headers` eksplisit -- jadi tes
// ini sesungguhnya membuktikan jalur "`content-type` BUKAN JSON", bukan "tanpa `content-type` sama sekali"
// (mengirim badan betul-betul tanpa header itu sama sekali tak mungkin lewat `fetch`).
describe('fake-router-rest: 415 pada PUT/PATCH ber-content-type BUKAN application/json', () => {
  test('PUT /rest/interface/bridge dengan content-type bawaan fetch (bukan application/json) -> 415', async () => {
    const server = await start();
    const response = await fetch(`http://${HOST}:${server.port}${PATH_BRIDGES}`, {
      method: 'PUT',
      body: JSON.stringify({ name: 'br1' }),
    });
    expect(response.status).toBe(415);
    await response.body?.cancel();
  });
});

// Tes regresi lintas-task: Task 3's `natFields` dulu salah (chain hyphenated, `action` hilang), sudah diperbaiki
// `70b192c7`. Memanggil FUNGSI NYATA dari SETIAP task (1: `ClRouterDesired`/`ClNat` bentuk fixture; 2:
// `readRouterInventory`; 3: `diffRouter`/`buildApplyPlan`; 4: `applyPlan` milik berkas ini sendiri) berurutan
// lewat server HTTP palsu yang SAMA, dua kali (sebelum dan sesudah menerapkan): membuktikan lapisan baca/tulis/
// selisih kodebase ini SALING SEPAKAT satu sama lain untuk empat jenis field yang pernah salah (bridge disabled,
// NAT chain/action pada update MAUPUN add, dhcpServer+pool) -- TIDAK membuktikan apa pun tentang RouterOS NYATA
// (server palsu ini masih sekadar tiruan HTTP atas bentuk REST yang didokumentasikan, §5.2a; itu tetap menunggu
// uji router sungguhan seperti sudah dicatat spek).
describe('round-trip lintas-task: baca -> selisih -> terapkan -> baca ulang -> selisih bersih', () => {
  test('bridge disabled diaktifkan kembali, NAT to-addresses diperbaiki (update) + NAT baru (add), dhcpServer+pool baru ditambah -> diff bersih', async () => {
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
      nat: [
        // Ber-ID di router -- `update` (K7 berlaku).
        { srcNat: null, dstNat: { dstAddress: '192.168.1.50', toAddresses: '10.0.0.9' } },
        // TAK ADA di router sama sekali -- `add` (K7 TIDAK berlaku untuk add; bug chain/action Task 3 yang
        // diperbaiki `70b192c7` punya DUA sisi, add dan update, dan sebelum baris ini hanya sisi update yang
        // teruji di sini).
        { srcNat: null, dstNat: { dstAddress: '192.168.1.60', toAddresses: '10.0.0.20' } },
      ],
      network: { computerIp: '10.0.0.1', prefixLength: 24 },
    };

    // 1) Baca (Task 2, fungsi nyata).
    const before = await readRouterInventory(optsFor(server));
    expect(before.ok).toBe(true);
    if (!before.ok) return;

    // 2) Selisih (Task 3, fungsi nyata) -- empat perbedaan: bridge disabled, NAT to-addresses (update), NAT
    // baru (add), dhcpServer hilang.
    const diffBefore = diffRouter(desired, before.inventory);
    expect(diffBefore.clean).toBe(false);
    expect(diffBefore.bridges.map((i) => i.kind)).toEqual(['differs']);
    expect(diffBefore.nat.map((i) => i.kind).sort()).toEqual(['differs', 'missing']);
    expect(diffBefore.dhcpServers.map((i) => i.kind)).toEqual(['missing']);

    // 3) Rencana (Task 3, fungsi nyata).
    const plan = buildApplyPlan(diffBefore, before.inventory, '203.0.113.1');
    expect(plan.blockedBySelfConnection).toEqual([]);
    expect(plan.steps).toHaveLength(4);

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
    // (`mapNat` tak pernah membacanya, jadi tak pernah ikut diff). Untuk kasus UPDATE, badan jawaban PATCH tak
    // cukup dites lewat `server.records`: seed-nya sudah `chain: 'dstnat'` sejak awal, jadi record pasca-tulis
    // akan terlihat benar bahkan bila PATCH-nya sama sekali TAK MENGIRIM `chain` (nilai lama bertahan lewat
    // merge). Periksa BADAN PERMINTAAN PATCH yang SUNGGUH terkirim secara langsung -- itu satu-satunya cara
    // membuktikan `chain`/`action` benar-benar ada di payload, bukan cuma lolos karena nilai lama kebetulan sama.
    const natPatch = server.requests.find(
      (r) => r.method === 'PATCH' && r.path === `${PATH_NAT}/*6`,
    );
    expect(natPatch?.body).toEqual({
      'to-addresses': '10.0.0.9',
      chain: 'dstnat',
      action: 'dst-nat',
    });

    // Untuk kasus ADD, record pasca-tulis TIDAK punya risiko yang sama (tak ada seed lama untuk "bertahan" lewat
    // merge -- record ini lahir dari PUT ini sendiri), jadi memeriksa hasil tersimpan sudah cukup membuktikan
    // sisi `add` dari bug yang sama (K7 tak berlaku untuk add, jadi tanpa tes ini sisi add sama sekali tak
    // tersentuh pengecekan apa pun).
    const addedNat = server.records(PATH_NAT).find((r) => r['dst-address'] === '192.168.1.60');
    expect(addedNat).toMatchObject({
      chain: 'dstnat',
      action: 'dst-nat',
      'dst-address': '192.168.1.60',
      'to-addresses': '10.0.0.20',
    });
  });
});

// Langkah 4 (penanda penuh): `resolveActiveMode`, `readBridgePortBridges`, dan `writeMarker` di bawah ini TIDAK
// dipanggil `applyStep`/`applyPlan` di atas -- dipanggil `ipc.ts` SENDIRI tepat setelah `applyPlan` sukses TOTAL
// (lihat komentar Task 1 brief dan `apply-client.ts`).

/** Profil `ClProfile` minimal untuk tes `resolveActiveMode`: hanya `modes.single`/`modes.multi.interfaceBridge`
 *  yang relevan, field lain diisi nilai valid apa adanya (bentuk lengkap: `shared/countrylock-bundle.ts`). */
function profileWith({ single, multi }: { single: string; multi: string }): ClProfile {
  const mode = (interfaceBridge: string) => ({
    ip: '',
    ipServer: '',
    connectVia: 'Server' as const,
    interfaceBridge,
  });
  return {
    brandId: 'brand-test',
    driver: 'mikrotik',
    username: 'admin',
    password: '',
    web: 'http://{ip}/',
    modes: { single: mode(single), multi: mode(multi) },
    nat: { srcNat: null, dstNat: null },
  };
}

describe('resolveActiveMode', () => {
  test('tak ada profil yang cocok dengan bridge aktif -> string kosong', () => {
    const profiles = [profileWith({ single: 'clbr-a', multi: 'clbr-a-multi' })];
    expect(resolveActiveMode(profiles, 'bridge-lain')).toBe('');
  });

  test('bridge aktif cocok dengan modes.single salah satu profil -> "single"', () => {
    const profiles = [profileWith({ single: 'clbr-a', multi: 'clbr-a-multi' })];
    expect(resolveActiveMode(profiles, 'clbr-a')).toBe('single');
  });

  test('bridge aktif cocok dengan modes.multi salah satu profil -> "multi"', () => {
    const profiles = [profileWith({ single: 'clbr-a', multi: 'clbr-a-multi' })];
    expect(resolveActiveMode(profiles, 'clbr-a-multi')).toBe('multi');
  });

  test('tak ada port bridge aktif sama sekali (null) -> string kosong', () => {
    const profiles = [profileWith({ single: 'clbr-a', multi: 'clbr-a-multi' })];
    expect(resolveActiveMode(profiles, null)).toBe('');
  });

  test('profil PERTAMA yang cocok menang bila nama bridge bertabrakan antar profil', () => {
    const profiles = [
      profileWith({ single: 'clbr-shared', multi: 'clbr-a-multi' }),
      profileWith({ single: 'clbr-b', multi: 'clbr-shared' }),
    ];
    // "clbr-shared" cocok dengan modes.single profil PERTAMA (menang) MAUPUN modes.multi profil KEDUA -- profil
    // pertama yang diperiksa (urutan array) menang, tanpa logika istimewa untuk tabrakan ini.
    expect(resolveActiveMode(profiles, 'clbr-shared')).toBe('single');
  });
});

describe('readBridgePortBridges', () => {
  test('mengembalikan bridge dari port yang TIDAK disabled, urut jawaban router, tanpa duplikat', async () => {
    const server = await start(undefined, {
      bridgePorts: [
        { '.id': '*1', interface: 'ether1', bridge: 'clbr-a', disabled: 'false' },
        { '.id': '*2', interface: 'ether2', bridge: 'clbr-b', disabled: 'true' },
        { '.id': '*3', interface: 'ether3', bridge: 'clbr-a', disabled: 'false' },
      ],
    });
    const result = await readBridgePortBridges(optsFor(server));
    expect(result).toEqual({ ok: true, bridges: ['clbr-a'] });
    expect(methods(server)).toEqual([`GET ${PATH_BRIDGE_PORTS}`]);
  });

  test('tak ada port sama sekali -> array kosong, bukan kegagalan', async () => {
    const server = await start();
    const result = await readBridgePortBridges(optsFor(server));
    expect(result).toEqual({ ok: true, bridges: [] });
  });

  // Minor #3 (perbaikan final putaran whole-branch, review akhir): gagal TERTUTUP sama seperti `writeMarker`
  // (`findPoolByName`) pada bentuk badan GET yang bukan array sama sekali -- sebelumnya fail-open (`ok:true,
  // bridges:[]`), diam-diam disalahartikan "tanpa port aktif" padahal bentuk jawaban router tak terbaca.
  test.each([
    ['objek', { oops: 'bukan array' }],
    ['string', 'bukan array'],
    ['angka', 7],
  ] as const)(
    'GET port 200 tapi badan BUKAN array (%s) -> ok:false, outcome "bad-response"',
    async (_label, bridgePorts) => {
      const server = await start(undefined, { bridgePorts });
      const result = await readBridgePortBridges(optsFor(server));
      expect(result).toEqual({ ok: false, outcome: 'bad-response' });
    },
  );

  test('GET gagal (router tak terjangkau) -> ok:false, outcome "unreachable"', async () => {
    const closed = await startFakeRouterRest();
    const { port } = closed;
    await closed.close();
    const result = await readBridgePortBridges({
      host: HOST,
      port,
      username: 'admin',
      password: 'x',
      timeoutMs: 500,
    });
    expect(result).toEqual({ ok: false, outcome: 'unreachable' });
  });

  test('GET dijawab status tak terduga (403) -> ok:false, outcome "auth-failed"', async () => {
    const server = await start((path) => (path === PATH_BRIDGE_PORTS ? 'forbidden' : undefined));
    const result = await readBridgePortBridges(optsFor(server));
    expect(result).toEqual({ ok: false, outcome: 'auth-failed' });
  });
});

describe('writeMarker', () => {
  test('qc-state belum ada: PUT baru dengan name+source berisi JSON marker', async () => {
    const server = await start();
    const result = await writeMarker(
      optsFor(server),
      { bundle: 7, routerHash: 'a'.repeat(64), mode: 'single' },
      () => '2026-12-12T00:00:00.000Z',
    );
    expect(result).toEqual({ ok: true });
    expect(methods(server)).toEqual([`GET ${PATH_SCRIPT}`, `PUT ${PATH_SCRIPT}`]);
    expect(server.records(PATH_SCRIPT)).toEqual([
      {
        '.id': '*1',
        name: MARKER_SCRIPT_NAME,
        source: JSON.stringify({
          v: 1,
          bundle: 7,
          routerHash: 'a'.repeat(64),
          mode: 'single',
          at: '2026-12-12T00:00:00.000Z',
        }),
      },
    ]);
  });

  test('qc-state sudah ada: PATCH .id dengan source baru, nama tak diubah', async () => {
    const server = await start(undefined, {
      scripts: [{ '.id': '*5', name: MARKER_SCRIPT_NAME, source: 'lama' }],
    });
    const result = await writeMarker(
      optsFor(server),
      { bundle: 9, routerHash: 'b'.repeat(64), mode: 'multi' },
      () => '2026-12-12T01:00:00.000Z',
    );
    expect(result).toEqual({ ok: true });
    expect(methods(server)).toEqual([`GET ${PATH_SCRIPT}`, `PATCH ${PATH_SCRIPT}/*5`]);
    expect(server.records(PATH_SCRIPT)).toEqual([
      {
        '.id': '*5',
        name: MARKER_SCRIPT_NAME,
        source: JSON.stringify({
          v: 1,
          bundle: 9,
          routerHash: 'b'.repeat(64),
          mode: 'multi',
          at: '2026-12-12T01:00:00.000Z',
        }),
      },
    ]);
  });

  test('entri qc-state PERTAMA yang cocok dipakai (sama dengan pilihan readMarker), entri lain tak tersentuh', async () => {
    const server = await start(undefined, {
      scripts: [
        { '.id': '*3', name: 'lain', source: 'x' },
        { '.id': '*5', name: MARKER_SCRIPT_NAME, source: 'lama' },
        { '.id': '*8', name: MARKER_SCRIPT_NAME, source: 'juga-lama' },
      ],
    });
    const result = await writeMarker(
      optsFor(server),
      { bundle: 1, routerHash: 'c'.repeat(64), mode: '' },
      () => '2026-12-12T02:00:00.000Z',
    );
    expect(result).toEqual({ ok: true });
    expect(methods(server)).toEqual([`GET ${PATH_SCRIPT}`, `PATCH ${PATH_SCRIPT}/*5`]);
    expect(server.records(PATH_SCRIPT)).toEqual([
      { '.id': '*3', name: 'lain', source: 'x' },
      {
        '.id': '*5',
        name: MARKER_SCRIPT_NAME,
        source: JSON.stringify({
          v: 1,
          bundle: 1,
          routerHash: 'c'.repeat(64),
          mode: '',
          at: '2026-12-12T02:00:00.000Z',
        }),
      },
      { '.id': '*8', name: MARKER_SCRIPT_NAME, source: 'juga-lama' },
    ]);
  });

  test('GET daftar skrip gagal (router tak terjangkau) -> ok:false, outcome "unreachable"', async () => {
    const closed = await startFakeRouterRest();
    const { port } = closed;
    await closed.close();
    const result = await writeMarker(
      { host: HOST, port, username: 'admin', password: 'x', timeoutMs: 500 },
      { bundle: 1, routerHash: 'd'.repeat(64), mode: 'single' },
      () => '2026-12-12T03:00:00.000Z',
    );
    expect(result).toEqual({ ok: false, outcome: 'unreachable' });
  });

  test('GET daftar skrip dijawab status tak terduga -> ok:false, outcome diteruskan', async () => {
    const server = await start((path) => (path === PATH_SCRIPT ? 'forbidden' : undefined));
    const result = await writeMarker(
      optsFor(server),
      { bundle: 1, routerHash: 'e'.repeat(64), mode: 'single' },
      () => '2026-12-12T03:30:00.000Z',
    );
    expect(result).toEqual({ ok: false, outcome: 'auth-failed' });
    expect(methods(server)).toEqual([`GET ${PATH_SCRIPT}`]);
  });

  // Perbaikan review (gagal-TERBUKA -> gagal-TERTUTUP, sama persis dengan `findPoolByName`): GET /rest/system/script
  // dijawab status 200 TAPI badannya BUKAN array -- sebelumnya diperlakukan diam-diam sebagai "daftar skrip
  // kosong" (qc-state dianggap belum ada) lalu PUT baru dikirim, padahal qc-state MUNGKIN sudah ada (bentuk
  // jawaban tak terduga, bukan bukti ia kosong) -- risikonya entri qc-state DUPLIKAT di router. Sekarang harus
  // gagal TANPA PUT/PATCH apa pun, bentuk badan apa pun selain array.
  // `null` TIDAK disertakan: `cloneSeed` (`fake-router-rest.ts`) memakai `seed ?? []`, jadi seed `null` berarti
  // "tanpa fixture" (default `[]`, array kosong beneran) -- bukan cara menguji badan `null` sungguhan.
  test.each([
    ['objek', { oops: 'bukan array' }],
    ['string', 'bukan array'],
    ['angka', 7],
  ] as const)(
    'GET daftar skrip 200 tapi badan BUKAN array (%s) -> ok:false, TANPA PUT/PATCH apa pun',
    async (_label, scripts) => {
      const server = await start(undefined, { scripts });
      const result = await writeMarker(
        optsFor(server),
        { bundle: 1, routerHash: 'c3'.repeat(32), mode: 'single' },
        () => '2026-12-12T03:45:00.000Z',
      );
      expect(result).toEqual({ ok: false, outcome: 'bad-response' });
      // HANYA GET -- tak pernah menebak "kosong" lalu PUT, dan tak ada entri yang lahir.
      expect(methods(server)).toEqual([`GET ${PATH_SCRIPT}`]);
    },
  );

  test('PUT (qc-state belum ada) gagal -> ok:false, outcome diteruskan', async () => {
    let calls = 0;
    const server = await start((path) => {
      if (path !== PATH_SCRIPT) return undefined;
      calls++;
      return calls === 1 ? undefined : 'error'; // GET (ke-1) ok, PUT (ke-2) gagal
    });
    const result = await writeMarker(
      optsFor(server),
      { bundle: 1, routerHash: 'f'.repeat(64), mode: '' },
      () => '2026-12-12T04:00:00.000Z',
    );
    expect(result).toEqual({ ok: false, outcome: 'unavailable' });
    expect(methods(server)).toEqual([`GET ${PATH_SCRIPT}`, `PUT ${PATH_SCRIPT}`]);
    // Tak ada entri baru yang lahir -- PUT yang gagal tak pernah menulis.
    expect(server.records(PATH_SCRIPT)).toEqual([]);
  });

  test('PATCH (qc-state sudah ada) gagal -> ok:false, outcome diteruskan, entri lama tak tersentuh', async () => {
    let calls = 0;
    const server = await start(
      (path) => {
        if (path !== `${PATH_SCRIPT}/*5`) return undefined;
        calls++;
        return 'error';
      },
      { scripts: [{ '.id': '*5', name: MARKER_SCRIPT_NAME, source: 'lama' }] },
    );
    const result = await writeMarker(
      optsFor(server),
      { bundle: 1, routerHash: 'a1'.repeat(32), mode: '' },
      () => '2026-12-12T05:00:00.000Z',
    );
    expect(result).toEqual({ ok: false, outcome: 'unavailable' });
    expect(calls).toBe(1);
    expect(server.records(PATH_SCRIPT)).toEqual([
      { '.id': '*5', name: MARKER_SCRIPT_NAME, source: 'lama' },
    ]);
  });

  test('`.id` entri qc-state yang ditemukan bukan `*<heksadesimal>` -> ok:false, TANPA PATCH/PUT apa pun', async () => {
    const server = await start(undefined, {
      scripts: [{ '.id': 'bukan-id-sah', name: MARKER_SCRIPT_NAME, source: 'lama' }],
    });
    const result = await writeMarker(
      optsFor(server),
      { bundle: 1, routerHash: 'b2'.repeat(32), mode: '' },
      () => '2026-12-12T06:00:00.000Z',
    );
    expect(result).toEqual({ ok: false, outcome: 'bad-response' });
    expect(methods(server)).toEqual([`GET ${PATH_SCRIPT}`]);
  });
});

describe('writeMarker: round-trip dengan markerState/parseMarker (penulis dan pembaca -- readMarker -- harus sepakat)', () => {
  test.each(['single', 'multi', ''] as const)(
    'mode=%j tetap terbaca utuh dan markerState -> "in-sync" setelah ditulis',
    async (mode) => {
      const server = await start();
      const routerHash = '7'.repeat(64);
      const result = await writeMarker(
        optsFor(server),
        { bundle: 3, routerHash, mode },
        () => '2026-12-12T07:00:00.000Z',
      );
      expect(result).toEqual({ ok: true });
      const stored = server.records(PATH_SCRIPT)[0];
      const source = stored?.source;
      expect(typeof source).toBe('string');
      // `markerState` (`@countrylock/router`, dipakai `probeRouter`/`readMarker` sesungguhnya) harus membaca
      // penanda yang BARU DITULIS ini sebagai "in-sync" terhadap `routerHash` bundel yang sama -- membuktikan
      // `writeMarker` dan pembaca penanda nyata SELALU sepakat, termasuk untuk `mode: ''` ("belum ditentukan").
      const state = markerState({ readable: true, source: source as string }, routerHash);
      expect(state).toBe('in-sync');
      const parsed = parseMarker(source as string);
      expect(parsed).toEqual({ v: 1, bundle: 3, routerHash, mode, at: '2026-12-12T07:00:00.000Z' });
    },
  );

  test('routerHash BEDA dari bundel aktif -> markerState "out-of-sync" (bukan in-sync keliru)', async () => {
    const server = await start();
    const result = await writeMarker(
      optsFor(server),
      { bundle: 3, routerHash: '7'.repeat(64), mode: 'single' },
      () => '2026-12-12T08:00:00.000Z',
    );
    expect(result).toEqual({ ok: true });
    const source = server.records(PATH_SCRIPT)[0]?.source as string;
    const state = markerState({ readable: true, source }, '8'.repeat(64));
    expect(state).toBe('out-of-sync');
  });
});
