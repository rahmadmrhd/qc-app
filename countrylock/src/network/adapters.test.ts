import { describe, expect, test } from 'bun:test';
import { carriesInternet, pickAdapter, sameSegment, wiredCandidates } from './adapters';
import type { NetAdapter } from './types';

const adapter = (over: Partial<NetAdapter> = {}): NetAdapter => ({
  mac: 'AA-BB-CC-00-00-01',
  name: 'Ethernet',
  index: 10,
  status: 'up',
  hardware: true,
  wired: true,
  carriesDefaultRoute: false,
  defaultGateways: [],
  dhcp: false,
  addresses: [],
  ...over,
});

describe('sameSegment', () => {
  test('/24 sama dan beda', () => {
    expect(sameSegment('10.3.1.50', '10.3.1.1', 24)).toBe(true);
    expect(sameSegment('10.3.1.50', '10.3.2.1', 24)).toBe(false);
  });
  test('/16, /32, /1', () => {
    expect(sameSegment('10.3.1.50', '10.3.200.9', 16)).toBe(true);
    expect(sameSegment('10.3.1.50', '10.4.1.50', 16)).toBe(false);
    expect(sameSegment('10.3.1.50', '10.3.1.50', 32)).toBe(true);
    expect(sameSegment('10.3.1.50', '10.3.1.51', 32)).toBe(false);
    expect(sameSegment('10.3.1.50', '100.3.1.50', 1)).toBe(true);
    expect(sameSegment('10.3.1.50', '200.3.1.50', 1)).toBe(false);
  });
  test('IP atau awalan tak sah = false', () => {
    expect(sameSegment('10.3.1', '10.3.1.1', 24)).toBe(false);
    expect(sameSegment('10.3.1.1', 'abc', 24)).toBe(false);
    expect(sameSegment('10.3.1.1', '10.3.1.2', 0)).toBe(false);
    expect(sameSegment('10.3.1.1', '10.3.1.2', 33)).toBe(false);
    expect(sameSegment('10.3.1.1', '10.3.1.2', 24.5)).toBe(false);
  });
});

describe('carriesInternet (keputusan 35)', () => {
  const ROUTER = '10.3.1.1';
  const withGw = (...gateways: string[]) =>
    adapter({ carriesDefaultRoute: gateways.length > 0, defaultGateways: gateways });

  test('rute default ke router jump bundel BUKAN internet', () => {
    expect(carriesInternet(withGw(ROUTER), ROUTER)).toBe(false);
  });
  test('rute default ke gateway lain = internet', () => {
    expect(carriesInternet(withGw('192.168.1.1'), ROUTER)).toBe(true);
  });
  test('dua rute default campuran (satu ke router, satu ke lain) = internet', () => {
    expect(carriesInternet(withGw(ROUTER, '192.168.1.1'), ROUTER)).toBe(true);
  });
  test('tanpa rute default = bukan internet', () => {
    expect(carriesInternet(withGw(), ROUTER)).toBe(false);
  });
  test('ada rute default tetapi gateway tak diketahui = internet (konservatif)', () => {
    expect(
      carriesInternet(adapter({ carriesDefaultRoute: true, defaultGateways: [] }), ROUTER),
    ).toBe(true);
  });
  test('router tak diketahui (null): gateway apa pun dianggap internet', () => {
    expect(carriesInternet(withGw(ROUTER), null)).toBe(true);
  });
});

