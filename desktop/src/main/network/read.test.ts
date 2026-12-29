import { readFileSync } from 'node:fs';
import {
  carriesInternet,
  judgeNetwork,
  type NetAdapter,
  UNREADABLE_GATEWAY,
} from '@countrylock/network';
import { describe, expect, test } from 'vitest';
import { parseSnapshot, READ_SCRIPT, ReadError, readNetwork } from './read';

const fixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8');

describe('parseSnapshot', () => {
  test('komputer nyata tersanitasi: Ethernet Disconnected dengan enam alamat deprecated', () => {
    const { adapters } = parseSnapshot(fixture('real-disconnected-six'));
    expect(adapters).toHaveLength(3);
    const eth = adapters.find((a) => a.name === 'Ethernet');
    expect(eth).toMatchObject({
      mac: 'AA-BB-CC-00-00-01',
      index: 12,
      status: 'disconnected',
      hardware: true,
      wired: true,
      carriesDefaultRoute: false,
    });
    expect(eth?.addresses).toHaveLength(6);
    expect(eth?.addresses.every((a) => a.state === 'deprecated')).toBe(true);
    const wifi = adapters.find((a) => a.name === 'Wi-Fi');
    expect(wifi).toMatchObject({ wired: false, carriesDefaultRoute: true, status: 'up' });
    expect(wifi?.addresses[0]).toEqual({
      ip: '192.168.1.20',
      prefixLength: 24,
      state: 'preferred',
    });
    // Adapter virtual bermedia 802.3 tetap bukan perangkat keras.
    expect(adapters.find((a) => a.name.startsWith('vEthernet'))).toMatchObject({
      hardware: false,
      wired: true,
    });
  });

  test('satu adapter dan satu alamat (ConvertTo-Json menghasilkan objek) tetap menjadi larik', () => {
    const { adapters } = parseSnapshot(fixture('single-object'));
    expect(adapters).toHaveLength(1);
    expect(adapters[0]?.addresses).toEqual([
      { ip: '10.3.1.50', prefixLength: 24, state: 'preferred' },
    ]);
  });

  test('bentuk menyimpang: larik di puncak, objek adapter di puncak, BOM, peringatan sebelum JSON', () => {
    const one = JSON.parse(fixture('single-object')).adapters;
    expect(parseSnapshot(JSON.stringify([one])).adapters).toHaveLength(1);
    expect(parseSnapshot(JSON.stringify(one)).adapters).toHaveLength(1);
    expect(parseSnapshot(`\uFEFF${fixture('single-object')}`).adapters).toHaveLength(1);
    expect(
      parseSnapshot(`PERINGATAN: sesuatu\r\n${fixture('single-object').trim()}\r\n`).adapters,
    ).toHaveLength(1);
  });

  test('defaultGateways: NextHop rute default per adapter; carriesDefaultRoute ikut menyala; hilang = kosong', () => {
    const one = (extra: Record<string, unknown>) =>
      parseSnapshot(
        JSON.stringify({
          adapters: [
            {
              name: 'E',
              mac: 'AA-BB-CC-00-00-09',
              index: 3,
              status: 'Up',
              hardware: true,
              mediaType: '802.3',
              ...extra,
            },
          ],
        }),
      ).adapters[0];
    expect(one({ defaultGateways: ['10.3.1.1'] })).toMatchObject({
      defaultGateways: ['10.3.1.1'],
      carriesDefaultRoute: true,
    });
    expect(one({ defaultGateways: ['10.3.1.1', '192.168.1.1'] })?.defaultGateways).toEqual([
      '10.3.1.1',
      '192.168.1.1',
    ]);
    // Satu NextHop dari ConvertTo-Json bisa berupa string tunggal, bukan larik.
    expect(one({ defaultGateways: '10.3.1.1' })?.defaultGateways).toEqual(['10.3.1.1']);
    // Entri rusak dibuang; bidang hilang = kosong; carriesDefaultRoute lama tetap dibaca.
    // NextHop tak terbaca TIDAK dibuang diam-diam: ia menjadi penanda '' (tak pernah sama dengan router jump) agar adapter
    // dianggap pembawa internet secara konservatif, sama dengan yang dilihat skrip admin.
    expect(one({ defaultGateways: ['x', null, '10.3.1.1'] })?.defaultGateways).toEqual([
      UNREADABLE_GATEWAY,
      UNREADABLE_GATEWAY,
      '10.3.1.1',
    ]);
    expect(one({})).toMatchObject({ defaultGateways: [], carriesDefaultRoute: false });
    expect(one({ carriesDefaultRoute: true })).toMatchObject({
      defaultGateways: [],
      carriesDefaultRoute: true,
    });
  });

  test('satu NextHop router jump + satu NextHop tak terbaca => carriesInternet true => verdict dhcp tanpa fix', () => {
    const adapter = parseSnapshot(
      JSON.stringify({
        adapters: [
          {
            name: 'Ethernet',
            mac: 'AA-BB-CC-00-00-09',
            index: 3,
            status: 'Up',
            hardware: true,
            mediaType: '802.3',
            dhcp: true,
            defaultGateways: ['10.3.1.1', 'bukan-ip'],
          },
        ],
      }),
    );
    const [a] = adapter.adapters;
    expect(a?.defaultGateways).toEqual(['10.3.1.1', UNREADABLE_GATEWAY]);
    expect(carriesInternet(a as NetAdapter, '10.3.1.1')).toBe(true);
    // Tanpa entri tak terbaca, router jump saja BUKAN internet (kontrol).
    const clean = parseSnapshot(
      JSON.stringify({
        adapters: [
          {
            name: 'Ethernet',
            mac: 'AA-BB-CC-00-00-09',
            index: 3,
            status: 'Up',
            hardware: true,
            mediaType: '802.3',
            dhcp: true,
            defaultGateways: ['10.3.1.1'],
          },
        ],
      }),
    );
    expect(carriesInternet(clean.adapters[0] as NetAdapter, '10.3.1.1')).toBe(false);
    const verdict = judgeNetwork({
      snapshot: adapter,
      expected: { computerIp: '10.3.1.50', prefixLength: 24, routerIp: '10.3.1.1' },
      savedMac: 'AA-BB-CC-00-00-09',
      pending: false,
      readFailed: false,
    });
    expect(verdict.kind).toBe('dhcp');
    expect(verdict.fix).toBeNull();
  });

  test('skrip baca memuat NextHop rute default per adapter', () => {
    expect(READ_SCRIPT).toContain('defaultGateways=@(');
    expect(READ_SCRIPT).toContain('.NextHop');
  });

  test('dhcp: true dari skrip, string Enabled, atau angka 1 = aktif; hilang atau tak terbaca = mati', () => {
    const one = (extra: Record<string, unknown>) =>
      parseSnapshot(
        JSON.stringify({
          adapters: [
            {
              name: 'E',
              mac: 'AA-BB-CC-00-00-09',
              index: 3,
              status: 'Up',
              hardware: true,
              mediaType: '802.3',
              ...extra,
            },
          ],
        }),
      ).adapters[0]?.dhcp;
    expect(one({ dhcp: true })).toBe(true);
    expect(one({ dhcp: 'Enabled' })).toBe(true);
    expect(one({ dhcp: 1 })).toBe(true);
    expect(one({ dhcp: false })).toBe(false);
    expect(one({ dhcp: 'Disabled' })).toBe(false);
    expect(one({})).toBe(false);
    expect(one({ dhcp: null })).toBe(false);
    expect(one({ dhcp: 'aneh' })).toBe(false);
  });

  test('fixture komputer ber-DHCP: adapter dengan dhcp true terbaca, yang lain mati', () => {
    const { adapters } = parseSnapshot(fixture('dhcp-enabled'));
    expect(adapters.find((a) => a.name === 'Ethernet')?.dhcp).toBe(true);
    expect(adapters.find((a) => a.name === 'Wi-Fi')?.dhcp).toBe(true);
    expect(adapters.find((a) => a.name === 'Wi-Fi')?.defaultGateways).toEqual(['192.168.1.1']);
    expect(adapters.find((a) => a.name === 'Ethernet')?.defaultGateways).toEqual(['10.3.1.1']);
    expect(adapters.find((a) => a.name.startsWith('vEthernet'))?.dhcp).toBe(false);
    // Fixture lama tanpa bidang dhcp: semuanya mati.
    expect(parseSnapshot(fixture('real-disconnected-six')).adapters.every((a) => !a.dhcp)).toBe(
      true,
    );
  });

  test('skrip baca membaca Get-NetIPInterface (hanya-baca) sesudah prelude modul', () => {
    expect(READ_SCRIPT).toContain('Get-NetIPInterface -AddressFamily IPv4');
    expect(READ_SCRIPT.indexOf('Get-NetIPInterface')).toBeGreaterThan(
      READ_SCRIPT.lastIndexOf('Import-Module'),
    );
    expect(READ_SCRIPT).not.toMatch(/Set-Net|New-Net|Remove-Net/);
  });

  test('adapter tanpa alamat (larik kosong dan null)', () => {
    const { adapters } = parseSnapshot(fixture('no-addresses'));
    expect(adapters).toHaveLength(2);
    expect(adapters.every((a) => a.addresses.length === 0)).toBe(true);
  });

  test('status Disabled, Not Present, dan status lain', () => {
    const { adapters } = parseSnapshot(fixture('disabled-not-present'));
    expect(adapters.map((a) => a.status)).toEqual(['disabled', 'not-present', 'other']);
  });

  test('MAC bertanda titik dua atau huruf kecil dinormalisasi; MAC rusak dan alamat rusak dibuang', () => {
    const { adapters } = parseSnapshot(
      JSON.stringify({
        adapters: [
          {
            name: 'A',
            mac: 'aa:bb:cc:00:00:07',
            index: 1,
            status: 'Up',
            hardware: true,
            mediaType: '802.3',
            addresses: [
              { ip: '10.0.0.1', prefixLength: 24, state: 'Preferred' },
              { ip: 'x', prefixLength: 24, state: 4 },
              { ip: '10.0.0.2', prefixLength: 99, state: 4 },
            ],
          },
          { name: 'B', mac: '', index: 2, status: 'Up' },
          { name: 'C', mac: 'AA-BB-CC-00-00-08', index: 1.5, status: 'Up' },
        ],
      }),
    );
    expect(adapters).toHaveLength(1);
    expect(adapters[0]?.mac).toBe('AA-BB-CC-00-00-07');
    expect(adapters[0]?.addresses).toEqual([
      { ip: '10.0.0.1', prefixLength: 24, state: 'preferred' },
    ]);
  });

  test('stdout bukan JSON, kosong, atau bentuk tak dikenal = ReadError', () => {
    expect(() => parseSnapshot('')).toThrow(ReadError);
    expect(() => parseSnapshot('   \r\n')).toThrow(ReadError);
    expect(() => parseSnapshot('bukan json')).toThrow(ReadError);
    expect(() => parseSnapshot('42')).toThrow(ReadError);
    expect(() => parseSnapshot('{"foo":1}')).toThrow(ReadError);
    expect(() => parseSnapshot('null')).toThrow(ReadError);
  });
});

