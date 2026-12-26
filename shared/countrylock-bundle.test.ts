import { describe, expect, test } from 'bun:test';
import {
  analyzeScript,
  applyFolderCasing,
  areaOfRole,
  autoRenameClPath,
  bundleMembership,
  CL_BINARY_MAX_BYTES,
  CL_CHUNK_BYTES,
  CL_FILES_MAX,
  CL_FOLDERS_MAX,
  CL_NAME_MESSAGE,
  CL_PATH_MAX,
  CL_TEXT_MAX_BYTES,
  type ClDraftFile,
  type ClFirmwareRef,
  canonicalHashInput,
  computeIpPool,
  countryLockBrandOf,
  DISCARD_NAMES,
  dhcpServerPoolRanges,
  driverOf,
  driversOfScript,
  exceedsFolderLimit,
  extractPlaceholders,
  extractTempRefs,
  FIRMWARE_CODE_MAX,
  hasForbiddenControl,
  hiddenCharLine,
  hiddenCharPattern,
  isClTextContent,
  missingFolders,
  NOT_IN_BUNDLE_CODE,
  PLACEHOLDER_NAMES,
  parentFolders,
  parseSettingsFile,
  pathKey,
  readRouterNetwork,
  routerChanges,
  routerRecordProblem,
  routerUsedBy,
  SETTINGS_PATH,
  sanitizeClPath,
  scriptDriversOf,
  scriptIssues,
  sendableIssues,
  stripBom,
  upgradeSettingsV1,
  validateClPath,
  validateDraft,
  validateNewClPath,
} from './countrylock-bundle';
import { INJECT_LINE_MESSAGES } from './countrylock-inject-lines';
import { hasBidiControls, hasControlChars } from './text';

const MODE_SINGLE = {
  ip: '192.168.88.2',
  ipServer: '192.168.88.1',
  connectVia: 'Target',
  interfaceBridge: 'bridge1',
};
const MODE_MULTI = {
  ip: '',
  ipServer: '192.168.88.1',
  connectVia: 'Server',
  interfaceBridge: 'bridge1',
};

const MIKROTIK_ID = 'brand-mikrotik';
const UBIQUITI_ID = 'brand-ubiquiti';

const UBIQUITI_MODES = {
  single: { ...MODE_SINGLE, ip: '192.168.1.20', ipServer: '192.168.1.1', connectVia: 'Server' },
  multi: { ...MODE_MULTI, ipServer: '192.168.1.1' },
};

const VALID_SETTINGS = {
  schema: 2,
  router: { ip: '192.168.88.1', username: 'admin', password: '', interfaceBridge: 'bridge1' },
  network: { computerIp: '192.168.88.10', prefixLength: 24 },
  profiles: [
    {
      brandId: MIKROTIK_ID,
      driver: 'mikrotik',
      username: 'admin',
      password: '',
      web: 'http://{ip}/',
      modes: { single: MODE_SINGLE, multi: MODE_MULTI },
    },
    {
      brandId: UBIQUITI_ID,
      driver: 'ubiquiti',
      username: 'ubnt',
      password: 'ubnt',
      web: 'https://{ip}/',
      modes: UBIQUITI_MODES,
    },
  ],
};

const V1_SETTINGS = {
  schema: 1,
  router: VALID_SETTINGS.router,
  network: VALID_SETTINGS.network,
  brands: {
    mikrotik: {
      label: 'Mikrotik',
      username: 'admin',
      password: '',
      web: 'http://{ip}/',
      modes: { single: MODE_SINGLE, multi: MODE_MULTI },
    },
    ubiquiti: {
      label: 'Ubiquiti',
      username: 'ubnt',
      password: 'ubnt',
      web: 'https://{ip}/',
      modes: UBIQUITI_MODES,
    },
  },
};

const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);

// `routerDesired` konsisten dengan `VALID_SETTINGS.router` (alamat .1 pada "bridge1"), dipakai bawaan `settingsFile()`
// agar draf dasar yang dipakai banyak tes `validateDraft` tidak ikut memicu pemeriksaan router Task 2
// (ROUTER_IP_NOT_IN_ADDRESSES dkk.) tanpa tiap tes harus menyusun `routerDesired` sendiri.
const DRAFT_ROUTER_DESIRED = {
  bridges: [{ name: 'bridge1' }],
  addresses: [{ address: '192.168.88.1/24', bridge: 'bridge1' }],
  dhcpServers: [],
  dhcpNetworks: [],
};
const DRAFT_SETTINGS = { ...VALID_SETTINGS, schema: 3, routerDesired: DRAFT_ROUTER_DESIRED };

function settingsFile(text: string = JSON.stringify(DRAFT_SETTINGS)): ClDraftFile {
  return { path: SETTINGS_PATH, role: 'settings', sha256: HASH_A, size: text.length, text };
}

function scriptFile(path: string, text: string): ClDraftFile {
  return { path, role: 'script', sha256: HASH_B, size: text.length, text };
}

function routerFile(path: string): ClDraftFile {
  return { path, role: 'router', sha256: HASH_B, size: 10 };
}

const FIRMWARE: ClFirmwareRef = {
  brandId: MIKROTIK_ID,
  code: 'AC',
  scriptPath: 'mikrotik/AC.rsc',
};

function routerText(path: string, text: string): ClDraftFile {
  return { path, role: 'router', sha256: HASH_B, size: text.length, text };
}

function codes(issues: { code: string }[]): string[] {
  return issues.map((issue) => issue.code);
}

describe('konstanta', () => {
  test('batas sesuai spek', () => {
    expect(CL_TEXT_MAX_BYTES).toBe(200 * 1024);
    expect(CL_BINARY_MAX_BYTES).toBe(64 * 1024 * 1024);
    expect(CL_CHUNK_BYTES).toBe(4 * 1024 * 1024);
    expect(CL_PATH_MAX).toBe(200);
    expect(CL_FILES_MAX).toBe(400);
    expect(FIRMWARE_CODE_MAX).toBe(40);
    expect(SETTINGS_PATH).toBe('settings.json');
    expect([...PLACEHOLDER_NAMES]).toEqual([
      'ipTarget',
      'usernameTarget',
      'passwordTarget',
      'ipServer',
      'usernameServer',
      'passwordServer',
      'sshKey',
    ]);
  });
});

describe('validateClPath', () => {
  test('menolak jalur berbahaya atau tak sah', () => {
    expect(validateClPath('')).not.toBeNull();
    expect(validateClPath('/a')).not.toBeNull();
    expect(validateClPath('a/../b')).not.toBeNull();
    expect(validateClPath('..')).not.toBeNull();
    expect(validateClPath('a\\b')).not.toBeNull();
    expect(validateClPath('a//b')).not.toBeNull();
    expect(validateClPath('a/')).not.toBeNull();
    expect(validateClPath('a\u0000b')).not.toBeNull();
    expect(validateClPath('a‮b')).not.toBeNull();
    expect(validateClPath('a'.repeat(CL_PATH_MAX + 1))).not.toBeNull();
  });

  test('menolak jalur yang berbahaya di Windows (nama cadangan, akhiran titik/spasi, karakter terlarang, drive, ADS)', () => {
    for (const bad of [
      'CON',
      'con.rsc',
      'mikrotik/PRN.txt',
      'Aux.tar.gz',
      'NUL',
      'a/com1.rsc',
      'COM9',
      'lpt3.sh',
      'x/LPT1',
      'COM¹.rsc',
      'a/nama.',
      'a/nama ',
      'a./b',
      'a /b',
      'a<b',
      'a>b',
      'a"b',
      'a|b',
      'a?b',
      'a*b',
      'C:/x.rsc',
      'C:x',
      'a:b',
      'file.txt:stream',
    ]) {
      expect(validateClPath(bad), bad).not.toBeNull();
    }
  });

  test('jalur biasa tetap lolos (nama mirip cadangan tetapi bukan, titik di tengah, huruf besar)', () => {
    for (const good of [
      'mikrotik/IDN.rsc',
      'console.rsc',
      'COM10.rsc',
      'COM0',
      'LPT',
      'nul-x.rsc',
      'a.b.c',
      'Mikrotik/AC v2.rsc',
      '.hidden',
    ]) {
      expect(validateClPath(good), good).toBeNull();
    }
  });

  test('menerima jalur biasa', () => {
    expect(validateClPath('mikrotik/IDN.rsc')).toBeNull();
    expect(validateClPath('settings.json')).toBeNull();
    expect(validateClPath('a'.repeat(CL_PATH_MAX))).toBeNull();
  });

  test('pathKey huruf kecil untuk deteksi bentrok huruf besar/kecil', () => {
    expect(pathKey('Mikrotik/AC.rsc')).toBe('mikrotik/ac.rsc');
  });
});

describe('extractTempRefs', () => {
  test('mengambil nama berkas /temp tanpa duplikat, urut kemunculan', () => {
    expect(extractTempRefs('src-path=/temp/customblock-x.npk\n/temp/a.bin /temp/a.bin')).toEqual([
      'customblock-x.npk',
      'a.bin',
    ]);
  });

  test('menghentikan nama di kutip dan mengabaikan jalur lain bernama temp', () => {
    expect(extractTempRefs('/file remove "/temp/x.cfg"; /disk/temp/y.bin')).toEqual(['x.cfg']);
    expect(extractTempRefs('tidak ada rujukan')).toEqual([]);
  });
});

describe('extractPlaceholders', () => {
  test('isi {nama} unik', () => {
    expect(extractPlaceholders('{ipTarget} {nope} {ipTarget}')).toEqual(['ipTarget', 'nope']);
    expect(extractPlaceholders('tanpa placeholder')).toEqual([]);
  });

  test('urut kemunculan pertama walau nama berulang berselang', () => {
    expect(extractPlaceholders('{b} {a} {b} {{c}} {} {a}')).toEqual(['b', 'a', 'c']);
  });
});

describe('countryLockBrandOf', () => {
  test('mengenali Mikrotik dan Ubiquiti tanpa peka huruf besar/kecil dan spasi', () => {
    expect(countryLockBrandOf('Mikrotik')).toBe('mikrotik');
    expect(countryLockBrandOf('  UBIQUITI ')).toBe('ubiquiti');
    expect(countryLockBrandOf('TP-Link')).toBeNull();
    expect(countryLockBrandOf('')).toBeNull();
  });
});