describe('pickAdapter dengan router jump (keputusan 35)', () => {
  test('satu-satunya adapter berkabel yang gateway-nya router jump terpilih otomatis', () => {
    const a = adapter({ carriesDefaultRoute: true, defaultGateways: ['10.3.1.1'] });
    const r = pickAdapter({ adapters: [a] }, null, '10.3.1.1');
    expect(r.adapter?.mac).toBe(a.mac);
    expect(r.needsChoice).toBe(false);
    expect(r.choices[0]?.carriesInternet).toBe(false);
  });
  test('gateway lain: tetap harus dipilih operator dan ditandai pembawa internet', () => {
    const a = adapter({ carriesDefaultRoute: true, defaultGateways: ['192.168.1.1'] });
    const r = pickAdapter({ adapters: [a] }, null, '10.3.1.1');
    expect(r.adapter).toBeNull();
    expect(r.needsChoice).toBe(true);
    expect(r.choices[0]?.carriesInternet).toBe(true);
  });
  test('tanpa argumen router, perilaku lama (rute default = internet) tetap', () => {
    const a = adapter({ carriesDefaultRoute: true, defaultGateways: ['10.3.1.1'] });
    expect(pickAdapter({ adapters: [a] }, null, null).needsChoice).toBe(true);
  });

  test('routerIp WAJIB (tanpa nilai bawaan): memanggil tanpanya gagal di typecheck', () => {
    // Pemanggil yang lupa mengisinya tidak boleh diam-diam kembali ke definisi lama (keputusan 35).
    // @ts-expect-error routerIp wajib
    const r = pickAdapter({ adapters: [] }, null);
    expect(r.adapter).toBeNull();
  });
});

describe('wiredCandidates', () => {
  test('Wi-Fi dan adapter virtual tidak pernah kandidat', () => {
    const list = wiredCandidates({
      adapters: [
        adapter({ mac: 'AA-BB-CC-00-00-01' }),
        adapter({ mac: 'AA-BB-CC-00-00-02', wired: false }),
        adapter({ mac: 'AA-BB-CC-00-00-03', hardware: false }),
      ],
    });
    expect(list.map((a) => a.mac)).toEqual(['AA-BB-CC-00-00-01']);
  });
});

describe('pickAdapter', () => {
  test('satu kandidat bukan pembawa internet terpilih otomatis', () => {
    const r = pickAdapter({ adapters: [adapter()] }, null, null);
    expect(r.adapter?.mac).toBe('AA-BB-CC-00-00-01');
    expect(r.needsChoice).toBe(false);
    expect(r.choices).toEqual([
      { mac: 'AA-BB-CC-00-00-01', name: 'Ethernet', carriesInternet: false },
    ]);
  });

  test('MAC tersimpan menang bila ada (beda huruf dan pemisah tetap cocok)', () => {
    const snap = {
      adapters: [adapter(), adapter({ mac: 'AA-BB-CC-00-00-02', name: 'Ethernet 2' })],
    };
    const r = pickAdapter(snap, 'aa:bb:cc:00:00:02', null);
    expect(r.adapter?.name).toBe('Ethernet 2');
    expect(r.needsChoice).toBe(false);
  });

  test('MAC tersimpan hilang jatuh ke heuristik', () => {
    const r = pickAdapter({ adapters: [adapter()] }, 'AA-BB-CC-99-99-99', null);
    expect(r.adapter?.mac).toBe('AA-BB-CC-00-00-01');
  });

  test('dua kandidat tanpa pilihan = needsChoice', () => {
    const snap = {
      adapters: [adapter(), adapter({ mac: 'AA-BB-CC-00-00-02', name: 'Ethernet 2' })],
    };
    const r = pickAdapter(snap, null, null);
    expect(r.adapter).toBeNull();
    expect(r.needsChoice).toBe(true);
    expect(r.choices).toHaveLength(2);
  });

  test('satu pembawa internet + satu bukan: yang bukan terpilih', () => {
    const snap = {
      adapters: [
        adapter({ carriesDefaultRoute: true }),
        adapter({ mac: 'AA-BB-CC-00-00-02', name: 'Ethernet 2' }),
      ],
    };
    expect(pickAdapter(snap, null, null).adapter?.name).toBe('Ethernet 2');
  });

  test('hanya satu kandidat tetapi pembawa internet = needsChoice dengan carriesInternet', () => {
    const r = pickAdapter({ adapters: [adapter({ carriesDefaultRoute: true })] }, null, null);
    expect(r.adapter).toBeNull();
    expect(r.needsChoice).toBe(true);
    expect(r.choices[0]?.carriesInternet).toBe(true);
  });

  test('tanpa kandidat', () => {
    const r = pickAdapter({ adapters: [adapter({ wired: false })] }, null, null);
    expect(r).toEqual({ adapter: null, choices: [], needsChoice: false });
  });
});
