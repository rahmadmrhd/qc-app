// Tes penilai verdict router (murni).
import { describe, expect, test } from 'bun:test';
import type { MndpDevice, MndpSearch, RouterFacts, RouterProbe } from './types';
import type { JudgeRouterInput } from './verdict';
import { judgeRouter, REQUIRED_DEVICE_FEATURES } from './verdict';

const ROUTER_IP = '192.168.88.2';
const HASH = 'a'.repeat(64);
const OTHER_HASH = 'b'.repeat(64);

const markerSource = (routerHash: string): string =>
  JSON.stringify({ v: 1, bundle: 3, routerHash, mode: 'full', at: '2026-12-06T01:02:03Z' });

function facts(over: Partial<RouterFacts> = {}): RouterFacts {
  return {
    version: '7.22.2 (stable)',
    board: 'RB850Gx2',
    identity: 'Country Lock - 03',
    serialNumber: 'AB1234567890',
    deviceMode: { fetch: 'true', flagged: 'false' },
    marker: { readable: true, source: null },
    files: { record: null, listing: [] },
    ...over,
  };
}

const okProbe = (over: Partial<RouterFacts> = {}): RouterProbe => ({
  ok: true,
  facts: facts(over),
});
const failProbe = (
  outcome: 'unreachable' | 'auth-failed' | 'not-v7' | 'bad-response' | 'unavailable' | 'cancelled',
): RouterProbe => ({
  ok: false,
  outcome,
});

const device = (identity: string, addresses: string[]): MndpDevice => ({
  key: identity,
  identity,
  board: 'RB850Gx2',
  version: '7.22.2',
  addresses,
});

function input(over: Partial<JudgeRouterInput> = {}): JudgeRouterInput {
  return {
    hasBundle: true,
    networkReady: true,
    pending: false,
    searching: false,
    routerIp: ROUTER_IP,
    bundleRouterHash: HASH,
    bundleRouterFiles: [],
    probe: okProbe(),
    search: null,
    ...over,
  };
}

const search = (devices: MndpDevice[], listening = true): MndpSearch => ({ listening, devices });

describe('prioritas', () => {
  test('no-bundle mengalahkan semuanya', () => {
    const v = judgeRouter(input({ hasBundle: false, networkReady: false, pending: true }));
    expect(v.kind).toBe('no-bundle');
    expect(v.marker).toBeNull();
    expect(v.found).toEqual([]);
  });

  test('networkReady false mengalahkan probe sukses', () => {
    const v = judgeRouter(input({ networkReady: false }));
    expect(v.kind).toBe('waiting-network');
    expect(v.message).toBe('Menunggu jaringan komputer sesuai');
  });

  test('pending = checking, walau probe sudah ada', () => {
    expect(judgeRouter(input({ pending: true })).kind).toBe('checking');
  });

  test('probe null tanpa searching = checking', () => {
    expect(judgeRouter(input({ probe: null })).kind).toBe('checking');
  });

  test('pending mengalahkan searching', () => {
    expect(judgeRouter(input({ pending: true, searching: true, probe: null })).kind).toBe(
      'checking',
    );
  });

  test('searching (probe null atau unreachable) = searching', () => {
    expect(judgeRouter(input({ probe: null, searching: true })).kind).toBe('searching');
    expect(judgeRouter(input({ probe: failProbe('unreachable'), searching: true })).kind).toBe(
      'searching',
    );
  });
});