describe('computeIpPool', () => {
  // Paritas dengan pool `ALL` nyata di `qc-sebelum-uji-20261204.rsc` baris 18-19:
  // `add name=ALL ranges=192.168.88.1,192.168.88.3-192.168.88.49,192.168.88.51-192.168.88.254` —
  // subnet 192.168.88.0/24 dikecualikan .2 (alamat router di BridgeAll) dan .50 (alias NAT di BridgeAll).
  test('paritas dengan pool ALL nyata (dua pengecualian menengah)', () => {
    expect(computeIpPool('192.168.88.0/24', ['192.168.88.2', '192.168.88.50'])).toBe(
      '192.168.88.1,192.168.88.3-192.168.88.49,192.168.88.51-192.168.88.254',
    );
  });

  // Urutan dan duplikat pada `exclude` tidak memengaruhi hasil.
  test('exclude tak terurut dan berduplikat menghasilkan rentang yang sama', () => {
    expect(
      computeIpPool('192.168.88.0/24', [
        '192.168.88.50',
        '192.168.88.2',
        '192.168.88.50',
        '192.168.88.2',
      ]),
    ).toBe('192.168.88.1,192.168.88.3-192.168.88.49,192.168.88.51-192.168.88.254');
  });

  // Prefix /32 = satu alamat saja (network == broadcast == alamat itu sendiri, tanpa rentang host terpisah).
  // Bukan "paritas MIKROTIK ONLY": pool nyata `"MIKROTIK ONLY"` (ranges=192.168.88.1) adalah pool TERKUNCI ke satu
  // alamat ("mengunci Mikrotik ke 192.168.88.1", spek induk §5.6), bukan hasil subnet-dikurangi-alamat seperti ALL;
  // ini murni kasus tepi penguraian CIDR /32 yang KEBETULAN menghasilkan nilai yang sama.
  test('/32 menghasilkan satu alamat tanpa tanda hubung', () => {
    expect(computeIpPool('192.168.88.1/32', [])).toBe('192.168.88.1');
    expect(computeIpPool('192.168.88.1/32', ['192.168.88.99'])).toBe('192.168.88.1');
  });

  test('tanpa pengecualian yang jatuh di subnet -> rentang penuh', () => {
    expect(computeIpPool('192.168.1.0/24', [])).toBe('192.168.1.1-192.168.1.254');
  });

  test('pengecualian di luar subnet diabaikan', () => {
    expect(computeIpPool('192.168.1.0/24', ['10.0.0.5', '192.168.88.2'])).toBe(
      '192.168.1.1-192.168.1.254',
    );
  });

  test('pengecualian di tepi subnet (host pertama/terakhir)', () => {
    expect(computeIpPool('192.168.1.0/24', ['192.168.1.1', '192.168.1.254'])).toBe(
      '192.168.1.2-192.168.1.253',
    );
  });

  test('semua host terkecualikan -> string kosong', () => {
    const all = Array.from({ length: 254 }, (_, i) => `192.168.1.${i + 1}`);
    expect(computeIpPool('192.168.1.0/24', all)).toBe('');
  });

  test('subnet atau alamat exclude tak sah tidak melempar', () => {
    expect(computeIpPool('bukan-subnet', [])).toBe('');
    expect(computeIpPool('192.168.1.0/33', [])).toBe('');
    expect(computeIpPool('192.168.1.0', [])).toBe('');
    expect(computeIpPool('192.168.1.0/24', ['bukan-ip'])).toBe('192.168.1.1-192.168.1.254');
  });

  test('alamat/prefix bukan network address (mis. host/24) tetap dihitung dari subnetnya', () => {
    expect(computeIpPool('192.168.88.2/24', ['192.168.88.2', '192.168.88.50'])).toBe(
      '192.168.88.1,192.168.88.3-192.168.88.49,192.168.88.51-192.168.88.254',
    );
  });

  test('DISCARD_NAMES memuat nama persis dari .rsc yang sudah diputuskan dibuang', () => {
    expect(DISCARD_NAMES).toEqual(['BridgeMikrotik', 'BridgeNet', 'pool1', 'dhcp_pool3']);
  });
});

describe('parseSettingsFile', () => {
  test('menerima contoh sah (skema 2)', () => {
    const result = parseSettingsFile(JSON.stringify(VALID_SETTINGS));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.settings.schema).toBe(3);
      expect(result.settings.router.ip).toBe('192.168.88.1');
      expect(result.settings.network.prefixLength).toBe(24);
      expect(result.settings.profiles).toHaveLength(2);
      expect(result.settings.profiles[0]?.brandId).toBe(MIKROTIK_ID);
      expect(result.settings.profiles[0]?.modes.multi.connectVia).toBe('Server');
      expect(driverOf(result.settings, UBIQUITI_ID)).toBe('ubiquiti');
      expect(driverOf(result.settings, 'tidak-ada')).toBeNull();
    }
  });

  test('daftar profil kosong sah', () => {
    expect(parseSettingsFile(JSON.stringify({ ...VALID_SETTINGS, profiles: [] })).ok).toBe(true);
  });

  test('menolak skema 1 dengan pesan yang menyuruh simpan ulang', () => {
    expect(parseSettingsFile(JSON.stringify(V1_SETTINGS))).toEqual({
      ok: false,
      error: 'Pengaturan masih berskema lama; simpan ulang lewat halaman Pengaturan',
    });
  });

  test('menolak JSON rusak dan schema tak dikenal', () => {
    expect(parseSettingsFile('{bukan json').ok).toBe(false);
    expect(parseSettingsFile('[]').ok).toBe(false);
    expect(parseSettingsFile(JSON.stringify({ ...VALID_SETTINGS, schema: 4 })).ok).toBe(false);
    expect(parseSettingsFile(JSON.stringify({ router: VALID_SETTINGS.router })).ok).toBe(false);
  });

  test('menolak brandId kosong, terlalu panjang, atau kembar, dan driver di luar enum', () => {
    const withProfile = (patch: Record<string, unknown>) => {
      const copy = structuredClone(VALID_SETTINGS);
      Object.assign(copy.profiles[0] as Record<string, unknown>, patch);
      return JSON.stringify(copy);
    };
    expect(parseSettingsFile(withProfile({ brandId: '' })).ok).toBe(false);
    expect(parseSettingsFile(withProfile({ brandId: 'x'.repeat(101) })).ok).toBe(false);
    expect(parseSettingsFile(withProfile({ brandId: 'x'.repeat(100) })).ok).toBe(true);
    const dup = parseSettingsFile(withProfile({ brandId: UBIQUITI_ID }));
    expect(dup.ok).toBe(false);
    if (!dup.ok) expect(dup.error).toContain('brandId');
    const driver = parseSettingsFile(withProfile({ driver: 'x' }));
    expect(driver.ok).toBe(false);
    if (!driver.ok) expect(driver.error).toContain('driver');
  });

  test('menolak mode tanpa ipServer, IP tak sah, connectVia lain, dan prefix di luar rentang', () => {
    const noServer = structuredClone(VALID_SETTINGS);
    const noServerMode = noServer.profiles[0]?.modes.single as { ipServer?: string };
    noServerMode.ipServer = undefined;
    expect(parseSettingsFile(JSON.stringify(noServer)).ok).toBe(false);
    const badIp = { ...VALID_SETTINGS, router: { ...VALID_SETTINGS.router, ip: '300.1.1.1' } };
    expect(parseSettingsFile(JSON.stringify(badIp)).ok).toBe(false);
    const badVia = structuredClone(VALID_SETTINGS);
    (badVia.profiles[0]?.modes.single as { connectVia: string }).connectVia = 'Lain';
    expect(parseSettingsFile(JSON.stringify(badVia)).ok).toBe(false);
    const badPrefix = {
      ...VALID_SETTINGS,
      network: { computerIp: '192.168.88.10', prefixLength: 40 },
    };
    expect(parseSettingsFile(JSON.stringify(badPrefix)).ok).toBe(false);
  });
});

const FULL_ROUTER_DESIRED = {
  bridges: [{ name: 'BridgeAll' }, { name: 'UBNTSingle' }],
  addresses: [
    { address: '192.168.88.2/24', bridge: 'BridgeAll' },
    { address: '192.168.1.1/24', bridge: 'UBNTSingle' },
  ],
  dhcpServers: [{ name: 'dhcp1', bridge: 'BridgeAll', poolLabel: 'all' as const, leaseTime: '1m' }],
  dhcpNetworks: [{ network: '192.168.88.0/24', gateway: '192.168.88.2' }],
};

const FULL_NAT = {
  srcNat: { dstAddress: '192.168.1.20', outInterface: 'UBNTSingle', toAddresses: '192.168.1.1' },
  dstNat: { dstAddress: '192.168.88.50', toAddresses: '192.168.1.20' },
};

const EMPTY_ROUTER_DESIRED = { bridges: [], addresses: [], dhcpServers: [], dhcpNetworks: [] };
const EMPTY_NAT = { srcNat: null, dstNat: null };

describe('skema 3: routerDesired dan nat', () => {
  test('skema 2 lama tanpa routerDesired/nat -> default kosong, hasil schema 3', () => {
    const result = parseSettingsFile(JSON.stringify(VALID_SETTINGS));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.settings.schema).toBe(3);
    expect(result.settings.routerDesired).toEqual(EMPTY_ROUTER_DESIRED);
    for (const profile of result.settings.profiles) {
      expect(profile.nat).toEqual(EMPTY_NAT);
    }
  });

  test('skema 3 lengkap terbaca utuh apa adanya', () => {
    const full = {
      schema: 3,
      router: VALID_SETTINGS.router,
      routerDesired: FULL_ROUTER_DESIRED,
      network: VALID_SETTINGS.network,
      profiles: [
        {
          brandId: MIKROTIK_ID,
          driver: 'mikrotik',
          username: 'admin',
          password: '',
          web: 'http://{ip}/',
          modes: { single: MODE_SINGLE, multi: MODE_MULTI },
          nat: EMPTY_NAT,
        },
        {
          brandId: UBIQUITI_ID,
          driver: 'ubiquiti',
          username: 'ubnt',
          password: 'ubnt',
          web: 'https://{ip}/',
          modes: UBIQUITI_MODES,
          nat: FULL_NAT,
        },
      ],
    };
    const result = parseSettingsFile(JSON.stringify(full));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.settings.schema).toBe(3);
    expect(result.settings.routerDesired).toEqual(FULL_ROUTER_DESIRED);
    expect(result.settings.profiles[0]?.nat).toEqual(EMPTY_NAT);
    expect(result.settings.profiles[1]?.nat).toEqual(FULL_NAT);
  });

  test('nat.srcNat ada tapi field kosong -> galat jelas', () => {
    const copy = structuredClone(VALID_SETTINGS) as Record<string, unknown>;
    copy.schema = 3;
    (copy.profiles as Record<string, unknown>[])[0] = {
      ...(copy.profiles as Record<string, unknown>[])[0],
      nat: {
        srcNat: { dstAddress: '', outInterface: 'UBNTSingle', toAddresses: '192.168.1.1' },
        dstNat: null,
      },
    };
    const result = parseSettingsFile(JSON.stringify(copy));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain('srcNat.dstAddress');
  });

  test('nat.srcNat bukan objek dan bukan null -> galat', () => {
    const copy = structuredClone(VALID_SETTINGS) as Record<string, unknown>;
    copy.schema = 3;
    (copy.profiles as Record<string, unknown>[])[0] = {
      ...(copy.profiles as Record<string, unknown>[])[0],
      nat: { srcNat: 'bukan objek', dstNat: null },
    };
    expect(parseSettingsFile(JSON.stringify(copy)).ok).toBe(false);
  });

  test('poolLabel di luar enum -> galat', () => {
    const bad = {
      ...VALID_SETTINGS,
      schema: 3,
      routerDesired: {
        ...FULL_ROUTER_DESIRED,
        dhcpServers: [{ name: 'dhcp1', bridge: 'BridgeAll', poolLabel: 'lain', leaseTime: '1m' }],
      },
    };
    expect(parseSettingsFile(JSON.stringify(bad)).ok).toBe(false);
  });

  // Ruling 2 (progress.md, Task 1): pool "MIKROTIK ONLY" adalah alamat TUNGGAL terkunci, bukan hasil hitungan ->
  // lockedAddress wajib IPv4 sah bila poolLabel mikrotik-only, dan tidak berlaku untuk poolLabel all.
  test('poolLabel mikrotik-only tanpa lockedAddress -> galat', () => {
    const bad = {
      ...VALID_SETTINGS,
      schema: 3,
      routerDesired: {
        ...FULL_ROUTER_DESIRED,
        dhcpServers: [
          { name: 'dhcp2', bridge: 'BridgeAll', poolLabel: 'mikrotik-only', leaseTime: '5s' },
        ],
      },
    };
    const result = parseSettingsFile(JSON.stringify(bad));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain('lockedAddress');
  });

  test('poolLabel mikrotik-only dengan lockedAddress bukan IPv4 -> galat', () => {
    const bad = {
      ...VALID_SETTINGS,
      schema: 3,
      routerDesired: {
        ...FULL_ROUTER_DESIRED,
        dhcpServers: [
          {
            name: 'dhcp2',
            bridge: 'BridgeAll',
            poolLabel: 'mikrotik-only',
            leaseTime: '5s',
            lockedAddress: 'bukan-ip',
          },
        ],
      },
    };
    expect(parseSettingsFile(JSON.stringify(bad)).ok).toBe(false);
  });

  test('poolLabel mikrotik-only dengan lockedAddress IPv4 sah -> lolos dan terbaca apa adanya', () => {
    const ok = {
      ...VALID_SETTINGS,
      schema: 3,
      routerDesired: {
        ...FULL_ROUTER_DESIRED,
        dhcpServers: [
          {
            name: 'dhcp2',
            bridge: 'BridgeAll',
            poolLabel: 'mikrotik-only',
            leaseTime: '5s',
            lockedAddress: '192.168.88.1',
          },
        ],
      },
    };
    const result = parseSettingsFile(JSON.stringify(ok));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.settings.routerDesired.dhcpServers).toEqual([
      {
        name: 'dhcp2',
        bridge: 'BridgeAll',
        poolLabel: 'mikrotik-only',
        leaseTime: '5s',
        lockedAddress: '192.168.88.1',
      },
    ]);
  });

  test('poolLabel all dengan lockedAddress terisi -> galat (field tak berlaku untuk all)', () => {
    const bad = {
      ...VALID_SETTINGS,
      schema: 3,
      routerDesired: {
        ...FULL_ROUTER_DESIRED,
        dhcpServers: [
          {
            name: 'dhcp1',
            bridge: 'BridgeAll',
            poolLabel: 'all',
            leaseTime: '1m',
            lockedAddress: '192.168.88.1',
          },
        ],
      },
    };
    const result = parseSettingsFile(JSON.stringify(bad));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain('lockedAddress');
  });

  test('routerDesired bukan objek -> galat', () => {
    expect(
      parseSettingsFile(JSON.stringify({ ...VALID_SETTINGS, schema: 3, routerDesired: 'x' })).ok,
    ).toBe(false);
  });

  test('bulat-pulang: hasil parse dapat diurai ulang menjadi identik', () => {
    const first = parseSettingsFile(JSON.stringify(VALID_SETTINGS));
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const second = parseSettingsFile(JSON.stringify(first.settings));
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.settings).toEqual(first.settings);
  });
});

