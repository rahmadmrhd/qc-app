import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseSettingsFile } from '@shared/countrylock-bundle';
import { describe, expect, test } from 'vitest';
import {
  type LegacyBrandIds,
  parseLegacyConfig,
  validateNetwork,
  withNetwork,
} from './parse-legacy-config';

const FIXTURE = join(__dirname, '../../../../../countrylock/fixtures/country-lock2');
const configText = readFileSync(join(FIXTURE, 'config.QC'), 'utf-8');

/** Id Merk (Data Item) yang dipilih admin untuk dua driver config.QC lama. */
const IDS: LegacyBrandIds = { mikrotik: 'brand-mikrotik', ubiquiti: 'brand-ubiquiti' };

function parse(text: string, files: readonly { path: string; text: string }[]) {
  return parseLegacyConfig(text, files, IDS);
}

/** Semua skrip fixture sebagai berkas terpilih (hanya nama berkas, seperti pilihan berkas di peramban). */
function fixtureScripts() {
  const files: { path: string; text: string }[] = [];
  for (const folder of ['MIKROTIK', 'UBIQUITI']) {
    for (const name of readdirSync(join(FIXTURE, folder))) {
      files.push({ path: name, text: readFileSync(join(FIXTURE, folder, name), 'utf-8') });
    }
  }
  return files;
}

describe('parseLegacyConfig dengan config.QC contoh', () => {
  const result = parse(configText, fixtureScripts());

  test('menghasilkan 17 firmware (8 Mikrotik + 9 Ubiquiti) dengan jalur skrip folder/berkas', () => {
    expect(result.request).not.toBeNull();
    const firmwares = result.request?.firmwares ?? [];
    expect(firmwares).toHaveLength(17);
    expect(firmwares.filter((firmware) => firmware.brandId === IDS.mikrotik)).toHaveLength(8);
    expect(firmwares.filter((firmware) => firmware.brandId === IDS.ubiquiti)).toHaveLength(9);
    expect(firmwares.find((firmware) => firmware.code === 'AC')).toEqual({
      brandId: IDS.mikrotik,
      code: 'AC',
      label: 'AC',
      scriptPath: 'MIKROTIK/mikrotik-ac.txt',
    });
    expect(firmwares.find((firmware) => firmware.code === 'af5xhd')).toMatchObject({
      brandId: IDS.ubiquiti,
      scriptPath: 'UBIQUITI/AF5XHD.txt',
    });
  });

  test('skrip diberi jalur folder/berkas dan id Merk dari firmware yang merujuknya', () => {
    const scripts = result.request?.scripts ?? [];
    expect(scripts).toHaveLength(17);
    const ac = scripts.find((script) => script.path === 'MIKROTIK/mikrotik-ac.txt');
    expect(ac?.brandId).toBe(IDS.mikrotik);
    expect(ac?.text.length).toBeGreaterThan(0);
    expect(scripts.find((script) => script.path === 'UBIQUITI/XM.txt')?.brandId).toBe(IDS.ubiquiti);
  });

  test('pengaturan hasil pemetaan lolos validasi settings.json skema 2 dengan satu profil per driver', () => {
    const settings = result.request?.settings;
    expect(settings).toBeDefined();
    const withNet = withNetwork(result.request as NonNullable<typeof result.request>, {
      computerIp: '192.168.88.9',
      prefixLength: 24,
    });
    expect(parseSettingsFile(JSON.stringify(withNet.settings)).ok).toBe(true);
    expect(settings?.router).toMatchObject({
      ip: '192.168.88.2',
      username: 'admin',
      interfaceBridge: 'BridgeAll',
    });
    expect(settings?.schema).toBe(2);
    expect(settings?.profiles.map((profile) => [profile.brandId, profile.driver])).toEqual([
      [IDS.mikrotik, 'mikrotik'],
      [IDS.ubiquiti, 'ubiquiti'],
    ]);
    expect(settings?.profiles[0]).not.toHaveProperty('label');
    expect(settings?.profiles[0]?.modes.single).toMatchObject({
      ip: '192.168.88.1',
      connectVia: 'Server',
      interfaceBridge: 'BridgeAll',
    });
    expect(settings?.profiles[1]?.modes.single).toMatchObject({
      ip: '192.168.88.50',
      ipServer: '192.168.1.1',
      connectVia: 'Target',
    });
    // Mode Multi tidak punya IP target.
    expect(settings?.profiles[1]?.modes.multi.ip).toBe('');
  });

  test('IP komputer tidak ditebak: hasil tanpa network dan tanpa masalah soal IP komputer', () => {
    expect(result.request?.settings).not.toHaveProperty('network');
    expect(result.problems.some((problem) => /IP komputer/.test(problem))).toBe(false);
  });

  test('peringatan informasi (sshKeys diabaikan) bukan masalah', () => {
    expect(result.problems.some((problem) => /sshKeys/.test(problem))).toBe(false);
    expect(result.notes.some((note) => /sshKeys/.test(note))).toBe(true);
  });
});

