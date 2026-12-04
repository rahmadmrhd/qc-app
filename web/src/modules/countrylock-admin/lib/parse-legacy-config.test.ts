import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseSettingsFile } from '@shared/countrylock-bundle';
import { describe, expect, test } from 'vitest';
import {
  type LegacyBrandIds,
  type LegacyScriptFile,
  parseLegacyConfig,
  validateNetwork,
  withNetwork,
} from './parse-legacy-config';

const FIXTURE = join(__dirname, '../../../../../countrylock/fixtures/country-lock2');
const configText = readFileSync(join(FIXTURE, 'config.QC'), 'utf-8');

/** Id Merk (Data Item) yang dipilih admin untuk dua driver config.QC lama. */
const IDS: LegacyBrandIds = { mikrotik: 'brand-mikrotik', ubiquiti: 'brand-ubiquiti' };

function parse(text: string, files: readonly LegacyScriptFile[]) {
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

describe('nama berkas disesuaikan saat impor', () => {
  /** config.QC kecil: satu firmware Mikrotik per entri `[kode, nama berkas]`. */
  const small = (...entries: [string, string][]) =>
    JSON.stringify({
      server: { ip: '10.0.0.2', interfaceBridge: 'br' },
      mikrotik: {
        folder: 'MIKROTIK',
        firmware: Object.fromEntries(entries.map(([code, file]) => [code, { label: code, file }])),
      },
    });
  const scriptsFor = (...names: string[]) => names.map((path) => ({ path, text: `# ${path}` }));
  const pathsOf = (result: ReturnType<typeof parse>) =>
    result.request?.scripts.map((script) => script.path);

  test('nama bermasalah disesuaikan dan firmware mengikuti', () => {
    const result = parse(small(['A', 'a b.rsc'], ['B', 'a b.rsc']), scriptsFor('a b.rsc'));
    expect(result.renames).toEqual([{ from: 'MIKROTIK/a b.rsc', to: 'MIKROTIK/a-b.rsc' }]);
    expect(result.blockers).toEqual([]);
    expect(pathsOf(result)).toEqual(['MIKROTIK/a-b.rsc']);
    expect(result.request?.firmwares.map((firmware) => firmware.scriptPath)).toEqual([
      'MIKROTIK/a-b.rsc',
      'MIKROTIK/a-b.rsc',
    ]);
  });

  test('tabrakan a b.rsc dengan a-b.rsc menahan impor', () => {
    const result = parse(
      small(['A', 'a-b.rsc'], ['B', 'a b.rsc']),
      scriptsFor('a-b.rsc', 'a b.rsc'),
    );
    expect(result.blockers).toHaveLength(1);
    expect(result.blockers[0]).toMatch(/a-b\.rsc.*a b\.rsc/);
  });

  test('berkas yang sudah ada di server dengan huruf berbeda dibiarkan apa adanya', () => {
    const result = parseLegacyConfig(
      small(['A', 'a b.rsc']),
      scriptsFor('a b.rsc'),
      IDS,
      new Set(['mikrotik/A B.rsc']),
    );
    expect(result.renames).toEqual([]);
    expect(result.blockers).toEqual([]);
    expect(pathsOf(result)).toEqual(['MIKROTIK/a b.rsc']);
    expect(result.request?.firmwares.map((firmware) => firmware.scriptPath)).toEqual([
      'MIKROTIK/a b.rsc',
    ]);
  });

  test('dua jalur yang hanya berbeda huruf besar/kecil juga menahan impor', () => {
    const result = parse(small(['A', 'x.rsc'], ['B', 'X.rsc']), scriptsFor('x.rsc'));
    expect(result.blockers).toHaveLength(1);
  });

  test('hasil penyesuaian yang menabrak berkas di server menahan impor', () => {
    const result = parseLegacyConfig(
      small(['A', 'a b.rsc']),
      scriptsFor('a b.rsc'),
      IDS,
      new Set(['mikrotik/A-B.rsc']),
    );
    expect(result.blockers).toHaveLength(1);
    expect(result.blockers[0]).toMatch(/sudah ada di server/);
    expect(result.renames).toEqual([]);
  });

  test('berkas lama bernama persis sama tidak disesuaikan', () => {
    const result = parseLegacyConfig(
      small(['A', 'a b.rsc'], ['B', 'foto.png']),
      scriptsFor('a b.rsc', 'foto.png'),
      IDS,
      new Set(['MIKROTIK/a b.rsc', 'MIKROTIK/foto.png']),
    );
    expect(result).toMatchObject({ renames: [], blockers: [], problems: [] });
    expect(pathsOf(result)).toEqual(['MIKROTIK/a b.rsc', 'MIKROTIK/foto.png']);
  });

  test('nama yang tetap tidak sah setelah disesuaikan menahan impor', () => {
    const result = parse(small(['A', 'CON.rsc']), scriptsFor('CON.rsc'));
    expect(result.blockers).toHaveLength(1);
    expect(result.blockers[0]).toMatch(/cadangan Windows/);
  });

  test('berkas baru yang ditolak menurut nama atau isi tidak diimpor dan didaftar', () => {
    const result = parse(small(['A', 'foto.png'], ['B', 'dok.rsc'], ['C', 'gambar.rsc']), [
      { path: 'foto.png', text: '# x' },
      { path: 'dok.rsc', text: '%PDF-1.7' },
      // Byte awal PNG tidak selamat dari pembacaan teks: halaman menyerahkannya terpisah.
      {
        path: 'gambar.rsc',
        text: '�PNG',
        head: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      },
    ]);
    expect(result.request?.scripts).toEqual([]);
    expect(result.request?.firmwares.map((firmware) => firmware.scriptPath)).toEqual([
      null,
      null,
      null,
    ]);
    expect(result.blockers).toEqual([]);
    expect(result.problems).toEqual([
      'Berkas MIKROTIK/foto.png ditolak (berkas gambar .png); tidak diimpor',
      'Berkas MIKROTIK/dok.rsc ditolak (isinya PDF); tidak diimpor',
      'Berkas MIKROTIK/gambar.rsc ditolak (isinya gambar); tidak diimpor',
    ]);
  });
});

describe('batas 20 folder pada impor', () => {
  const stored = (count: number) =>
    Array.from({ length: count }, (_, index) => ({ area: 'computer' as const, path: `f${index}` }));
  const config = JSON.stringify({
    server: { ip: '10.0.0.2', interfaceBridge: 'br' },
    mikrotik: { folder: 'MIKROTIK', firmware: { A: { label: 'A', file: 'a.rsc' } } },
  });
  const run = (
    folders: readonly { area: 'computer' | 'router'; path: string }[],
    existing: ReadonlySet<string> = new Set(),
  ) => parseLegacyConfig(config, [{ path: 'a.rsc', text: '# a' }], IDS, existing, folders);

  test('menambah folder melewati batas menahan impor', () => {
    expect(run(stored(20)).blockers).toEqual([
      'Paling banyak 20 folder: impor ini menambah 1 folder, sedangkan sudah ada 20',
    ]);
    expect(run(stored(19)).blockers).toEqual([]);
  });

  test('folder yang sudah ada atau berkas yang dilewati tidak dihitung', () => {
    const full = [...stored(19), { area: 'computer' as const, path: 'mikrotik' }];
    expect(run(full).blockers).toEqual([]);
    expect(run(stored(20), new Set(['MIKROTIK/a.rsc'])).blockers).toEqual([]);
  });
});

describe('skrip impor berkarakter tersembunyi (spek 2026-12-04 §7.10)', () => {
  const config = JSON.stringify({
    server: { ip: '10.0.0.2', interfaceBridge: 'br' },
    mikrotik: { folder: 'MIKROTIK', firmware: { A: { label: 'A', file: 'a.rsc' } } },
  });
  const files = [{ path: 'a.rsc', text: ':put 1\n:put \u200B2' }];

  test('tidak diimpor dan didaftar beserta barisnya', () => {
    const result = parseLegacyConfig(config, files, IDS);
    expect(result.request?.scripts).toEqual([]);
    expect(result.problems).toContain(
      'Berkas MIKROTIK/a.rsc ditolak (Baris 2 memuat karakter tersembunyi); tidak diimpor',
    );
  });

  test('berkas yang sudah ada di draf dilewati server, jadi tidak diperiksa', () => {
    const result = parseLegacyConfig(config, files, IDS, new Set(['MIKROTIK/a.rsc']));
    expect(result.request?.scripts).toHaveLength(1);
  });
});
