import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  type ClManifest,
  type ClProfile,
  type ClSettings,
  parseSettingsFile,
} from '../../shared/countrylock-bundle';
import { prepareInjectScript } from '../../shared/countrylock-inject-lines';
import {
  blocksInjectForSync,
  nextBridgeIndex,
  nextPingDelayMs,
  PlanError,
  planInject,
} from './inject-plan';
import type { MarkerState } from './router/types';
import { ScriptRenderError } from './script-template';

const FIXTURE_DIR = join(import.meta.dir, '..', 'fixtures', 'country-lock2');
const MIKROTIK_ID = 'brand-mikrotik';
const UBIQUITI_ID = 'brand-ubiquiti';

/** Pengaturan setara `config.QC` fixture (nilai dari berkas itu), dalam skema 2 melalui `parseSettingsFile`. */
function loadSettings(): ClSettings {
  const mode = (ip: string, ipServer: string, connectVia: string, interfaceBridge: string) => ({
    ip,
    ipServer,
    connectVia,
    interfaceBridge,
  });
  const parsed = parseSettingsFile(
    JSON.stringify({
      schema: 2,
      router: { ip: '192.168.88.2', username: 'admin', password: '', interfaceBridge: 'BridgeAll' },
      network: { computerIp: '192.168.88.10', prefixLength: 24 },
      profiles: [
        {
          brandId: MIKROTIK_ID,
          driver: 'mikrotik',
          username: 'admin',
          password: '',
          web: 'http://{ip}/webfig/#Wireless.WiFi_Interfaces.1',
          modes: {
            single: mode('192.168.88.1', '192.168.88.2', 'Server', 'BridgeAll'),
            multi: mode('', '192.168.88.2', 'Server', 'BridgeAll'),
          },
        },
        {
          brandId: UBIQUITI_ID,
          driver: 'ubiquiti',
          username: 'ubnt',
          password: 'ubnt',
          web: 'https://{ip}/',
          modes: {
            single: mode('192.168.88.50', '192.168.1.1', 'Target', 'UBNTSingle'),
            multi: mode('', '192.168.1.1', 'Target', 'UBNTMulti'),
          },
        },
      ],
    }),
  );
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.settings;
}

/** Skrip fixture: kunci = jalur di manifest (`<folder>/<file>`). */
function loadScripts(): Map<string, string> {
  const map = new Map<string, string>();
  for (const folder of ['MIKROTIK', 'UBIQUITI']) {
    for (const name of readdirSync(join(FIXTURE_DIR, folder))) {
      map.set(`${folder}/${name}`, readFileSync(join(FIXTURE_DIR, folder, name), 'utf8'));
    }
  }
  return map;
}

const settings = loadSettings();
const scripts = loadScripts();
const firmwares: ClManifest['firmwares'] = [
  { brandId: MIKROTIK_ID, code: 'AC', label: 'AC', scriptPath: 'MIKROTIK/mikrotik-ac.txt' },
  { brandId: MIKROTIK_ID, code: 'KOSONG', label: 'Kosong', scriptPath: null },
  { brandId: UBIQUITI_ID, code: 'WA', label: 'WA Firmware', scriptPath: 'UBIQUITI/WA.txt' },
  { brandId: UBIQUITI_ID, code: 'HILANG', label: 'Hilang', scriptPath: 'UBIQUITI/tidak-ada.txt' },
];
const SSH_KEY = 'AAAAB3NzaC1yc2EAAAABAwAAAQEAqTP7';

function profileOf(brandId: string, from: ClSettings = settings): ClProfile {
  const profile = from.profiles.find((entry) => entry.brandId === brandId);
  if (!profile) throw new Error(`profil ${brandId} tidak ada`);
  return profile;
}

const mikrotik = profileOf(MIKROTIK_ID);
const ubiquiti = profileOf(UBIQUITI_ID);

function planError(fn: () => unknown): PlanError {
  try {
    fn();
  } catch (error) {
    if (error instanceof PlanError) return error;
    throw error;
  }
  throw new Error('PlanError diharapkan, tetapi tidak dilempar');
}