describe('readNetwork', () => {
  test('memakai skrip baca tetap dengan batas waktu', async () => {
    const calls: { script: string; timeoutMs: number }[] = [];
    const snap = await readNetwork(async (script, opts) => {
      calls.push({ script, ...opts });
      return fixture('single-object');
    });
    expect(snap.adapters).toHaveLength(1);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.script).toBe(READ_SCRIPT);
    expect(calls[0]?.timeoutMs).toBeGreaterThan(0);
    expect(READ_SCRIPT).not.toContain('"');
  });

  test('modul jaringan diimpor dari System32 SEBELUM cmdlet jaringan apa pun, dengan PSModulePath dikunci', () => {
    expect(READ_SCRIPT.indexOf('$sd=[Environment]::SystemDirectory')).toBeLessThan(
      READ_SCRIPT.indexOf('$env:PSModulePath='),
    );
    expect(READ_SCRIPT).not.toMatch(/SystemRoot|windir/i);
    const psModulePath = READ_SCRIPT.indexOf('$env:PSModulePath=');
    const firstImport = READ_SCRIPT.indexOf('Import-Module');
    const firstCmdlet = READ_SCRIPT.search(/(Get|Set|New|Remove)-Net/);
    expect(psModulePath).toBeGreaterThanOrEqual(0);
    expect(psModulePath).toBeLessThan(firstImport);
    expect(firstImport).toBeLessThan(firstCmdlet);
    expect(READ_SCRIPT).toContain('NetAdapter\\NetAdapter.psd1');
    expect(READ_SCRIPT).toContain('NetTCPIP\\NetTCPIP.psd1');
    expect(READ_SCRIPT).not.toContain('"');
  });

  test('runner melempar (ENOENT, timeout) = ReadError', async () => {
    await expect(
      readNetwork(async () => {
        throw Object.assign(new Error('spawn powershell.exe ENOENT'), { code: 'ENOENT' });
      }),
    ).rejects.toBeInstanceOf(ReadError);
    await expect(
      readNetwork(async () => {
        throw Object.assign(new Error('timed out'), { killed: true });
      }),
    ).rejects.toBeInstanceOf(ReadError);
  });

  test('keluaran sampah dari runner = ReadError', async () => {
    await expect(readNetwork(async () => 'sampah')).rejects.toBeInstanceOf(ReadError);
  });
});

describe('sebab kegagalan PowerShell', () => {
  test.each([
    [{ killed: true }, 'timeout'],
    [{ code: 4 }, 'modules'],
    [{ code: 'ENOENT' }, 'blocked'],
    [{ code: 1 }, 'failed'],
  ])('%o = %s', async (extra, problem) => {
    const run = async () => {
      throw Object.assign(new Error('x'), extra);
    };
    await expect(readNetwork(run)).rejects.toMatchObject({ problem });
  });
});