describe('parseLegacyConfig: kasus bermasalah', () => {
  test('skrip yang dirujuk firmware tetapi tidak dipilih: firmware tanpa skrip dan masalah dilaporkan', () => {
    const files = fixtureScripts().filter((file) => file.path !== 'mikrotik-ac.txt');
    const result = parse(configText, files);
    expect(
      result.request?.firmwares.find((firmware) => firmware.code === 'AC')?.scriptPath,
    ).toBeNull();
    expect(result.request?.scripts).toHaveLength(16);
    expect(result.problems.some((problem) => /mikrotik-ac\.txt/.test(problem))).toBe(true);
  });

  test('berkas terpilih yang tak dirujuk firmware mana pun dilewati dan dilaporkan', () => {
    const files = [...fixtureScripts(), { path: 'catatan.txt', text: 'x' }];
    const result = parse(configText, files);
    expect(result.request?.scripts.some((script) => script.path.endsWith('catatan.txt'))).toBe(
      false,
    );
    expect(result.problems.some((problem) => /catatan\.txt/.test(problem))).toBe(true);
  });

  test('pencocokan nama berkas tak peka huruf besar/kecil', () => {
    const files = fixtureScripts().map((file) =>
      file.path === 'XM.txt' ? { ...file, path: 'xm.TXT' } : file,
    );
    const result = parse(configText, files);
    expect(result.request?.scripts.some((script) => script.path === 'UBIQUITI/XM.txt')).toBe(true);
  });

  test('JSON rusak: tidak ada permintaan dan masalah menjelaskan', () => {
    const result = parse('{ "server": ', []);
    expect(result.request).toBeNull();
    expect(result.problems[0]).toMatch(/config\.QC/);
  });

  test('server.ip kosong: tidak ada permintaan', () => {
    const result = parse(JSON.stringify({ mikrotik: {}, server: { ip: '' } }), []);
    expect(result.request).toBeNull();
    expect(result.problems[0]).toMatch(/server\.ip/);
  });

  test('")" nyasar di luar string: dibersihkan, dilaporkan, dan impor tetap dapat jalan', () => {
    const broken = configText.replace('"version": 5', '"version": 5)');
    const result = parse(broken, fixtureScripts());
    expect(result.request).not.toBeNull();
    expect(result.problems.some((problem) => /nyasar/.test(problem))).toBe(true);
    expect(result.request?.firmwares).toHaveLength(17);
  });

  test('")" di dalam nilai string (kunci SSH contoh) tidak dianggap nyasar', () => {
    const result = parse(configText, fixtureScripts());
    expect(result.problems.some((problem) => /nyasar/.test(problem))).toBe(false);
  });

  test('config tanpa node merk: firmware hanya merk yang ada, profil tetap dua', () => {
    const only = JSON.stringify({
      server: { ip: '10.0.0.2', interfaceBridge: 'br' },
      mikrotik: { folder: 'M', firmware: { A: { label: 'A', file: 'a.txt' } } },
    });
    const result = parse(only, [{ path: 'a.txt', text: '# x' }]);
    expect(result.request?.firmwares).toEqual([
      { brandId: IDS.mikrotik, code: 'A', label: 'A', scriptPath: 'M/a.txt' },
    ]);
    // Merk Ubiquiti tidak ada di config: profilnya diisi bawaan agar dokumen tetap sah.
    expect(result.request?.settings.profiles).toHaveLength(2);
    const withNet = withNetwork(result.request as NonNullable<typeof result.request>, {
      computerIp: '10.0.0.9',
      prefixLength: 24,
    });
    expect(parseSettingsFile(JSON.stringify(withNet.settings)).ok).toBe(true);
    expect(withNet.settings.network.computerIp).toBe('10.0.0.9');
  });
});