describe('planInject', () => {
  test('mikrotik single AC: connectVia Server → sambung ke router dengan kredensial router; skrip memuat address=192.168.88.1', () => {
    const plan = planInject({
      settings,
      firmwares,
      scripts,
      profile: mikrotik,
      mode: 'single',
      firmwareCode: 'AC',
      target: { ip: '192.168.88.1', username: 'admin', password: '' },
      sshKey: '',
    });
    expect(plan.connect).toEqual({ host: '192.168.88.2', username: 'admin', password: '' });
    expect(plan.script).toContain('address=192.168.88.1');
    expect(plan.script).toContain('user="admin" password=""');
    expect(plan.script).not.toContain('{');
  });

  test('ubiquiti single WA: connectVia Target → sambung ke IP target; skrip memuat "192.168.1.1 ssh-rsa" dan kunci', () => {
    const plan = planInject({
      settings,
      firmwares,
      scripts,
      profile: ubiquiti,
      mode: 'single',
      firmwareCode: 'WA',
      target: { ip: '192.168.88.50', username: 'ubnt', password: 'ubnt' },
      sshKey: SSH_KEY,
    });
    expect(plan.connect).toEqual({ host: '192.168.88.50', username: 'ubnt', password: 'ubnt' });
    expect(plan.script).toContain('192.168.1.1 ssh-rsa');
    expect(plan.script).toContain(`ssh-rsa ${SSH_KEY} >>`);
    // {usernameServer}@{ipServer} dari router.username dan modes.single.ipServer
    expect(plan.script).toContain('scp admin@192.168.1.1:/temp/WA.bin');
  });

  test('multi mengabaikan connectVia: selalu ke IP target', () => {
    // Pengaturan uji: mikrotik.modes.multi.connectVia = Server.
    expect(mikrotik.modes.multi.connectVia).toBe('Server');
    const plan = planInject({
      settings,
      firmwares,
      scripts,
      profile: mikrotik,
      mode: 'multi',
      firmwareCode: 'AC',
      target: { ip: '192.168.88.77', username: 'admin', password: 'pw' },
      sshKey: '',
    });
    expect(plan.connect).toEqual({ host: '192.168.88.77', username: 'admin', password: 'pw' });
    expect(plan.script).toContain('address=192.168.88.77');
  });

  test('tujuan SSH via Server memakai kredensial router (bukan kredensial target) bila router berkredensial', () => {
    const custom: ClSettings = {
      ...settings,
      router: { ...settings.router, ip: '10.9.8.7', username: 'jump', password: 'rahasia-router' },
    };
    const plan = planInject({
      settings: custom,
      firmwares,
      scripts,
      profile: profileOf(MIKROTIK_ID, custom),
      mode: 'single',
      firmwareCode: 'AC',
      target: { ip: '192.168.88.1', username: 'admin', password: 'pw-target' },
      sshKey: '',
    });
    expect(plan.connect).toEqual({
      host: '10.9.8.7',
      username: 'jump',
      password: 'rahasia-router',
    });
    expect(plan.secrets).toContain('rahasia-router');
    expect(plan.secrets).toContain('pw-target');
  });

  test('firmware tak dikenal melempar FIRMWARE_UNKNOWN (juga bila kodenya milik Merk lain)', () => {
    const base = {
      settings,
      firmwares,
      scripts,
      profile: ubiquiti,
      mode: 'single' as const,
      target: { ip: '192.168.88.50', username: 'ubnt', password: 'ubnt' },
      sshKey: SSH_KEY,
    };
    expect(planError(() => planInject({ ...base, firmwareCode: 'TIDAK-ADA' })).code).toBe(
      'FIRMWARE_UNKNOWN',
    );
    // AC milik Mikrotik, bukan Ubiquiti
    expect(planError(() => planInject({ ...base, firmwareCode: 'AC' })).code).toBe(
      'FIRMWARE_UNKNOWN',
    );
  });

  test('scriptPath null, skrip tak ada di peta, atau peta kosong melempar SCRIPT_MISSING', () => {
    const base = {
      settings,
      firmwares,
      scripts,
      mode: 'single' as const,
      target: { ip: '192.168.88.50', username: 'ubnt', password: 'ubnt' },
      sshKey: SSH_KEY,
    };
    expect(
      planError(() => planInject({ ...base, profile: mikrotik, firmwareCode: 'KOSONG' })).code,
    ).toBe('SCRIPT_MISSING');
    expect(
      planError(() => planInject({ ...base, profile: ubiquiti, firmwareCode: 'HILANG' })).code,
    ).toBe('SCRIPT_MISSING');
    expect(
      planError(() =>
        planInject({ ...base, profile: ubiquiti, firmwareCode: 'WA', scripts: new Map() }),
      ).message,
    ).not.toMatch(/config\.QC/);
  });

  test('cara inject mengikuti driver profil, bukan id Merk', () => {
    // Id Merk berbeda (Merk lain ber-driver ubiquiti) tetap merender dengan aturan ubiquiti.
    const other: ClProfile = { ...ubiquiti, brandId: 'brand-lain' };
    const plan = planInject({
      settings,
      firmwares: [
        { brandId: 'brand-lain', code: 'WA', label: 'WA', scriptPath: 'UBIQUITI/WA.txt' },
      ],
      scripts,
      profile: other,
      mode: 'single',
      firmwareCode: 'WA',
      target: { ip: '192.168.88.50', username: 'ubnt', password: 'ubnt' },
      sshKey: SSH_KEY,
    });
    expect(plan.script).toContain('192.168.1.1 ssh-rsa');
  });

  test('nilai tak aman dirender aman: sandi berkutip di dalam kutip di-escape; nama pengguna berspasi tanpa kutip ditolak', () => {
    const base = {
      settings,
      firmwares,
      scripts,
      profile: mikrotik,
      mode: 'multi' as const,
      firmwareCode: 'AC',
      sshKey: '',
    };
    const plan = planInject({
      ...base,
      target: { ip: '192.168.88.77', username: 'admin', password: 'a"b$c' },
    });
    expect(plan.script).toContain('password="a\\"b\\$c"');
    // `user={usernameTarget}` pada skrip nyata tidak berkutip: nilai tak aman tak boleh lolos.
    try {
      planInject({ ...base, target: { ip: '192.168.88.77', username: 'a b', password: 'x' } });
      throw new Error('ScriptRenderError diharapkan');
    } catch (error) {
      expect(error).toBeInstanceOf(ScriptRenderError);
      expect((error as ScriptRenderError).code).toBe('UNSAFE_BARE_VALUE');
    }
  });

  test('plan.secrets memuat kata sandi target dan router beserta semua bentuk sisipannya, tanpa string kosong', () => {
    const plan = planInject({
      settings,
      firmwares,
      scripts,
      profile: mikrotik,
      mode: 'single',
      firmwareCode: 'AC',
      sshKey: '',
      target: { ip: '192.168.88.77', username: 'admin', password: 'a"b$c' },
    });
    expect(plan.secrets).toContain('a"b$c');
    expect(plan.secrets).toContain('a\\"b\\$c');
    expect(plan.secrets).not.toContain('');
    // Sandi router uji kosong: tidak menambah apa pun.
    expect(settings.router.password).toBe('');
    // Bentuk terescape yang benar-benar tampil di skrip termuat di secrets.
    expect(plan.script).toContain('password="a\\"b\\$c"');
  });
});