describe('probe gagal', () => {
  test('unreachable tanpa perangkat = not-found dengan petunjuk kabel, daya, dan firewall', () => {
    const v = judgeRouter(input({ probe: failProbe('unreachable'), search: search([]) }));
    expect(v.kind).toBe('not-found');
    expect(v.message).toContain('kabel');
    expect(v.message).toContain('daya');
    expect(v.message).toContain('Windows Firewall');
    expect(v.message).toContain('5678');
  });

  test('listening false = not-found dengan petunjuk firewall', () => {
    const v = judgeRouter(input({ probe: failProbe('unreachable'), search: search([], false) }));
    expect(v.kind).toBe('not-found');
    expect(v.message).toContain('5678');
  });

  test('search null pada unreachable = not-found', () => {
    expect(judgeRouter(input({ probe: failProbe('unreachable'), search: null })).kind).toBe(
      'not-found',
    );
  });

  test('perangkat ber-address routerIp = rest-off, found hanya perangkat itu', () => {
    const mine = device('Country Lock - 03', [ROUTER_IP]);
    const v = judgeRouter(
      input({
        probe: failProbe('unreachable'),
        search: search([device('Lain', ['10.0.0.9']), mine]),
      }),
    );
    expect(v.kind).toBe('rest-off');
    expect(v.found).toEqual([mine]);
    expect(v.message).toContain(ROUTER_IP);
  });

  test('perangkat kedua beralamat [lain, routerIp] = rest-off, bukan found-elsewhere', () => {
    const v = judgeRouter(
      input({
        probe: failProbe('unreachable'),
        search: search([device('Router A', ['192.168.1.5', ROUTER_IP])]),
      }),
    );
    expect(v.kind).toBe('rest-off');
  });

  test('perangkat lain saja = found-elsewhere dengan alamatnya', () => {
    const v = judgeRouter(
      input({
        probe: failProbe('unreachable'),
        search: search([device('Router B', ['192.168.88.7'])]),
      }),
    );
    expect(v.kind).toBe('found-elsewhere');
    expect(v.message).toBe(
      `Perangkat MikroTik terdengar di 192.168.88.7 (Router B), tetapi tidak ada yang beralamat ${ROUTER_IP}.`,
    );
    // netral: tak pernah menyebut perangkat itu sebagai router kita
    expect(v.message).not.toMatch(/Router ditemukan|bukan di/);
    expect(v.found).toHaveLength(1);
  });

  test('perangkat tanpa alamat = found-elsewhere yang menyebut port', () => {
    const v = judgeRouter(
      input({
        probe: failProbe('unreachable'),
        search: search([{ ...device('R1', []), port: 'ether3' }]),
      }),
    );
    expect(v.kind).toBe('found-elsewhere');
    expect(v.message).toContain('port ether3');
    expect(v.message).toContain('belum punya alamat IP');
  });

  test('empat perangkat = tiga didaftar dan "+1 lainnya"', () => {
    const devices = [1, 2, 3, 4].map((n) => device(`R${n}`, [`10.0.0.${n}`]));
    const v = judgeRouter(input({ probe: failProbe('unreachable'), search: search(devices) }));
    expect(v.kind).toBe('found-elsewhere');
    expect(v.message).toContain('10.0.0.1');
    expect(v.message).toContain('10.0.0.3');
    expect(v.message).not.toContain('10.0.0.4');
    expect(v.message).toContain('+1 lainnya');
    expect(v.message).toBe(
      `Perangkat MikroTik terdengar di 10.0.0.1 (R1); 10.0.0.2 (R2); 10.0.0.3 (R3); +1 lainnya, tetapi tidak ada yang beralamat ${ROUTER_IP}.`,
    );
    expect(v.found).toHaveLength(4);
  });

  test('auth-failed', () => {
    const v = judgeRouter(input({ probe: failProbe('auth-failed') }));
    expect(v.kind).toBe('auth-failed');
    expect(v.message).toBe(
      'Kredensial router ditolak atau tak punya izin. Lihat label pada perangkat.',
    );
  });

  test('not-v7 dari probe', () => {
    expect(judgeRouter(input({ probe: failProbe('not-v7') })).kind).toBe('not-v7');
  });

  test('bad-response menyebut kemungkinan RouterOS 6', () => {
    const v = judgeRouter(input({ probe: failProbe('bad-response') }));
    expect(v.kind).toBe('bad-response');
    expect(v.message).toContain('mungkin RouterOS 6 atau perangkat lain');
  });

  test('cancelled bukan keadaan router: dinilai checking, tak pernah not-found/unavailable', () => {
    const v = judgeRouter(input({ probe: failProbe('cancelled'), search: null }));
    expect(v.kind).toBe('checking');
    expect(v.found).toEqual([]);
  });

  test('unavailable karena alamat router di bundel tak sah: pesan khusus yang bisa ditindaklanjuti', () => {
    const v = judgeRouter(
      input({ probe: { ok: false, outcome: 'unavailable', detail: 'bad-address' } }),
    );
    expect(v.kind).toBe('unavailable');
    expect(v.message).toBe(
      'Alamat router di bundel tidak sah. Hubungi admin untuk memperbaikinya.',
    );
  });

  test('unavailable', () => {
    expect(judgeRouter(input({ probe: failProbe('unavailable') })).kind).toBe('unavailable');
  });
});

describe('probe sukses', () => {
  test('versi 6.x = not-v7', () => {
    const v = judgeRouter(input({ probe: okProbe({ version: '6.48.6 (long-term)' }) }));
    expect(v.kind).toBe('not-v7');
    expect(v.marker).toBeNull();
  });

  test('versi tak terbaca = bad-response', () => {
    expect(judgeRouter(input({ probe: okProbe({ version: 'aneh' }) })).kind).toBe('bad-response');
  });

  test('fetch "false" = device-restricted', () => {
    expect(REQUIRED_DEVICE_FEATURES).toEqual(['fetch']);
    const v = judgeRouter(input({ probe: okProbe({ deviceMode: { fetch: 'false' } }) }));
    expect(v.kind).toBe('device-restricted');
    expect(v.message).toContain('fetch');
  });

  test('kunci fetch tak ada atau deviceMode null = ok', () => {
    expect(judgeRouter(input({ probe: okProbe({ deviceMode: {} }) })).kind).toBe('ok');
    expect(judgeRouter(input({ probe: okProbe({ deviceMode: null }) })).kind).toBe('ok');
  });

  test('marker: none, unreadable, out-of-sync, in-sync', () => {
    const marker = (m: RouterFacts['marker']) =>
      judgeRouter(input({ probe: okProbe({ marker: m }) })).marker;
    expect(marker({ readable: true, source: null })).toBe('none');
    expect(marker({ readable: false, source: null })).toBe('unreadable');
    expect(marker({ readable: true, source: markerSource(OTHER_HASH) })).toBe('out-of-sync');
    expect(marker({ readable: true, source: markerSource(HASH) })).toBe('in-sync');
    expect(judgeRouter(input()).kind).toBe('ok');
  });
});