// Keadaan desired yang cocok dengan router nyata di qc-sebelum-uji-20261204.rsc: dua alamat di BridgeAll (.2 dan
// alias NAT .50), satu dhcp-server ALL (dhcp1) dan satu dhcp-server MIKROTIK ONLY (dhcp2, terkunci ke .1, disabled
// di .rsc tapi itu bukan bagian dari keadaan diinginkan yang disimpan di sini).
const REAL_DHCP1 = {
  name: 'dhcp1',
  bridge: 'BridgeAll',
  poolLabel: 'all' as const,
  leaseTime: '1m',
};
const REAL_DHCP2 = {
  name: 'dhcp2',
  bridge: 'BridgeAll',
  poolLabel: 'mikrotik-only' as const,
  leaseTime: '5s',
  lockedAddress: '192.168.88.1',
};
const REAL_ROUTER_DESIRED = {
  bridges: [{ name: 'BridgeAll' }, { name: 'UBNTSingle' }],
  addresses: [
    { address: '192.168.88.2/24', bridge: 'BridgeAll' },
    { address: '192.168.1.1/24', bridge: 'UBNTSingle' },
    { address: '192.168.88.50/24', bridge: 'BridgeAll' },
  ],
  dhcpServers: [REAL_DHCP1, REAL_DHCP2],
  dhcpNetworks: [{ network: '192.168.88.0/24', gateway: '192.168.88.2' }],
};

describe('dhcpServerPoolRanges', () => {
  const dhcp1 = REAL_DHCP1;
  const dhcp2 = REAL_DHCP2;

  // Paritas dengan pool ALL nyata (qc-sebelum-uji-20261204.rsc baris 18-19). computerIp dipilih DI LUAR subnet
  // 192.168.88.0/24 -- bukan nilai nyata dari .rsc (computerIp adalah bagian model kita sendiri, tak ada di dump
  // router), dipilih begitu supaya hasilnya cocok persis dengan `ranges=` literal di .rsc tanpa pengecualian ekstra.
  test('all: paritas dengan pool ALL nyata (computerIp di luar subnet)', () => {
    const settings = {
      routerDesired: REAL_ROUTER_DESIRED,
      network: { computerIp: '10.0.0.5', prefixLength: 24 },
    };
    expect(dhcpServerPoolRanges(settings, dhcp1)).toBe(
      '192.168.88.1,192.168.88.3-192.168.88.49,192.168.88.51-192.168.88.254',
    );
  });

  test('all: computerIp di dalam subnet ikut dikecualikan', () => {
    const settings = {
      routerDesired: REAL_ROUTER_DESIRED,
      network: { computerIp: '192.168.88.10', prefixLength: 24 },
    };
    expect(dhcpServerPoolRanges(settings, dhcp1)).toBe(
      '192.168.88.1,192.168.88.3-192.168.88.9,192.168.88.11-192.168.88.49,192.168.88.51-192.168.88.254',
    );
  });

  // Pool MIKROTIK ONLY (qc-sebelum-uji-20261204.rsc baris 17, ranges=192.168.88.1): terkunci apa adanya, ALAMAT
  // TELANJANG tanpa notasi CIDR (RouterOS ranges= tidak pernah memakai /N, sama seperti pool ALL), TIDAK lewat
  // computeIpPool (ruling 2) -- dibuktikan dengan computerIp/addresses yang tak memengaruhi hasil sama sekali.
  test('mikrotik-only: lockedAddress apa adanya (bare, tanpa /32), tak lewat computeIpPool', () => {
    const settings = {
      routerDesired: REAL_ROUTER_DESIRED,
      network: { computerIp: '192.168.88.1', prefixLength: 24 },
    };
    expect(dhcpServerPoolRanges(settings, dhcp2)).toBe('192.168.88.1');
  });

  test('mikrotik-only tanpa lockedAddress (bentuk tak sah yang lolos tipe) -> null', () => {
    const settings = {
      routerDesired: REAL_ROUTER_DESIRED,
      network: { computerIp: '10.0.0.5', prefixLength: 24 },
    };
    const broken = { ...dhcp2, lockedAddress: undefined };
    expect(dhcpServerPoolRanges(settings, broken)).toBeNull();
  });

  test('all: bridge server tak punya address yang cocok -> null', () => {
    const settings = {
      routerDesired: REAL_ROUTER_DESIRED,
      network: { computerIp: '10.0.0.5', prefixLength: 24 },
    };
    const noMatch = { ...dhcp1, bridge: 'TakAda' };
    expect(dhcpServerPoolRanges(settings, noMatch)).toBeNull();
  });

  // K5 spek keadaan router (2026-12-23): pool dihitung dari alamat bridge saja; DHCP Network yang belum diisi dulu membuat
  // pool kosong, langkah DHCP gagal, dan NAT di belakangnya tak pernah diterapkan.
  test('all: tanpa DHCP Network pool tetap terhitung dari alamat bridge', () => {
    const routerDesired = { ...REAL_ROUTER_DESIRED, dhcpNetworks: [] };
    const settings = { routerDesired, network: { computerIp: '10.0.0.5', prefixLength: 24 } };
    expect(dhcpServerPoolRanges(settings, dhcp1)).toBe(
      '192.168.88.1,192.168.88.3-192.168.88.49,192.168.88.51-192.168.88.254',
    );
  });
});

describe('readRouterNetwork', () => {
  test('membaca skema 1 dan 2', () => {
    const expected = { router: VALID_SETTINGS.router, network: VALID_SETTINGS.network };
    expect(readRouterNetwork(JSON.stringify(VALID_SETTINGS))).toEqual(expected);
    expect(readRouterNetwork(JSON.stringify(V1_SETTINGS))).toEqual(expected);
  });

  test('null untuk sampah atau router/network tak sah', () => {
    expect(readRouterNetwork('{rusak')).toBeNull();
    expect(readRouterNetwork('[]')).toBeNull();
    expect(readRouterNetwork('{}')).toBeNull();
    expect(
      readRouterNetwork(JSON.stringify({ ...VALID_SETTINGS, router: { ip: 'bukan-ip' } })),
    ).toBeNull();
  });
});