describe('pemeriksaan skrip sesudah render (inject per baris)', () => {
  // Nilai yang memuat kutip, `$`, spasi, `#`, dan kurung: tidak boleh membuat skrip contoh ditolak.
  const NASTY_TARGET = 'a"b$c #{}';
  const NASTY_ROUTER = "a b'c";
  const LONG_KEY = `AAAAB3NzaC1yc2EAAAADAQABAAABAQ${'q+/9'.repeat(80)}==`;
  const nasty: ClSettings = {
    ...settings,
    router: { ...settings.router, password: NASTY_ROUTER },
  };

  test('17 skrip contoh lolos sesudah render dengan nilai jahat', () => {
    const files = [...scripts.keys()];
    expect(files).toHaveLength(17);
    const counts = new Map<string, number>();
    for (const path of files) {
      const brandId = path.startsWith('MIKROTIK/') ? MIKROTIK_ID : UBIQUITI_ID;
      const profile = profileOf(brandId, nasty);
      const plan = planInject({
        settings: nasty,
        firmwares: [{ brandId, code: path, label: path, scriptPath: path }],
        scripts,
        profile,
        mode: 'single',
        firmwareCode: path,
        target: { ip: '192.168.88.77', username: profile.username, password: NASTY_TARGET },
        sshKey: LONG_KEY,
      });
      // Render tidak menambah atau mengurangi perintah dibanding skrip mentah.
      const raw = prepareInjectScript(scripts.get(path) as string, profile.driver);
      if (!raw.ok) throw new Error(`skrip mentah ${path} ditolak`);
      expect(plan.commands.map((c) => c.sourceLine)).toEqual(raw.commands.map((c) => c.sourceLine));
      expect(plan.commands).toEqual(
        (prepareInjectScript(plan.script, profile.driver) as typeof raw).commands,
      );
      counts.set(path, plan.commands.length);
    }
    expect([...new Set(counts.values())].sort()).toEqual([4, 5]);
    expect(counts.get('MIKROTIK/mikrotik-2.txt')).toBe(4);
    expect(counts.get('MIKROTIK/mikrotik-hapac2.txt')).toBe(5);
    expect(counts.get('UBIQUITI/XW.txt')).toBe(5);
    expect(counts.get('UBIQUITI/M.txt')).toBe(4);
  });

  test('skrip tanpa perintah: PlanError SCRIPT_REJECTED tanpa nomor baris', () => {
    const error = planError(() =>
      planInject({
        settings,
        firmwares: [{ brandId: UBIQUITI_ID, code: 'K', label: 'K', scriptPath: 'k.txt' }],
        scripts: new Map([['k.txt', '# belum ditulis\n']]),
        profile: ubiquiti,
        mode: 'single',
        firmwareCode: 'K',
        target: { ip: '192.168.88.50', username: 'ubnt', password: 'rahasia1' },
        sshKey: '',
      }),
    );
    expect(error.code).toBe('SCRIPT_REJECTED');
    expect(error.message).toStartWith('Skrip tidak dapat dikirim: Belum ada perintah');
  });

  test('skrip sesudah render ditolak: PlanError SCRIPT_REJECTED tanpa isi baris', () => {
    const error = planError(() =>
      planInject({
        settings,
        firmwares: [{ brandId: UBIQUITI_ID, code: 'CD', label: 'CD', scriptPath: 'cd.txt' }],
        scripts: new Map([['cd.txt', 'cd {passwordTarget}']]),
        profile: ubiquiti,
        mode: 'single',
        firmwareCode: 'CD',
        target: { ip: '192.168.88.50', username: 'ubnt', password: 'rahasia1' },
        sshKey: '',
      }),
    );
    expect(error.code).toBe('SCRIPT_REJECTED');
    expect(error.message).toContain('baris 1');
    expect(error.message).not.toContain('rahasia1');
  });
});