describe('validateNetwork', () => {
  test('IP dan prefix sah menghasilkan jaringan (dipangkas)', () => {
    expect(validateNetwork({ computerIp: ' 192.168.88.9 ', prefix: '24' })).toEqual({
      ok: true,
      network: { computerIp: '192.168.88.9', prefixLength: 24 },
    });
  });

  test('kosong: keduanya wajib', () => {
    expect(validateNetwork({ computerIp: '', prefix: '' })).toMatchObject({
      ok: false,
      ipError: expect.stringMatching(/wajib/),
      prefixError: expect.stringMatching(/wajib/),
    });
  });

  test.each(['300.1.1.1', '1.2.3', 'abc', '10.0.0.1/24', '1.2.3.4.5'])(
    'IP tidak sah %s ditolak',
    (value) => {
      const result = validateNetwork({ computerIp: value, prefix: '24' });
      expect(result.ok).toBe(false);
      expect(!result.ok && result.ipError).toMatch(/IPv4/);
    },
  );

  test.each(['0', '33', '2.5', 'x', '-1'])('prefix tidak sah %s ditolak', (value) => {
    const result = validateNetwork({ computerIp: '10.0.0.9', prefix: value });
    expect(result.ok).toBe(false);
    expect(!result.ok && result.prefixError).toMatch(/1-32/);
  });
});

describe('berkas kembar antar folder', () => {
  test('nama sama dengan isi berbeda: dilaporkan, firmware yang merujuknya tanpa skrip (tidak saling menimpa diam-diam)', () => {
    const files = [
      ...fixtureScripts(),
      { path: 'mikrotik-ac.txt', text: '# versi lain dari folder lain' },
    ];
    const result = parse(configText, files);
    expect(
      result.problems.some(
        (problem) => /mikrotik-ac\.txt/.test(problem) && /lebih dari satu/.test(problem),
      ),
    ).toBe(true);
    const ac = result.request?.firmwares.find((firmware) => firmware.code === 'AC');
    expect(ac?.scriptPath).toBeNull();
    expect(
      result.request?.scripts.some((script) => script.path === 'MIKROTIK/mikrotik-ac.txt'),
    ).toBe(false);
  });

  test('nama sama dengan isi persis sama (dipilih dua kali): digabung tanpa masalah', () => {
    const scripts = fixtureScripts();
    const ac = scripts.find((file) => file.path === 'mikrotik-ac.txt');
    const result = parse(configText, [
      ...scripts,
      { path: 'mikrotik-ac.txt', text: ac?.text ?? '' },
    ]);
    expect(result.problems.some((problem) => /lebih dari satu/.test(problem))).toBe(false);
    expect(result.request?.firmwares.find((firmware) => firmware.code === 'AC')?.scriptPath).toBe(
      'MIKROTIK/mikrotik-ac.txt',
    );
  });
});