describe('upgradeSettingsV1', () => {
  test('dua id Merk -> dua profil bernilai sama persis kecuali label', () => {
    const result = upgradeSettingsV1(JSON.stringify(V1_SETTINGS), {
      mikrotik: MIKROTIK_ID,
      ubiquiti: UBIQUITI_ID,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.settings.schema).toBe(3);
    expect(result.settings.router).toEqual(VALID_SETTINGS.router);
    expect(result.settings.routerDesired).toEqual({
      bridges: [],
      addresses: [],
      dhcpServers: [],
      dhcpNetworks: [],
    });
    expect(result.settings.network).toEqual(VALID_SETTINGS.network);
    expect(result.settings.profiles).toEqual(
      VALID_SETTINGS.profiles.map((profile) => ({
        ...profile,
        nat: { srcNat: null, dstNat: null },
      })) as never,
    );
    for (const profile of result.settings.profiles) {
      expect('label' in profile).toBe(false);
    }
  });

  test('hanya satu id -> satu profil; tanpa id -> profiles kosong', () => {
    const one = upgradeSettingsV1(JSON.stringify(V1_SETTINGS), { ubiquiti: UBIQUITI_ID });
    expect(one.ok && one.settings.profiles.map((p) => p.driver)).toEqual(['ubiquiti']);
    const none = upgradeSettingsV1(JSON.stringify(V1_SETTINGS), {});
    expect(none.ok && none.settings.profiles).toEqual([]);
  });

  test('skema 1 rusak atau bukan skema 1 -> ok:false', () => {
    expect(upgradeSettingsV1('{rusak', { mikrotik: MIKROTIK_ID }).ok).toBe(false);
    expect(upgradeSettingsV1('{"schema":1}', { mikrotik: MIKROTIK_ID }).ok).toBe(false);
    expect(upgradeSettingsV1(JSON.stringify(VALID_SETTINGS), { mikrotik: MIKROTIK_ID }).ok).toBe(
      false,
    );
  });

  test('id Merk yang sama untuk dua driver atau id tak sah -> ok:false', () => {
    expect(
      upgradeSettingsV1(JSON.stringify(V1_SETTINGS), { mikrotik: 'sama', ubiquiti: 'sama' }).ok,
    ).toBe(false);
    expect(upgradeSettingsV1(JSON.stringify(V1_SETTINGS), { mikrotik: '' }).ok).toBe(false);
  });
});

describe('analyzeScript dan scriptIssues', () => {
  test('placeholder dikenal dan tak dikenal', () => {
    const analysis = analyzeScript(':put {ipTarget} {xyz} {ipTarget}');
    expect(analysis.placeholders).toEqual([
      { name: 'ipTarget', known: true },
      { name: 'xyz', known: false },
    ]);
  });

  test('rujukan /temp dari path biasa dan src-path', () => {
    const analysis = analyzeScript('/import file-name=/temp/a.cfg\n/x src-path=/temp/b.npk');
    expect(analysis.tempRefs).toEqual(['a.cfg', 'b.npk']);
  });

  test('ARP flush global vs berfilter alamat', () => {
    expect(analyzeScript('/ip arp remove [find]').arpFlushGlobal).toBe(true);
    expect(analyzeScript('/ip arp remove [find address=1.2.3.4]').arpFlushGlobal).toBe(false);
    expect(analyzeScript('tanpa arp').arpFlushGlobal).toBe(false);
  });

  test.each([
    ['huruf besar', '/IP ARP REMOVE [FIND]', true],
    ['filter huruf besar dengan spasi', '/ip arp remove [find ADDRESS =1]', false],
    ['kata lain berawalan find', '/ip arp remove [findx]', false],
    ['kurung dan kata dipisah baris', '/ip\narp\nremove\n[\nfind\n]', true],
    ['filter di baris lain', '/ip arp remove [ find\n  address=1\n]', false],
    ['address di luar kurung', '/ip arp remove [find] address=1', true],
    ['tanpa penutup', '/ip arp remove [find', false],
    ['berfilter lalu tanpa penutup', '/ip arp remove [find address=1] /ip arp remove [find', false],
    ['berfilter lalu global', '/ip arp remove [find address=1]\n/ip arp remove [find]', true],
    [
      'menempel pada kurung sebelumnya',
      '/ip arp remove [find address=1]/ip arp remove [find]',
      true,
    ],
    // Isi kurung berakhir di `]` pertama; kepala di dalamnya ikut terbaca sebagai isi.
    ['bersarang, filter di dalam', '/ip arp remove [find /ip arp remove [find address=1]', false],
    ['bersarang, filter di luar', '/ip arp remove [find address=1 /ip arp remove [find]', false],
    ['bersarang tanpa filter', '/ip arp remove [find /ip arp remove [find]', true],
  ])('ARP flush: %s', (_name, script, global) => {
    expect(analyzeScript(script).arpFlushGlobal).toBe(global);
  });

  test('scriptIssues menghasilkan tiga kode dengan pesan yang sama seperti validateDraft', () => {
    const text =
      ':put {nope} {ipTarget}\n/import file-name=/temp/hilang.npk\n/ip arp remove [find]';
    const path = 'mikrotik/AC.rsc';
    const direct = scriptIssues(path, analyzeScript(text), new Set(['mikrotik/AC.cfg']));
    expect(direct.map((i) => i.code).sort()).toEqual([
      'ARP_FLUSH_GLOBAL',
      'PLACEHOLDER_UNKNOWN',
      'TEMP_REF_MISSING',
    ]);
    const files = [settingsFile(), scriptFile(path, text), routerFile('mikrotik/AC.cfg')];
    const viaDraft = validateDraft(files, [FIRMWARE]).filter((i) => i.path === path);
    const signature = (list: { code: string; path?: string; message: string }[]) =>
      list.map((i) => `${i.code}|${i.path}|${i.message}`).sort();
    expect(signature(viaDraft)).toEqual(signature(direct));
    expect(direct.find((i) => i.code === 'ARP_FLUSH_GLOBAL')?.severity).toBe('warning');
    expect(direct.find((i) => i.code === 'PLACEHOLDER_UNKNOWN')?.severity).toBe('error');
  });
});

describe('validateDraft', () => {
  const healthy = (): ClDraftFile[] => [
    settingsFile(),
    scriptFile(
      'mikrotik/AC.rsc',
      '/file print\n:put {ipTarget}\n/import file-name=/temp/mikrotik/AC.cfg',
    ),
    routerFile('mikrotik/AC.cfg'),
  ];

  test('draf sehat tidak punya temuan', () => {
    expect(validateDraft(healthy(), [FIRMWARE])).toEqual([]);
  });

  const UBIQUITI_FIRMWARE: ClFirmwareRef = {
    brandId: UBIQUITI_ID,
    code: 'XW',
    scriptPath: 'ubiquiti/XW.txt',
  };
  const notSendable = (files: ClDraftFile[], firmwares: ClFirmwareRef[]) =>
    validateDraft(files, firmwares).filter((i) => i.code === 'SCRIPT_NOT_SENDABLE');

  test('skrip firmware Ubiquiti dengan cd berdiri sendiri = SCRIPT_NOT_SENDABLE berbaris', () => {
    const files = [settingsFile(), scriptFile('ubiquiti/XW.txt', 'echo 1\ncd /tmp')];
    const found = notSendable(files, [UBIQUITI_FIRMWARE]);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ severity: 'error', path: 'ubiquiti/XW.txt' });
    expect(found[0]?.message).toMatch(
      /^Baris 2: Hanya mengubah keadaan.*\(cara inject Ubiquiti\)$/,
    );
  });

  test('skrip firmware tanpa perintah ditolak tanpa nomor baris', () => {
    const files = [settingsFile(), scriptFile('ubiquiti/XW.txt', '# belum ditulis\n')];
    expect(notSendable(files, [UBIQUITI_FIRMWARE]).map((i) => i.message)).toEqual([
      `${INJECT_LINE_MESSAGES.SCRIPT_EMPTY} (cara inject Ubiquiti)`,
    ]);
  });

  test('skrip tanpa firmware tidak diperiksa cara inject', () => {
    const files = [...healthy(), scriptFile('ubiquiti/lepas.txt', 'cd /tmp')];
    expect(notSendable(files, [FIRMWARE])).toEqual([]);
  });

  test('skrip firmware dicocokkan tanpa beda huruf besar/kecil', () => {
    const files = [settingsFile(), scriptFile('Ubiquiti/xw.txt', 'cd /tmp')];
    expect(notSendable(files, [UBIQUITI_FIRMWARE]).map((i) => i.path)).toEqual(['Ubiquiti/xw.txt']);
  });

  test('satu skrip dipakai dua driver diperiksa per driver', () => {
    const files = [settingsFile(), scriptFile('mikrotik/AC.rsc', 'cd /tmp')];
    const shared = { ...UBIQUITI_FIRMWARE, scriptPath: FIRMWARE.scriptPath };
    const messages = notSendable(files, [shared, FIRMWARE]).map((i) => i.message);
    expect(messages).toHaveLength(2);
    expect(messages[0]).toMatch(/^Baris 1: Perintah harus diawali.*\(cara inject Mikrotik\)$/);
    expect(messages[1]).toMatch(/^Baris 1: Hanya mengubah keadaan.*\(cara inject Ubiquiti\)$/);
  });

  test('temuan cara inject berdampingan dengan karakter tersembunyi', () => {
    const files = [settingsFile(), scriptFile('ubiquiti/XW.txt', 'echo \u202E\ncd /tmp')];
    expect(
      codes(validateDraft(files, [UBIQUITI_FIRMWARE])).filter((code) => code.startsWith('SCRIPT_')),
    ).toEqual(['SCRIPT_HIDDEN_CHAR', 'SCRIPT_NOT_SENDABLE']);
  });

  test('tanpa settings.json -> SETTINGS_MISSING', () => {
    const issues = validateDraft(healthy().slice(1), [FIRMWARE]);
    expect(codes(issues)).toContain('SETTINGS_MISSING');
    expect(issues.find((i) => i.code === 'SETTINGS_MISSING')?.severity).toBe('error');
  });

  test('settings.json tak terurai -> SETTINGS_INVALID', () => {
    const files = healthy();
    files[0] = settingsFile('{rusak');
    expect(codes(validateDraft(files, [FIRMWARE]))).toContain('SETTINGS_INVALID');
  });

  test('firmware tanpa skrip atau menunjuk skrip yang tak ada -> SCRIPT_MISSING', () => {
    const hilang = validateDraft(healthy(), [{ ...FIRMWARE, scriptPath: 'mikrotik/NONE.rsc' }]);
    expect(codes(hilang)).toContain('SCRIPT_MISSING');
    const kosong = validateDraft(healthy(), [{ ...FIRMWARE, scriptPath: null }]);
    expect(codes(kosong)).toContain('SCRIPT_MISSING');
  });

  test('placeholder tak dikenal -> PLACEHOLDER_UNKNOWN', () => {
    const files = healthy();
    files[1] = scriptFile(
      'mikrotik/AC.rsc',
      ':put {nope} {ipTarget}\n/import file-name=/temp/mikrotik/AC.cfg',
    );
    const issues = validateDraft(files, [FIRMWARE]);
    const found = issues.filter((i) => i.code === 'PLACEHOLDER_UNKNOWN');
    expect(found).toHaveLength(1);
    expect(found[0]?.path).toBe('mikrotik/AC.rsc');
    expect(found[0]?.message).toContain('nope');
  });

  test('rujukan /temp yang tak ada -> TEMP_REF_MISSING', () => {
    const files = healthy();
    files[1] = scriptFile('mikrotik/AC.rsc', '/import file-name=/temp/x.npk');
    const issues = validateDraft(files, [FIRMWARE]);
    expect(codes(issues)).toContain('TEMP_REF_MISSING');
    expect(issues.find((i) => i.code === 'TEMP_REF_MISSING')?.message).toContain('x.npk');
    // Rujukan mentahnya ikut dibawa, agar web tak membaca kalimat pesan.
    expect(issues.find((i) => i.code === 'TEMP_REF_MISSING')?.ref).toBe('x.npk');
  });

  test('dua jalur beda huruf besar/kecil -> DUPLICATE_PATH_CASE', () => {
    const files = [...healthy(), routerFile('Mikrotik/ac.cfg')];
    expect(codes(validateDraft(files, [FIRMWARE]))).toContain('DUPLICATE_PATH_CASE');
  });

  test('berkas router tak dirujuk -> hanya peringatan NOT_IN_BUNDLE beserta alasannya', () => {
    const issues = validateDraft([...healthy(), routerFile('mikrotik/yatim.npk')], [FIRMWARE]);
    expect(issues).toEqual([
      {
        severity: 'warning',
        code: NOT_IN_BUNDLE_CODE,
        path: 'mikrotik/yatim.npk',
        message: 'Tidak ikut bundel: tidak dirujuk skrip atau berkas router yang ikut bundel',
      },
    ]);
  });

  test('catatan berkas router melewati setengah kapasitas router -> ROUTER_FILES_TOO_MANY', () => {
    const paths = (count: number) =>
      Array.from({ length: count }, (_, i) => `${'x'.repeat(100)}/${i}.bin`);
    const files = (count: number) =>
      paths(count).map((path) => ({ path, role: 'router' as const }));
    expect(routerRecordProblem(files(150))).toBeNull();
    expect(routerRecordProblem(files(200))).toContain('200 berkas');
    // Skrip tidak ikut dicatat di router.
    expect(routerRecordProblem(paths(200).map((path) => ({ path, role: 'script' })))).toBeNull();

    const refs = paths(200)
      .map((path) => `/tool fetch src-path=/temp/${path}`)
      .join('\n');
    const draft = healthy();
    draft[1] = scriptFile(draft[1]?.path ?? '', refs);
    draft.push(...paths(200).map(routerFile));
    const found = validateDraft(draft, [FIRMWARE]).find((i) => i.code === 'ROUTER_FILES_TOO_MANY');
    expect(found?.severity).toBe('error');
  });

  test('ARP flush global -> peringatan; dengan filter address tidak', () => {
    const global = healthy();
    global[1] = scriptFile(
      'mikrotik/AC.rsc',
      '/ip arp remove [find]\n/import file-name=/temp/mikrotik/AC.cfg',
    );
    const warned = validateDraft(global, [FIRMWARE]);
    expect(warned.find((i) => i.code === 'ARP_FLUSH_GLOBAL')?.severity).toBe('warning');

    const scoped = healthy();
    scoped[1] = scriptFile(
      'mikrotik/AC.rsc',
      '/ip arp remove [find address={ipTarget}]\n/import file-name=/temp/mikrotik/AC.cfg',
    );
    expect(codes(validateDraft(scoped, [FIRMWARE]))).not.toContain('ARP_FLUSH_GLOBAL');
  });

  test('tanpa bundel sebelumnya tidak ada ADDRESS_CHANGED', () => {
    expect(codes(validateDraft(healthy(), [FIRMWARE]))).not.toContain('ADDRESS_CHANGED');
    expect(codes(validateDraft(healthy(), [FIRMWARE], undefined))).not.toContain('ADDRESS_CHANGED');
  });

  test('alamat router, IP komputer, atau nama bridge beda dari bundel sebelumnya -> peringatan ADDRESS_CHANGED (bukan error)', () => {
    const previous = readRouterNetwork(JSON.stringify(VALID_SETTINGS));
    if (previous === null) throw new Error('fixture');
    expect(codes(validateDraft(healthy(), [FIRMWARE], previous))).toEqual([]);

    const changed = {
      ...DRAFT_SETTINGS,
      router: { ...DRAFT_SETTINGS.router, ip: '10.9.9.1', interfaceBridge: 'bridge2' },
      network: { ...DRAFT_SETTINGS.network, computerIp: '10.9.9.10' },
      // routerDesired consistennya sendiri (bridge2 berisi .1), supaya satu-satunya temuan yang muncul tetap
      // ADDRESS_CHANGED (peringatan), bukan ROUTER_IP_NOT_IN_ADDRESSES/ROUTER_DESIRED_BRIDGE_UNKNOWN (error).
      routerDesired: {
        bridges: [{ name: 'bridge2' }],
        addresses: [{ address: '10.9.9.1/24', bridge: 'bridge2' }],
        dhcpServers: [],
        dhcpNetworks: [],
      },
    };
    const files = healthy();
    files[0] = settingsFile(JSON.stringify(changed));
    const issues = validateDraft(files, [FIRMWARE], previous);
    const address = issues.filter((issue) => issue.code === 'ADDRESS_CHANGED');
    expect(address).toHaveLength(3);
    expect(address.every((issue) => issue.severity === 'warning')).toBe(true);
    expect(address.every((issue) => issue.path === SETTINGS_PATH)).toBe(true);
    expect(address.map((issue) => issue.message).join(' ')).toContain('192.168.88.1');
    expect(address.map((issue) => issue.message).join(' ')).toContain('10.9.9.1');
    expect(issues.some((issue) => issue.severity === 'error')).toBe(false);
  });

  test('dua berkas router bernama sama di folder berbeda sah', () => {
    const files = [...healthy(), routerFile('lain/AC.cfg')];
    expect(validateDraft(files, [FIRMWARE]).some((i) => i.severity === 'error')).toBe(false);
    expect(codes(validateDraft(files, [FIRMWARE]))).not.toContain('DUPLICATE_ROUTER_NAME');
  });

  test('rujukan nama pendek ke berkas di dalam folder = TEMP_REF_MISSING; jalur lengkap sah', () => {
    const files = healthy();
    files[1] = scriptFile('mikrotik/AC.rsc', '/import file-name=/temp/AC.cfg');
    const issue = validateDraft(files, [FIRMWARE]).find((i) => i.code === 'TEMP_REF_MISSING');
    expect(issue?.severity).toBe('error');
    expect(issue?.message).toContain('/temp/AC.cfg');
    files[1] = scriptFile('mikrotik/AC.rsc', '/import file-name=/temp/mikrotik/AC.cfg');
    expect(codes(validateDraft(files, [FIRMWARE]))).not.toContain('TEMP_REF_MISSING');
  });

  test('berkas router di akar tetap sah dirujuk /temp/<nama>', () => {
    const files = [
      settingsFile(),
      scriptFile('mikrotik/AC.rsc', '/import file-name=/temp/AC.cfg'),
      routerFile('AC.cfg'),
    ];
    expect(validateDraft(files, [FIRMWARE])).toEqual([]);
  });

  test('rujukan peka huruf besar/kecil', () => {
    const files = healthy();
    files[1] = scriptFile('mikrotik/AC.rsc', '/import file-name=/temp/Mikrotik/AC.cfg');
    expect(codes(validateDraft(files, [FIRMWARE]))).toContain('TEMP_REF_MISSING');
  });

  test('berkas lama bernama berbahaya di Windows -> INVALID_PATH (error) saat diterbitkan', () => {
    const files = [...healthy(), routerFile('os/CON.cfg')];
    files[1] = scriptFile('mikrotik/AC.rsc', '/temp/mikrotik/AC.cfg /temp/os/CON.cfg');
    const issue = validateDraft(files, [FIRMWARE]).find((i) => i.code === 'INVALID_PATH');
    expect(issue?.severity).toBe('error');
    expect(issue?.path).toBe('os/CON.cfg');
    expect(validateDraft(healthy(), [FIRMWARE]).some((i) => i.code === 'INVALID_PATH')).toBe(false);
  });

  test('nama lama yang melanggar = INVALID_PATH dengan saran Ganti nama', () => {
    const files = [...healthy(), routerFile('os/a b.cfg'), routerFile('hotspot/logo.png')];
    const found = validateDraft(files, [FIRMWARE]).filter((i) => i.code === 'INVALID_PATH');
    // Nama yang jenisnya kini ditolak tetapi karakternya sah tidak menghalangi Terbitkan (spek 2026-12-04 §7.8).
    // Nama berspasi tak dapat dirujuk `/temp/`, jadi berkasnya tak ikut bundel dan hanya diperingatkan.
    expect(found).toEqual([
      {
        severity: 'warning',
        code: 'INVALID_PATH',
        path: 'os/a b.cfg',
        message: `Nama berkas "os/a b.cfg" tidak sah: ${CL_NAME_MESSAGE}. Gunakan aksi Ganti nama.`,
      },
    ]);
  });

  test('satu jalur adalah awalan folder dari jalur lain -> FILE_FOLDER_CLASH (error), tak peka huruf', () => {
    const used = healthy();
    used[1] = scriptFile('mikrotik/AC.rsc', '/temp/mikrotik/AC.cfg /temp/A /temp/a/b.txt');
    const clash = validateDraft([...used, routerFile('A'), routerFile('a/b.txt')], [FIRMWARE]);
    const found = clash.filter((i) => i.code === 'FILE_FOLDER_CLASH');
    expect(found).toHaveLength(1);
    expect(found[0]?.severity).toBe('error');
    expect(found[0]?.path).toBe('A');

    const deep = validateDraft([...healthy(), routerFile('x/y'), routerFile('X/y/z')], [FIRMWARE]);
    expect(deep.filter((i) => i.code === 'FILE_FOLDER_CLASH')).toHaveLength(1);

    const fine = validateDraft([...healthy(), routerFile('x/y'), routerFile('x/yy')], [FIRMWARE]);
    expect(codes(fine)).not.toContain('FILE_FOLDER_CLASH');
  });

  test('firmware tanpa profil -> FIRMWARE_PROFILE_MISSING; nama Merk dari peta bila ada', () => {
    const firmware = { ...FIRMWARE, brandId: 'brand-lain' };
    const plain = validateDraft(healthy(), [firmware]).find(
      (i) => i.code === 'FIRMWARE_PROFILE_MISSING',
    );
    expect(plain?.severity).toBe('error');
    expect(plain?.message).toContain('brand-lain');
    const named = validateDraft(
      healthy(),
      [firmware],
      undefined,
      new Map([['brand-lain', 'Lainnya']]),
    ).find((i) => i.code === 'FIRMWARE_PROFILE_MISSING');
    expect(named?.message).toContain('Lainnya');
    expect(named?.message).not.toContain('brand-lain');
  });

  test('PROFILE_BRAND_UNKNOWN hanya bila peta Merk diberikan', () => {
    expect(codes(validateDraft(healthy(), [FIRMWARE]))).not.toContain('PROFILE_BRAND_UNKNOWN');
    const brands = new Map([[MIKROTIK_ID, 'Mikrotik']]);
    const issues = validateDraft(healthy(), [FIRMWARE], undefined, brands);
    const unknown = issues.filter((i) => i.code === 'PROFILE_BRAND_UNKNOWN');
    expect(unknown).toHaveLength(1);
    expect(unknown[0]?.severity).toBe('error');
    expect(unknown[0]?.message).toContain(UBIQUITI_ID);
  });

  test('profil kembar -> PROFILE_DUPLICATE (error)', () => {
    const copy = structuredClone(VALID_SETTINGS);
    (copy.profiles[1] as { brandId: string }).brandId = MIKROTIK_ID;
    const files = healthy();
    files[0] = settingsFile(JSON.stringify(copy));
    const issues = validateDraft(files, [FIRMWARE]);
    expect(issues.find((i) => i.code === 'PROFILE_DUPLICATE')?.severity).toBe('error');
    expect(codes(issues)).not.toContain('SETTINGS_INVALID');
  });

  test('settings.json berskema 1 -> SETTINGS_INVALID dengan pesan parser', () => {
    const files = healthy();
    files[0] = settingsFile(JSON.stringify(V1_SETTINGS));
    const issue = validateDraft(files, [FIRMWARE]).find((i) => i.code === 'SETTINGS_INVALID');
    expect(issue?.message).toBe(
      'Pengaturan masih berskema lama; simpan ulang lewat halaman Pengaturan',
    );
  });

  // Langkah 1, Task 2: cek silang routerDesired (nama dibuang, cek silang alamat router, relasi bridge, NAT ganda).
  test('routerDesired.bridges memuat nama yang sudah dibuang -> ROUTER_DESIRED_DISCARDED_NAME', () => {
    const settings = {
      ...DRAFT_SETTINGS,
      routerDesired: {
        ...DRAFT_ROUTER_DESIRED,
        bridges: [...DRAFT_ROUTER_DESIRED.bridges, { name: 'BridgeMikrotik' }],
      },
    };
    const files = healthy();
    files[0] = settingsFile(JSON.stringify(settings));
    const found = validateDraft(files, [FIRMWARE]).filter(
      (i) => i.code === 'ROUTER_DESIRED_DISCARDED_NAME',
    );
    expect(found).toHaveLength(1);
    expect(found.every((i) => i.severity === 'error')).toBe(true);
    expect(found.every((i) => i.path === SETTINGS_PATH)).toBe(true);
    const messages = found.map((i) => i.message).join(' ');
    expect(messages).toContain('BridgeMikrotik');
    expect(messages).toContain('sudah diputuskan dibuang');
  });

  // DHCP Server TIDAK pernah dicek ke DISCARD_NAMES: spek induk §5.6 tidak membuang DHCP Server apa pun, jadi nama
  // DHCP Server yang (kebetulan) sama dengan nama pool/bridge yang dibuang tetap boleh dipakai.
  test('routerDesired.dhcpServers bernama sama dengan pool yang dibuang -> TIDAK ditolak', () => {
    const settings = {
      ...DRAFT_SETTINGS,
      routerDesired: {
        ...DRAFT_ROUTER_DESIRED,
        dhcpServers: [{ name: 'pool1', bridge: 'bridge1', poolLabel: 'all', leaseTime: '1m' }],
      },
    };
    const files = healthy();
    files[0] = settingsFile(JSON.stringify(settings));
    const found = validateDraft(files, [FIRMWARE]).filter(
      (i) => i.code === 'ROUTER_DESIRED_DISCARDED_NAME',
    );
    expect(found).toHaveLength(0);
  });

  test('router.ip tidak ada di routerDesired.addresses -> ROUTER_IP_NOT_IN_ADDRESSES', () => {
    // Kasus paling sering: addresses masih kosong (draf baru naik dari skema 2, belum diisi).
    const files = healthy();
    files[0] = settingsFile(JSON.stringify(VALID_SETTINGS));
    const emptyAddresses = validateDraft(files, [FIRMWARE]).filter(
      (i) => i.code === 'ROUTER_IP_NOT_IN_ADDRESSES',
    );
    expect(emptyAddresses).toHaveLength(1);
    expect(emptyAddresses[0]?.severity).toBe('error');
    expect(emptyAddresses[0]?.path).toBe(SETTINGS_PATH);

    // addresses terisi tapi tak satu pun cocok dengan router.ip.
    const mismatched = {
      ...DRAFT_SETTINGS,
      routerDesired: {
        ...DRAFT_ROUTER_DESIRED,
        addresses: [{ address: '10.0.0.9/24', bridge: 'bridge1' }],
      },
    };
    files[0] = settingsFile(JSON.stringify(mismatched));
    expect(
      codes(validateDraft(files, [FIRMWARE])).filter((c) => c === 'ROUTER_IP_NOT_IN_ADDRESSES'),
    ).toHaveLength(1);

    // Cocok (tanpa prefix) -> tanpa temuan.
    const matched = {
      ...DRAFT_SETTINGS,
      router: { ...DRAFT_SETTINGS.router, ip: '192.168.88.2' },
      routerDesired: {
        ...DRAFT_ROUTER_DESIRED,
        addresses: [{ address: '192.168.88.2/24', bridge: 'bridge1' }],
      },
    };
    files[0] = settingsFile(JSON.stringify(matched));
    expect(codes(validateDraft(files, [FIRMWARE]))).not.toContain('ROUTER_IP_NOT_IN_ADDRESSES');
  });

  test('dua profil berbagi dstAddress NAT -> NAT_DST_ADDRESS_DUPLICATE pada profil kedua', () => {
    const settings = structuredClone(DRAFT_SETTINGS) as Record<string, unknown>;
    const profiles = settings.profiles as Record<string, unknown>[];
    profiles[0] = {
      ...profiles[0],
      nat: { srcNat: null, dstNat: { dstAddress: '192.168.88.50', toAddresses: '10.0.0.5' } },
    };
    profiles[1] = {
      ...profiles[1],
      nat: { srcNat: null, dstNat: { dstAddress: '192.168.88.50', toAddresses: '10.0.0.6' } },
    };
    const files = healthy();
    files[0] = settingsFile(JSON.stringify(settings));
    const found = validateDraft(files, [FIRMWARE]).filter(
      (i) => i.code === 'NAT_DST_ADDRESS_DUPLICATE',
    );
    expect(found).toHaveLength(1);
    expect(found[0]?.severity).toBe('error');
    expect(found[0]?.path).toBe(SETTINGS_PATH);
    expect(found[0]?.message).toContain('192.168.88.50');
    expect(found[0]?.message).toContain(UBIQUITI_ID);
  });

  test('srcNat.dstAddress dan dstNat.dstAddress sama pada profil yang SAMA tidak dianggap duplikat', () => {
    const settings = structuredClone(DRAFT_SETTINGS) as Record<string, unknown>;
    const profiles = settings.profiles as Record<string, unknown>[];
    profiles[0] = {
      ...profiles[0],
      nat: {
        srcNat: { dstAddress: '192.168.88.50', outInterface: 'bridge1', toAddresses: '10.0.0.5' },
        dstNat: { dstAddress: '192.168.88.50', toAddresses: '10.0.0.5' },
      },
    };
    const files = healthy();
    files[0] = settingsFile(JSON.stringify(settings));
    expect(codes(validateDraft(files, [FIRMWARE]))).not.toContain('NAT_DST_ADDRESS_DUPLICATE');
  });

  test('addresses[].bridge atau dhcpServers[].bridge merujuk bridge yang tak ada -> ROUTER_DESIRED_BRIDGE_UNKNOWN', () => {
    const settings = {
      ...DRAFT_SETTINGS,
      router: { ...DRAFT_SETTINGS.router, ip: '192.168.88.1' },
      routerDesired: {
        bridges: [{ name: 'BridgeAll' }],
        addresses: [{ address: '192.168.88.1/24', bridge: 'BridgeTypo' }],
        dhcpServers: [{ name: 'dhcp1', bridge: 'BridgeLain', poolLabel: 'all', leaseTime: '1m' }],
        dhcpNetworks: [],
      },
    };
    const files = healthy();
    files[0] = settingsFile(JSON.stringify(settings));
    const found = validateDraft(files, [FIRMWARE]).filter(
      (i) => i.code === 'ROUTER_DESIRED_BRIDGE_UNKNOWN',
    );
    expect(found).toHaveLength(2);
    expect(found.every((i) => i.severity === 'error')).toBe(true);
    expect(found.every((i) => i.path === SETTINGS_PATH)).toBe(true);
    const messages = found.map((i) => i.message).join(' ');
    expect(messages).toContain('BridgeTypo');
    expect(messages).toContain('BridgeLain');
  });

  describe('DHCP Server tanpa pool atau DHCP Network', () => {
    const issuesOf = (address: string, dhcpNetworks: { network: string; gateway: string }[]) => {
      const files = healthy();
      files[0] = settingsFile(
        JSON.stringify({
          ...DRAFT_SETTINGS,
          router: { ...DRAFT_SETTINGS.router, ip: '192.168.88.1' },
          routerDesired: {
            bridges: [{ name: 'BridgeAll' }],
            addresses: [{ address, bridge: 'BridgeAll' }],
            dhcpServers: [{ name: 'All', bridge: 'BridgeAll', poolLabel: 'all', leaseTime: '1m' }],
            dhcpNetworks,
          },
        }),
      );
      return validateDraft(files, [FIRMWARE]).filter((i) => i.code.startsWith('DHCP_'));
    };

    test('alamat bridge tanpa prefix: pool tak terhitung = error', () => {
      const found = issuesOf('192.168.88.1', []);
      expect(found.map((i) => [i.code, i.severity])).toEqual([['DHCP_POOL_EMPTY', 'error']]);
      expect(found[0]?.message).toContain('All');
      expect(found[0]?.message).toContain('prefix');
    });

    test('subnet tanpa alamat tersisa: pesannya menyebut subnet terlalu kecil', () => {
      const found = issuesOf('192.168.88.1/32', []);
      expect(found.map((i) => i.code)).toEqual(['DHCP_POOL_EMPTY']);
      expect(found[0]?.message).toContain('terlalu kecil');
    });

    test('subnet belum punya DHCP Network = peringatan; lengkap = tanpa temuan', () => {
      expect(issuesOf('192.168.88.1/24', []).map((i) => [i.code, i.severity])).toEqual([
        ['DHCP_NETWORK_MISSING', 'warning'],
      ]);
      // Subnet ditulis sebagai alamat host tetap dianggap subnet yang sama.
      expect(
        issuesOf('192.168.88.1/24', [{ network: '192.168.88.77/24', gateway: '192.168.88.1' }]),
      ).toEqual([]);
    });
  });
});