describe('nextPingDelayMs', () => {
  test('nextPingDelayMs: success 800, unreachable 500, error 500, timeout 200', () => {
    expect(nextPingDelayMs('success')).toBe(800);
    expect(nextPingDelayMs('success', true)).toBe(200);
    expect(nextPingDelayMs('unreachable', true)).toBe(500);
    expect(nextPingDelayMs('unreachable')).toBe(500);
    expect(nextPingDelayMs('error')).toBe(500);
    expect(nextPingDelayMs('timeout')).toBe(200);
  });
});

describe('nextBridgeIndex', () => {
  test('nextBridgeIndex: naik hanya bila sukses, kembali ke 0 setelah indeks terakhir, tetap saat gagal', () => {
    expect(nextBridgeIndex(0, 3, true)).toBe(1);
    expect(nextBridgeIndex(1, 3, true)).toBe(2);
    expect(nextBridgeIndex(2, 3, true)).toBe(0);
    expect(nextBridgeIndex(0, 3, false)).toBe(0);
    expect(nextBridgeIndex(2, 3, false)).toBe(2);
  });

  test('nextBridgeIndex: indeks di luar rentang dan daftar kosong aman', () => {
    expect(nextBridgeIndex(7, 3, true)).toBe(0);
    expect(nextBridgeIndex(0, 0, true)).toBe(0);
    expect(nextBridgeIndex(0, 1, true)).toBe(0);
  });
});

describe('blocksInjectForSync', () => {
  test.each<[MarkerState, boolean]>([
    ['in-sync', false],
    ['out-of-sync', true],
    ['none', true],
    ['unreadable', true],
  ])('%s -> %s', (marker, expected) => {
    expect(blocksInjectForSync(marker)).toBe(expected);
  });
});
