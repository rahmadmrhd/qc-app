import { describe, expect, test } from 'bun:test';
import type { ExpectedNetwork, NetAdapter, NetAddress, NetworkSnapshot } from './types';
import { judgeNetwork, NETWORK_CHECKING_MESSAGE, networkHoldOf } from './verdict';

const EXPECTED: ExpectedNetwork = {
  computerIp: '10.3.1.50',
  prefixLength: 24,
  routerIp: '10.3.1.1',
};

const addr = (ip: string, over: Partial<NetAddress> = {}): NetAddress => ({
  ip,
  prefixLength: 24,
  state: 'preferred',
  ...over,
});

const eth = (over: Partial<NetAdapter> = {}): NetAdapter => ({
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

const wifi = (over: Partial<NetAdapter> = {}): NetAdapter => ({
  mac: 'AA-BB-CC-00-00-99',
  name: 'Wi-Fi',
  index: 5,
  status: 'up',
  hardware: true,
  wired: false,
  carriesDefaultRoute: true,
  defaultGateways: ['192.168.1.1'],
  dhcp: true,
  addresses: [addr('192.168.1.20')],
  ...over,
});

const judge = (adapters: NetAdapter[], over: Partial<Parameters<typeof judgeNetwork>[0]> = {}) =>
  judgeNetwork({
    snapshot: { adapters } as NetworkSnapshot,
    expected: EXPECTED,
    savedMac: null,
    pending: false,
    readFailed: false,
    ...over,
  });

describe('judgeNetwork', () => {
  test('tanpa bundel = no-bundle dan tidak menahan', () => {
    const v = judge([eth()], { expected: null });
    expect(v.kind).toBe('no-bundle');
    expect(networkHoldOf(v, false)).toBeNull();
  });

  test('no-bundle menang atas pending', () => {
    expect(judge([eth()], { expected: null, pending: true }).kind).toBe('no-bundle');
  });

  test('pending = checking dan menahan', () => {
    const v = judge([eth()], { pending: true });
    expect(v.kind).toBe('checking');
    expect(networkHoldOf(v, false)).toBe(NETWORK_CHECKING_MESSAGE);
  });

  test('router di luar segmen = bundle-inconsistent', () => {
    const v = judge([eth()], { expected: { ...EXPECTED, routerIp: '10.9.9.1' } });
    expect(v.kind).toBe('bundle-inconsistent');
    expect(v.message).toContain('admin');
    expect(networkHoldOf(v, false)).toBe(v.message);
  });

  test('tanpa adapter berkabel = no-adapter', () => {
    expect(judge([wifi()]).kind).toBe('no-adapter');
  });

  test('dua adapter berkabel tanpa pilihan = choose-adapter dengan daftar pilihan', () => {
    const v = judge([eth(), eth({ mac: 'AA-BB-CC-00-00-02', name: 'Ethernet 2' })]);
    expect(v.kind).toBe('choose-adapter');
    expect(v.choices).toHaveLength(2);
    expect(v.adapterMac).toBeNull();
  });

  test('satu-satunya adapter berkabel membawa internet = choose-adapter dengan pesan yang benar untuk satu pilihan', () => {
    const v = judge([eth({ carriesDefaultRoute: true }), wifi()]);
    expect(v.kind).toBe('choose-adapter');
    expect(v.choices).toHaveLength(1);
    expect(v.choices[0]?.carriesInternet).toBe(true);
    expect(v.message).not.toContain('lebih dari satu');
    expect(v.message).toContain('internet');
    expect(v.message.length).toBeLessThanOrEqual(200);
    expect(networkHoldOf(v, false)).toBe(v.message);
  });

  test('pilihan tersimpan menyelesaikan choose-adapter', () => {
    const v = judge(
      [
        eth(),
        eth({ mac: 'AA-BB-CC-00-00-02', name: 'Ethernet 2', addresses: [addr('10.3.1.50')] }),
      ],
      { savedMac: 'AA-BB-CC-00-00-02' },
    );
    expect(v.kind).toBe('ok');
    expect(v.adapterName).toBe('Ethernet 2');
  });

  test('keadaan nyata: Ethernet Disconnected dengan enam alamat deprecated = cable', () => {
    const six = [
      '192.168.88.10',
      '192.168.1.5',
      '10.0.0.5',
      '172.16.0.5',
      '10.3.1.50',
      '10.9.9.9',
    ].map((ip) => addr(ip, { state: 'deprecated' }));
    const v = judge([eth({ status: 'disconnected', addresses: six }), wifi()]);
    expect(v.kind).toBe('cable');
    expect(v.adapterName).toBe('Ethernet');
    expect(v.fix).toBeNull();
    expect(networkHoldOf(v, false)).toBe(v.message);
  });

  test.each(['disabled', 'not-present', 'other'] as const)('status %s = adapter-off', (status) => {
    expect(judge([eth({ status })]).kind).toBe('adapter-off');
  });

  test('alamat bundel duplicate = conflict', () => {
    const v = judge([eth({ addresses: [addr('10.3.1.50', { state: 'duplicate' })] })]);
    expect(v.kind).toBe('conflict');
    expect(v.fix).toBeNull();
  });

  test('alamat bundel di adapter lain yang up = conflict menyebut nama adapter itu', () => {
    const v = judge([eth(), wifi({ name: 'USB Dongle', addresses: [addr('10.3.1.50')] })]);
    expect(v.kind).toBe('conflict');
    expect(v.message).toContain('USB Dongle');
  });

  test('alamat bundel di adapter lain yang tidak up bukan konflik', () => {
    const v = judge([
      eth({ addresses: [addr('10.3.1.50')] }),
      wifi({ status: 'disconnected', addresses: [addr('10.3.1.50', { state: 'deprecated' })] }),
    ]);
    expect(v.kind).toBe('ok');
  });

  test('alamat bundel preferred dengan awalan sama = ok dan tidak menahan', () => {
    const v = judge([eth({ addresses: [addr('10.3.1.50'), addr('192.168.88.10')] }), wifi()]);
    expect(v.kind).toBe('ok');
    expect(v.adapterMac).toBe('AA-BB-CC-00-00-01');
    expect(networkHoldOf(v, false)).toBeNull();
  });

  test('banyak alamat statis tanpa alamat bundel = needs-fix add', () => {
    const six = [
      '192.168.88.10',
      '192.168.1.5',
      '10.0.0.5',
      '172.16.0.5',
      '10.9.9.9',
      '10.8.8.8',
    ].map((ip) => addr(ip));
    const v = judge([eth({ addresses: six }), wifi()]);
    expect(v.kind).toBe('needs-fix');
    expect(v.fix).toBe('add');
  });

  test('adapter tanpa alamat = needs-fix add', () => {
    expect(judge([eth()]).fix).toBe('add');
  });

  test('awalan beda = needs-fix fix-prefix', () => {
    const v = judge([eth({ addresses: [addr('10.3.1.50', { prefixLength: 16 })] })]);
    expect(v.kind).toBe('needs-fix');
    expect(v.fix).toBe('fix-prefix');
  });

  test('tentative padahal up = needs-fix tanpa tombol, pesan menunggu Windows', () => {
    const v = judge([eth({ addresses: [addr('10.3.1.50', { state: 'tentative' })] })]);
    expect(v.kind).toBe('needs-fix');
    expect(v.fix).toBeNull();
    expect(v.message).toContain('Windows');
  });

  test('alamat bundel deprecated padahal adapter up = needs-fix tanpa tombol dan tanpa pesan "menunggu Windows"', () => {
    for (const state of ['deprecated', 'other'] as const) {
      const v = judge([eth({ addresses: [addr('10.3.1.50', { state })] })]);
      expect(v.kind).toBe('needs-fix');
      expect(v.fix).toBeNull();
      expect(v.message).not.toContain('menunggu');
      expect(v.message).toContain('nyalakan');
      expect(v.message).toContain('Periksa lagi');
      expect(v.message.length).toBeLessThanOrEqual(200);
    }
  });

  test('pembacaan gagal = unavailable; snapshot kosong juga', () => {
    expect(judge([eth()], { readFailed: true }).kind).toBe('unavailable');
    expect(
      judgeNetwork({
        snapshot: null,
        expected: EXPECTED,
        savedMac: null,
        pending: false,
        readFailed: false,
      }).kind,
    ).toBe('unavailable');
  });

  test('pesan muat di batas kanal 200 karakter walau nama adapter panjang', () => {
    const long = 'N'.repeat(300);
    for (const status of ['disconnected', 'disabled'] as const) {
      expect(judge([eth({ name: long, status })]).message.length).toBeLessThanOrEqual(200);
    }
    expect(judge([eth({ name: long })]).message.length).toBeLessThanOrEqual(200);
  });
});

describe('judgeNetwork: DHCP (keputusan 34)', () => {
  const bundleAddr = addr('10.3.1.50');

  test('DHCP aktif pada adapter yang bukan pembawa internet = dhcp dengan fix disable-dhcp, menahan inject', () => {
    const v = judge([eth({ dhcp: true })]);
    expect(v.kind).toBe('dhcp');
    expect(v.fix).toBe('disable-dhcp');
    expect(v.adapterName).toBe('Ethernet');
    expect(v.message).toContain('DHCP');
    expect(v.message.length).toBeLessThanOrEqual(200);
    expect(networkHoldOf(v, false)).toBe(v.message);
    // Pintasan tidak melepasnya (khusus unavailable).
    expect(networkHoldOf(v, true)).toBe(v.message);
  });

  test('DHCP aktif pada adapter pembawa internet = dhcp tanpa tombol (fix null), pesan menyebut internet tidak diputus', () => {
    // Satu-satunya adapter berkabel yang membawa internet harus dipilih operator lebih dulu (choose-adapter).
    const v = judge([eth({ dhcp: true, carriesDefaultRoute: true })], {
      savedMac: 'AA-BB-CC-00-00-01',
    });
    expect(v.kind).toBe('dhcp');
    expect(v.fix).toBeNull();
    expect(v.message).toContain('internet');
    expect(v.message).toContain('Periksa lagi');
    expect(v.message.length).toBeLessThanOrEqual(200);
    expect(networkHoldOf(v, false)).toBe(v.message);
  });

  test('DHCP aktif walau alamat bundel sudah ada (mis. dari lease) = bukan ok', () => {
    const v = judge([eth({ dhcp: true, addresses: [bundleAddr] })]);
    expect(v.kind).toBe('dhcp');
    expect(v.fix).toBe('disable-dhcp');
  });

  test('ok hanya bila DHCP mati', () => {
    expect(judge([eth({ dhcp: false, addresses: [bundleAddr] })]).kind).toBe('ok');
    expect(judge([eth({ dhcp: true, addresses: [bundleAddr] })]).kind).not.toBe('ok');
  });

  test('keputusan 35: gateway = router jump BUKAN internet, jadi dhcp tetap punya fix disable-dhcp', () => {
    const v = judge([
      eth({ dhcp: true, carriesDefaultRoute: true, defaultGateways: ['10.3.1.1'] }),
    ]);
    expect(v.kind).toBe('dhcp');
    expect(v.fix).toBe('disable-dhcp');
  });

  test('keputusan 35: satu-satunya adapter berkabel ber-gateway router jump terpilih otomatis (bukan choose-adapter)', () => {
    const v = judge([eth({ carriesDefaultRoute: true, defaultGateways: ['10.3.1.1'] }), wifi()]);
    expect(v.kind).not.toBe('choose-adapter');
    expect(v.adapterMac).toBe('AA-BB-CC-00-00-01');
  });

  test('keputusan 35: gateway lain atau campuran = internet, fix null', () => {
    for (const defaultGateways of [['192.168.1.1'], ['10.3.1.1', '192.168.1.1']]) {
      const v = judge([eth({ dhcp: true, carriesDefaultRoute: true, defaultGateways })], {
        savedMac: 'AA-BB-CC-00-00-01',
      });
      expect(v.kind).toBe('dhcp');
      expect(v.fix).toBeNull();
    }
  });

  test('keputusan 35: tanpa rute default = bukan internet', () => {
    const v = judge([eth({ dhcp: true, carriesDefaultRoute: false, defaultGateways: [] })]);
    expect(v.fix).toBe('disable-dhcp');
  });

  test('urutan: kabel, adapter mati, dan konflik didahulukan atas dhcp', () => {
    expect(judge([eth({ dhcp: true, status: 'disconnected' })]).kind).toBe('cable');
    expect(judge([eth({ dhcp: true, status: 'disabled' })]).kind).toBe('adapter-off');
    expect(
      judge([eth({ dhcp: true, addresses: [addr('10.3.1.50', { state: 'duplicate' })] })]).kind,
    ).toBe('conflict');
    expect(judge([eth({ dhcp: true }), wifi({ name: 'USB', addresses: [bundleAddr] })]).kind).toBe(
      'conflict',
    );
  });

  test('dhcp didahulukan atas needs-fix (tambah alamat, awalan beda, menunggu Windows)', () => {
    for (const addresses of [
      [],
      [addr('10.3.1.50', { prefixLength: 16 })],
      [addr('10.3.1.50', { state: 'tentative' })],
    ]) {
      expect(judge([eth({ dhcp: true, addresses })]).kind).toBe('dhcp');
    }
  });

  test('checking, bundle-inconsistent, dan unavailable tetap didahulukan atas dhcp', () => {
    expect(judge([eth({ dhcp: true })], { pending: true }).kind).toBe('checking');
    expect(judge([eth({ dhcp: true })], { readFailed: true }).kind).toBe('unavailable');
    expect(
      judge([eth({ dhcp: true })], { expected: { ...EXPECTED, routerIp: '10.9.9.1' } }).kind,
    ).toBe('bundle-inconsistent');
  });

  test('nama adapter panjang tetap muat di batas pesan', () => {
    const long = 'N'.repeat(300);
    expect(judge([eth({ name: long, dhcp: true })]).message.length).toBeLessThanOrEqual(200);
    expect(
      judge([eth({ name: long, dhcp: true, carriesDefaultRoute: true })], {
        savedMac: 'AA-BB-CC-00-00-01',
      }).message.length,
    ).toBeLessThanOrEqual(200);
  });
});

describe('networkHoldOf', () => {
  const v = judge([eth()], { readFailed: true });

  test('unavailable ditahan, kecuali pintasan aktif', () => {
    expect(networkHoldOf(v, false)).toBe(v.message);
    expect(networkHoldOf(v, true)).toBeNull();
  });

  test('pintasan tidak melepas verdict lain', () => {
    const fix = judge([eth()]);
    expect(fix.kind).toBe('needs-fix');
    expect(networkHoldOf(fix, true)).toBe(fix.message);
    const cable = judge([eth({ status: 'disconnected' })]);
    expect(networkHoldOf(cable, true)).toBe(cable.message);
  });

  test('ok dan no-bundle tidak menahan', () => {
    expect(networkHoldOf(judge([eth({ addresses: [addr('10.3.1.50')] })]), false)).toBeNull();
    expect(networkHoldOf(judge([eth()], { expected: null }), false)).toBeNull();
  });
});