describe('aturan nama baru', () => {
  test('tanda kutip ganda sudah ditolak aturan lama (tidak sah di Windows)', () => {
    expect(validateNewClPath('a"b.rsc')).toBe(validateClPath('a"b.rsc'));
    expect(validateNewClPath('a"b.rsc')).not.toBeNull();
  });

  test.each(['a b.rsc', "a'b", 'a(1).npk', 'a;b', 'a,b', 'é.rsc', 'dir x/a.rsc', '$a'])(
    'validateNewClPath menolak %s',
    (path) => {
      expect(validateNewClPath(path)).toBe(CL_NAME_MESSAGE);
    },
  );

  test('aturan lama tetap berlaku dan pembaca manifest tidak diperketat', () => {
    expect(validateNewClPath('MIKROTIK/customblock-ac_v2.npk')).toBeNull();
    expect(validateNewClPath(SETTINGS_PATH)).toBeNull();
    expect(validateNewClPath('CON.txt')).toBe(validateClPath('CON.txt'));
    expect(validateNewClPath('a//b')).toBe(validateClPath('a//b'));
    expect(validateClPath('a b.rsc')).toBeNull();
  });

  test('sanitizeClPath: tiap karakter terlarang menjadi tanda hubung, garis miring tetap', () => {
    expect(sanitizeClPath('dir x/a (1).rsc')).toBe('dir-x/a--1-.rsc');
    expect(sanitizeClPath(`a${String.fromCodePoint(0x1f600)}b`)).toBe('a-b');
    expect(sanitizeClPath('MIKROTIK/x.npk')).toBe('MIKROTIK/x.npk');
  });
});

describe('canonicalHashInput', () => {
  const entries = [
    { path: 'b/two.rsc', sha256: HASH_B },
    { path: 'A/one.rsc', sha256: HASH_A },
  ];

  test('sama untuk urutan masukan berbeda', () => {
    expect(canonicalHashInput(entries)).toBe(canonicalHashInput([...entries].reverse()));
  });

  test('berbeda bila satu sha256 atau extra berbeda', () => {
    const base = canonicalHashInput(entries);
    const changed = [
      { path: 'b/two.rsc', sha256: HASH_B },
      { path: 'A/one.rsc', sha256: 'c'.repeat(64) },
    ];
    expect(canonicalHashInput(changed)).not.toBe(base);
    expect(canonicalHashInput(entries, 'x')).not.toBe(base);
  });

  test('bentuk baris path NUL sha256 LF, extra di akhir', () => {
    expect(canonicalHashInput([{ path: 'a', sha256: HASH_A }], 'EXTRA')).toBe(
      `a\u0000${HASH_A}\nEXTRA`,
    );
  });
});

describe('routerUsedBy', () => {
  test('berkas router -> kode firmware yang skripnya merujuk /temp/<jalur>', () => {
    const files = [
      scriptFile('mikrotik/AC.rsc', '/import file-name=/temp/mikrotik/AC.cfg'),
      scriptFile(
        'mikrotik/AD.rsc',
        '/import file-name=/temp/mikrotik/AC.cfg; /import file-name=/temp/lain.npk',
      ),
      scriptFile('mikrotik/bebas.rsc', '/import file-name=/temp/mikrotik/AC.cfg'),
      routerFile('mikrotik/AC.cfg'),
      routerFile('mikrotik/yatim.npk'),
    ];
    const used = routerUsedBy(files, [
      FIRMWARE,
      { brandId: MIKROTIK_ID, code: 'AD', scriptPath: 'MIKROTIK/ad.rsc' },
      { brandId: UBIQUITI_ID, code: 'XM', scriptPath: null },
    ]);
    expect(used.get('mikrotik/AC.cfg')).toEqual(['AC', 'AD']);
    expect(used.get('mikrotik/yatim.npk')).toEqual([]);
    expect(used.has('mikrotik/AC.rsc')).toBe(false);
  });

  test('dengan nama Merk: entri `<Merk> / <kode>`, kode sama di dua Merk tidak ambigu', () => {
    const files = [
      scriptFile('a.rsc', '/import file-name=/temp/fw/os.npk'),
      scriptFile('b.rsc', '/import file-name=/temp/fw/os.npk'),
      routerFile('fw/os.npk'),
    ];
    const names = new Map([[MIKROTIK_ID, 'Mikrotik']]);
    const used = routerUsedBy(
      files,
      [
        { brandId: MIKROTIK_ID, code: 'AC', scriptPath: 'a.rsc' },
        { brandId: UBIQUITI_ID, code: 'AC', scriptPath: 'b.rsc' },
      ],
      names,
    );
    expect(used.get('fw/os.npk')).toEqual([`${UBIQUITI_ID} / AC`, 'Mikrotik / AC'].sort());
  });
});

describe('rujukan /temp memakai jalur lengkap', () => {
  test('routerUsedBy dan NOT_IN_BUNDLE memakai jalur lengkap', () => {
    const files = [
      settingsFile(),
      scriptFile('mikrotik/AC.rsc', '/import file-name=/temp/fw/os.npk'),
      routerFile('fw/os.npk'),
      routerFile('os.npk'),
    ];
    const used = routerUsedBy(files, [FIRMWARE]);
    expect(used.get('fw/os.npk')).toEqual(['AC']);
    expect(used.get('os.npk')).toEqual([]);
    const outside = validateDraft(files, [FIRMWARE]).filter((i) => i.code === NOT_IN_BUNDLE_CODE);
    expect(outside.map((i) => i.path)).toEqual(['os.npk']);
  });
});

describe('cara inject skrip', () => {
  const XW: ClFirmwareRef = { brandId: UBIQUITI_ID, code: 'XW', scriptPath: 'Mikrotik/ac.rsc' };
  const files = [settingsFile(), scriptFile('mikrotik/AC.rsc', '/ip a')];

  test('scriptDriversOf: kunci pathKey, driver unik berurutan tetap', () => {
    expect(scriptDriversOf(files, [FIRMWARE])).toEqual({
      [pathKey('mikrotik/AC.rsc')]: ['mikrotik'],
    });
    expect(scriptDriversOf(files, [XW, FIRMWARE, { ...FIRMWARE, code: 'AX' }])).toEqual({
      'mikrotik/ac.rsc': ['mikrotik', 'ubiquiti'],
    });
  });

  test('scriptDriversOf melewati firmware tanpa skrip atau profil, dan pengaturan tak terbaca', () => {
    expect(
      scriptDriversOf(files, [
        { ...FIRMWARE, scriptPath: null },
        { ...FIRMWARE, brandId: 'brand-lain' },
      ]),
    ).toEqual({});
    expect(scriptDriversOf(files.slice(1), [FIRMWARE])).toEqual({});
    expect(scriptDriversOf([settingsFile('{'), ...files.slice(1)], [FIRMWARE])).toEqual({});
  });

  test('driversOfScript: jalur yang tak terdaftar kosong, juga yang bernama seperti properti objek', () => {
    const drivers = scriptDriversOf(files, [FIRMWARE]);
    expect(driversOfScript(drivers, 'MIKROTIK/AC.rsc')).toEqual(['mikrotik']);
    expect(driversOfScript(drivers, 'constructor')).toEqual([]);
    expect(driversOfScript(undefined, 'mikrotik/AC.rsc')).toEqual([]);
  });

  test('sendableIssues: satu temuan per baris per driver, tanpa isi baris', () => {
    expect(sendableIssues('a.txt', 'echo 1', ['ubiquiti'])).toEqual([]);
    expect(sendableIssues('a.txt', 'cd /tmp', [])).toEqual([]);
    const found = sendableIssues('a.txt', 'cd s3cr3t\ncat <<EOF', ['ubiquiti']);
    expect(found.map((i) => i.message.slice(0, 8))).toEqual(['Baris 1:', 'Baris 2:']);
    expect(found.every((i) => i.severity === 'error' && i.path === 'a.txt')).toBe(true);
    expect(JSON.stringify(found)).not.toContain('s3cr3t');
  });
});

describe('folder', () => {
  test('areaOfRole: hanya berkas router di area router', () => {
    expect([areaOfRole('settings'), areaOfRole('script'), areaOfRole('router')]).toEqual([
      'computer',
      'computer',
      'router',
    ]);
  });

  test('parentFolders memberi folder dari yang terluar', () => {
    expect(parentFolders('a/b/c')).toEqual(['a', 'a/b']);
    expect(parentFolders('a')).toEqual([]);
  });

  test('applyFolderCasing mengikuti penulisan folder yang ada, nama terakhir tetap', () => {
    expect(applyFolderCasing('mikrotik/ac/X.rsc', ['MIKROTIK'])).toBe('MIKROTIK/ac/X.rsc');
    expect(applyFolderCasing('mikrotik/ac/x.rsc', ['MIKROTIK', 'MIKROTIK/AC'])).toBe(
      'MIKROTIK/AC/x.rsc',
    );
    expect(applyFolderCasing('Mikrotik', ['MIKROTIK'])).toBe('Mikrotik');
    expect(applyFolderCasing('lain/x', ['MIKROTIK'])).toBe('lain/x');
  });
});

describe('autoRenameClPath', () => {
  const takenFrom = (...used: string[]) => {
    const keys = new Set(used.map((path) => path.toLowerCase()));
    return (candidate: string) => keys.has(candidate.toLowerCase());
  };

  test('akhiran -2 sebelum ekstensi terakhir, folder dipertahankan', () => {
    expect(autoRenameClPath('fw/a.cfg', takenFrom('fw/a.cfg'), false)).toBe('fw/a-2.cfg');
    expect(autoRenameClPath('system.cfg.lap120', takenFrom(), false)).toBe('system.cfg-2.lap120');
  });

  test('melewati akhiran yang sudah terpakai', () => {
    expect(autoRenameClPath('a.cfg', takenFrom('a.cfg', 'A-2.CFG', 'a-3.cfg'), false)).toBe(
      'a-4.cfg',
    );
  });

  test('nama berawalan titik tanpa ekstensi lain dan nama tanpa ekstensi diperlakukan utuh', () => {
    expect(autoRenameClPath('.env', takenFrom('.env'), false)).toBe('.env-2');
    expect(autoRenameClPath('README', takenFrom('README'), false)).toBe('README-2');
    expect(autoRenameClPath('.env.cfg', takenFrom(), false)).toBe('.env-2.cfg');
  });

  test('folder tidak dipotong di titik', () => {
    expect(autoRenameClPath('a/paket.v1', takenFrom('a/paket.v1'), true)).toBe('a/paket.v1-2');
  });
});

describe('routerChanges', () => {
  const ref = (fileId: string, path: string, sha256: string) => ({ fileId, path, sha256 });

  test('routerChanges membedakan pindah, ganti isi, hapus, dan tambah', () => {
    const previous = [
      { fileId: '1', path: 'a.npk', sha256: 'x' },
      { fileId: '2', path: 'b.cfg', sha256: 'y' },
      { fileId: '3', path: 'c.bin', sha256: 'z' },
    ];
    const next = [
      { fileId: '1', path: 'MIKROTIK/a.npk', sha256: 'x' },
      { fileId: '2', path: 'b.cfg', sha256: 'y2' },
      { fileId: '4', path: 'd.bin', sha256: 'q' },
    ];
    expect(routerChanges(previous, next)).toEqual([
      { kind: 'moved', from: 'a.npk', path: 'MIKROTIK/a.npk' },
      { kind: 'replaced', path: 'b.cfg' },
      { kind: 'removed', path: 'c.bin' },
      { kind: 'added', path: 'd.bin' },
    ]);
    expect(routerChanges(null, next).map((c) => c.kind)).toEqual(['added', 'added', 'added']);
  });

  test('daftar yang sama tidak menghasilkan butir', () => {
    const files = [ref('1', 'a.npk', 'x'), ref('', 'b.cfg', 'y')];
    expect(routerChanges(files, files)).toEqual([]);
    expect(routerChanges([], [])).toEqual([]);
  });

  test('pindah sekaligus isi berubah menghasilkan dua butir', () => {
    expect(routerChanges([ref('1', 'a.npk', 'x')], [ref('1', 'os/a.npk', 'x2')])).toEqual([
      { kind: 'moved', from: 'a.npk', path: 'os/a.npk' },
      { kind: 'replaced', path: 'os/a.npk' },
    ]);
  });

  test('jalur lama yang kini ditempati berkas lain dilaporkan isi diganti, bukan dihapus', () => {
    // Dihapus lalu diunggah lagi dengan nama sama.
    expect(routerChanges([ref('1', 'a.npk', 'x')], [ref('2', 'a.npk', 'x2')])).toEqual([
      { kind: 'replaced', path: 'a.npk' },
    ]);
    // Timpa: berkas lain dipindah ke jalur itu.
    expect(
      routerChanges([ref('1', 'a.npk', 'x'), ref('2', 'b.npk', 'y')], [ref('2', 'a.npk', 'y')]),
    ).toEqual([
      { kind: 'moved', from: 'b.npk', path: 'a.npk' },
      { kind: 'replaced', path: 'a.npk' },
    ]);
    // Timpa dengan isi berkas yang dipindah juga berubah: "isi diganti" tetap satu butir.
    expect(
      routerChanges([ref('1', 'a.npk', 'x'), ref('2', 'b.npk', 'y')], [ref('2', 'a.npk', 'y2')]),
    ).toEqual([
      { kind: 'moved', from: 'b.npk', path: 'a.npk' },
      { kind: 'replaced', path: 'a.npk' },
    ]);
  });

  test('dihapus lalu diunggah lagi dengan isi sama: router tidak berubah', () => {
    expect(routerChanges([ref('1', 'a.npk', 'x')], [ref('2', 'a.npk', 'x')])).toEqual([]);
  });

  test('Timpa dengan isi sama: berkas tetap harus dipindah, tanpa "isi diganti"', () => {
    expect(
      routerChanges([ref('1', 'a.npk', 'x'), ref('2', 'b.npk', 'x')], [ref('2', 'a.npk', 'x')]),
    ).toEqual([{ kind: 'moved', from: 'b.npk', path: 'a.npk' }]);
  });

  test('jalur yang ditinggalkan lalu diisi berkas baru: pindah dan tambah', () => {
    expect(
      routerChanges([ref('1', 'a.npk', 'x')], [ref('1', 'os/a.npk', 'x'), ref('2', 'a.npk', 'n')]),
    ).toEqual([
      { kind: 'added', path: 'a.npk' },
      { kind: 'moved', from: 'a.npk', path: 'os/a.npk' },
    ]);
  });

  test('bundel lama tanpa fileId dicocokkan menurut jalur', () => {
    const previous = [ref('', 'a.npk', 'x'), ref('', 'b.cfg', 'y'), ref('', 'c.bin', 'z')];
    const next = [ref('1', 'a.npk', 'x'), ref('2', 'b.cfg', 'y2'), ref('3', 'os/c.bin', 'z')];
    expect(routerChanges(previous, next)).toEqual([
      { kind: 'replaced', path: 'b.cfg' },
      { kind: 'removed', path: 'c.bin' },
      { kind: 'added', path: 'os/c.bin' },
    ]);
  });

  test('nama yang hanya beda huruf besar/kecil adalah pindah (router peka huruf)', () => {
    expect(routerChanges([ref('1', 'a.npk', 'x')], [ref('1', 'A.npk', 'x')])).toEqual([
      { kind: 'moved', from: 'a.npk', path: 'A.npk' },
    ]);
  });
});

describe('batas folder (spek 2026-12-04 §7.1)', () => {
  const stored = [
    { area: 'computer' as const, path: 'MIKROTIK' },
    { area: 'router' as const, path: 'os' },
  ];

  test('folder yang belum ada dihitung per tingkat, per area, tanpa beda huruf dan tanpa duplikat', () => {
    expect(missingFolders(['mikrotik/a/b', 'MIKROTIK/a', 'os', ''], stored, 'computer')).toEqual([
      'mikrotik/a',
      'mikrotik/a/b',
      'os',
    ]);
    expect(missingFolders(['OS', 'os/x'], stored, 'router')).toEqual(['os/x']);
  });

  test('hanya penambahan yang melewati batas yang ditolak', () => {
    expect(CL_FOLDERS_MAX).toBe(20);
    expect(exceedsFolderLimit(19, 1)).toBe(false);
    expect(exceedsFolderLimit(19, 2)).toBe(true);
    expect(exceedsFolderLimit(25, 0)).toBe(false);
    expect(exceedsFolderLimit(25, 1)).toBe(true);
  });
});

describe('karakter tersembunyi (spek 2026-12-04 §7.10)', () => {
  const range = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, index) => from + index);
  const BIDI = [0x061c, 0x200e, 0x200f, ...range(0x202a, 0x202e), ...range(0x2066, 0x2069)];
  const SEPARATORS = [0x2028, 0x2029];
  const HIDDEN = [
    0x7f,
    ...range(0x80, 0x9f),
    ...BIDI,
    ...range(0x200b, 0x200d),
    ...SEPARATORS,
    0x2060,
    0xfeff,
  ];

  test('tiap karakter pada daftar dikenali, juga oleh pola editor, dengan nomor baris pertama', () => {
    for (const code of HIDDEN) {
      const character = String.fromCharCode(code);
      expect([code, hiddenCharLine(`a\nb${character}\nc${character}`)]).toEqual([code, 2]);
      expect([code, hiddenCharPattern().test(character)]).toEqual([code, true]);
    }
  });

  test('stripBom membuang hanya BOM di awal', () => {
    expect(stripBom('\uFEFF:put 1')).toBe(':put 1');
    expect(stripBom(':put \uFEFF')).toBe(':put \uFEFF');
    expect(stripBom('')).toBe('');
  });

  test('BOM hanya diterima di awal berkas', () => {
    expect(hiddenCharLine('\uFEFF:put 1\n')).toBeNull();
    expect(hiddenCharLine('\uFEFF:put 1\n\uFEFFx')).toBe(2);
    expect(hiddenCharLine('x\uFEFF')).toBe(1);
  });

  test('huruf beraksen, huruf non-Inggris, tab, dan akhir baris lolos', () => {
    const plain = 'café ñandú ابج שלום 日本 😀\t\r\n:put 1';
    expect(hiddenCharLine(plain)).toBeNull();
    expect(plain.split('').some((character) => hiddenCharPattern().test(character))).toBe(false);
    expect(hiddenCharLine('a\r\nb\rc\u007F')).toBe(3);
  });

  test('isi bercirikan itu bukan berkas teks, tanpa mengubah arti karakter kontrol lama', () => {
    expect(isClTextContent('a\u007Fb', 3)).toBe(false);
    expect(hasForbiddenControl('a\u007Fb')).toBe(false);
    expect(isClTextContent('\uFEFFa', 4)).toBe(true);
  });

  test('pengatur arah teks tetap dikenali pemeriksaan teks bebas', () => {
    for (const code of BIDI) {
      expect(hasBidiControls(String.fromCharCode(code))).toBe(true);
      expect(hasControlChars(String.fromCharCode(code))).toBe(true);
    }
    expect(hasBidiControls('\u200B\u007F\n')).toBe(false);
  });

  const draftWith = (script: string, settings = settingsFile()): ClDraftFile[] => [
    settings,
    scriptFile('mikrotik/AC.rsc', script),
  ];

  test('skrip yang memuatnya menghalangi terbit dengan menyebut barisnya; settings.json tidak diperiksa', () => {
    const files = draftWith(':put 1\n:put \u202E2');
    const found = validateDraft(files, [FIRMWARE]).filter((i) => i.code === 'SCRIPT_HIDDEN_CHAR');
    expect(found).toEqual([
      {
        severity: 'error',
        code: 'SCRIPT_HIDDEN_CHAR',
        path: 'mikrotik/AC.rsc',
        message: 'Baris 2 memuat karakter tersembunyi',
      },
    ]);
    const document = settingsFile();
    const settings = draftWith(':put 1', { ...document, text: `${document.text}\u200B` });
    expect(codes(validateDraft(settings, [FIRMWARE]))).not.toContain('SCRIPT_HIDDEN_CHAR');
  });
});

describe('berkas yang ikut bundel', () => {
  const AC: ClFirmwareRef = { brandId: MIKROTIK_ID, code: 'AC', scriptPath: 'A.rsc' };
  const files = (): ClDraftFile[] => [
    settingsFile(),
    scriptFile('a.rsc', '/import file-name=/temp/MT/x.cfg'),
    scriptFile('lain.rsc', '/import file-name=/temp/z.npk'),
    routerText('MT/x.cfg', '/import src-path=/temp/y.npk'),
    routerFile('y.npk'),
    routerFile('z.npk'),
  ];
  const severities = (issues: { code: string; severity: string; path?: string }[]) =>
    issues.map((i) => `${i.severity} ${i.code} ${i.path ?? ''}`).sort();

  test('skrip tanpa firmware dan berkas yang hanya dirujuknya tidak ikut', () => {
    const result = bundleMembership(files(), [AC]);
    expect([...result.included].sort()).toEqual(['MT/x.cfg', 'a.rsc', 'settings.json', 'y.npk']);
    expect(result.excluded).toEqual([
      { path: 'lain.rsc', role: 'script', reason: 'belum dipasang ke firmware mana pun' },
      {
        path: 'z.npk',
        role: 'router',
        reason: 'tidak dirujuk skrip atau berkas router yang ikut bundel',
      },
    ]);
  });

  test('rujukan router melingkar tanpa skrip tidak ikut dan tidak menggantung', () => {
    const loop = [
      settingsFile(),
      scriptFile('a.rsc', '/ip a'),
      routerText('a.cfg', '/temp/b.cfg'),
      routerText('b.cfg', '/temp/a.cfg'),
    ];
    expect([...bundleMembership(loop, [AC]).included].sort()).toEqual(['a.rsc', 'settings.json']);
  });

  test('rujukan melingkar yang dipakai skrip ikut sekali', () => {
    const loop = [
      settingsFile(),
      scriptFile('a.rsc', '/temp/a.cfg'),
      routerText('a.cfg', '/temp/b.cfg'),
      routerText('b.cfg', '/temp/a.cfg'),
    ];
    expect([...bundleMembership(loop, [AC]).included].sort()).toEqual([
      'a.cfg',
      'a.rsc',
      'b.cfg',
      'settings.json',
    ]);
    expect(routerUsedBy(loop, [AC]).get('b.cfg')).toEqual(['AC']);
  });

  test('routerUsedBy mengikuti rantai lewat berkas teks router', () => {
    const used = routerUsedBy(files(), [AC]);
    expect(used.get('MT/x.cfg')).toEqual(['AC']);
    expect(used.get('y.npk')).toEqual(['AC']);
    expect(used.get('z.npk')).toEqual([]);
  });

  test('kesalahan skrip dan nama pada berkas yang tidak ikut hanya peringatan', () => {
    const draft = [
      ...files(),
      scriptFile('sisa.rsc', ':put {tidakAda}\n/import file-name=/temp/hilang.npk\u200B'),
      routerFile('buruk.'),
    ];
    const issues = validateDraft(draft, [AC]);
    expect(issues.filter((i) => i.severity === 'error')).toEqual([]);
    expect(severities(issues.filter((i) => i.path === 'sisa.rsc'))).toEqual([
      'warning NOT_IN_BUNDLE sisa.rsc',
      'warning PLACEHOLDER_UNKNOWN sisa.rsc',
      'warning SCRIPT_HIDDEN_CHAR sisa.rsc',
      'warning TEMP_REF_MISSING sisa.rsc',
    ]);
    expect(severities(issues.filter((i) => i.path === 'buruk.'))).toEqual([
      'warning INVALID_PATH buruk.',
      'warning NOT_IN_BUNDLE buruk.',
    ]);
  });

  test('rujukan hilang di berkas teks router yang ikut hanya peringatan; yang tidak ikut tidak diperiksa', () => {
    const draft = [
      settingsFile(),
      scriptFile('a.rsc', '/temp/ikut.cfg'),
      routerText('ikut.cfg', '/temp/tidak-ada.npk'),
      routerText('luar.cfg', '/temp/juga-tidak-ada.npk'),
    ];
    const missing = validateDraft(draft, [AC]).filter((i) => i.code === 'TEMP_REF_MISSING');
    expect(missing).toEqual([
      {
        severity: 'warning',
        code: 'TEMP_REF_MISSING',
        path: 'ikut.cfg',
        ref: 'tidak-ada.npk',
        message: 'Berkas router merujuk /temp/tidak-ada.npk tetapi berkas router itu tidak ada',
      },
    ]);
  });

  test('bentrok huruf besar/kecil: error hanya bila dua berkasnya ikut', () => {
    const mixed = [
      settingsFile(),
      scriptFile('a.rsc', '/temp/os.npk'),
      routerFile('OS.npk'),
      routerFile('os.npk'),
    ];
    expect(validateDraft(mixed, [AC]).find((i) => i.code === 'DUPLICATE_PATH_CASE')?.severity).toBe(
      'warning',
    );
    // Yang pertama dalam kelompok tidak ikut, dua berikutnya ikut: tetap kesalahan.
    const both = [
      settingsFile(),
      scriptFile('a.rsc', '/temp/os.npk /temp/Os.npk'),
      routerFile('OS.npk'),
      routerFile('os.npk'),
      routerFile('Os.npk'),
    ];
    const found = validateDraft(both, [AC]).filter((i) => i.code === 'DUPLICATE_PATH_CASE');
    expect(found.map((i) => `${i.severity} ${i.path}`)).toEqual(['warning os.npk', 'error Os.npk']);
    // Skrip firmware yang cocok dengan dua berkas membuat keduanya ikut.
    const twoScripts = [settingsFile(), scriptFile('a.rsc', '/ip a'), scriptFile('A.rsc', '/ip a')];
    expect(
      validateDraft(twoScripts, [AC]).find((i) => i.code === 'DUPLICATE_PATH_CASE')?.severity,
    ).toBe('error');
  });

  test('berkas lawan folder: error hanya bila berkas dan salah satu isinya ikut', () => {
    const clash = (script: string) =>
      validateDraft(
        [settingsFile(), scriptFile('a.rsc', script), routerFile('x'), routerFile('x/y.npk')],
        [AC],
      ).find((i) => i.code === 'FILE_FOLDER_CLASH')?.severity;
    expect(clash('/temp/x')).toBe('warning');
    expect(clash('/temp/x/y.npk')).toBe('warning');
    expect(clash('/temp/x /temp/x/y.npk')).toBe('error');
  });
});

describe('pembacaan skrip besar tidak memblokir server', () => {
  const elapsed = (work: () => void) => {
    const start = performance.now();
    work();
    return performance.now() - start;
  };
  const many = (prefix: string, count: number) =>
    Array.from({ length: count }, (_, index) => `/temp/${prefix}/${index}`).join('\n');

  /** Potongan berurutan sebanyak yang muat dalam satu skrip seukuran batas. */
  const fullScript = (piece: (index: number) => string) => {
    let text = '';
    for (let index = 0; ; index++) {
      const next = piece(index);
      if (text.length + next.length > CL_TEXT_MAX_BYTES) return text;
      text += next;
    }
  };

  test('placeholder yang semuanya berbeda pada skrip seukuran batas', () => {
    const text = fullScript((index) => `{${index.toString(36)}}`);
    let found: string[] = [];
    const spent = elapsed(() => {
      found = extractPlaceholders(text);
    });
    expect(found).toHaveLength(text.split('{').length - 1);
    expect(found.slice(0, 3)).toEqual(['0', '1', '2']);
    expect(spent).toBeLessThan(1000);
  });

  test('kepala ARP berulang tanpa penutup pada skrip seukuran batas', () => {
    const text = fullScript(() => '/ip arp remove [find');
    let global = true;
    const spent = elapsed(() => {
      global = analyzeScript(text).arpFlushGlobal;
    });
    expect(global).toBe(false);
    expect(spent).toBeLessThan(1000);
  });

  test('puluhan ribu rujukan: tetap urut kemunculan tanpa duplikat, selesai cepat', () => {
    const text = `${many('x', 40_000)}\n/temp/x/0`;
    let found: string[] = [];
    const spent = elapsed(() => {
      found = extractTempRefs(text);
    });
    expect(found).toHaveLength(40_000);
    expect([found[0], found.at(-1)]).toEqual(['x/0', 'x/39999']);
    expect(spent).toBeLessThan(1000);
  });

  test('deretan titik yang panjang tidak membuat pembacaan macet', () => {
    const text = `/temp/a${'.'.repeat(80_000)}b /temp/c...`;
    let found: string[] = [];
    const spent = elapsed(() => {
      found = extractTempRefs(text);
    });
    expect(found).toEqual([`a${'.'.repeat(80_000)}b`, 'c']);
    expect(spent).toBeLessThan(1000);
  });

  test('"Dipakai oleh" membaca tiap berkas sekali walau banyak firmware berbagi berkas router', () => {
    const router = (path: string, text: string): ClDraftFile => ({
      path,
      role: 'router',
      sha256: 'a'.repeat(64),
      size: text.length,
      text,
    });
    const files: ClDraftFile[] = [
      router('a.rsc', `/temp/b.rsc\n/temp/c.rsc\n${many('p', 9000)}`),
      router('b.rsc', many('q', 9000)),
      router('c.rsc', many('r', 9000)),
    ];
    const firmwares: ClFirmwareRef[] = [];
    for (let index = 0; index < 40; index++) {
      files.push({
        path: `s${index}.rsc`,
        role: 'script',
        sha256: 'a'.repeat(64),
        size: 11,
        text: '/temp/a.rsc',
      });
      firmwares.push({ brandId: 'b', code: `f${index}`, scriptPath: `s${index}.rsc` });
    }
    let used = new Map<string, string[]>();
    const spent = elapsed(() => {
      used = routerUsedBy(files, firmwares);
    });
    expect(used.get('c.rsc')).toHaveLength(40);
    expect(spent).toBeLessThan(1000);
  });
});
