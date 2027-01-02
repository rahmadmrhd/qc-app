import { describe, expect, test } from 'bun:test';
import {
  APP_BRIDGE_VERSION,
  AUTH_CHANGE_EVENT,
  AUTH_ERROR_BRIDGE_VERSION,
  AUTH_ERROR_CODES,
  AuthErrorCodeSchema,
  BRIDGE_ARGS,
  BRIDGE_CHANNELS,
  BRIDGE_VERSION,
  BUNDLE_APPLY_BRIDGE_VERSION,
  BUNDLE_BRIDGE_VERSION,
  BUNDLE_CHANGE_EVENT,
  CATALOG_BRIDGE_VERSION,
  CATALOG_CHANGE_EVENT,
  CATALOG_FILES_PATH,
  CREDENTIALS_BRIDGE_VERSION,
  CREDENTIALS_CHANGE_EVENT,
  DEVICE_WEB_BRIDGE_VERSION,
  DEVICE_WEB_CHANGE_EVENT,
  DeviceRequestSchema,
  DRAFT_BRIDGE_VERSION,
  DRAFT_MAX_BYTES,
  DRAFT_MAX_ROWS,
  HostSchema,
  INJECT_PROGRESS_EVENT,
  InjectIdSchema,
  type InjectProgressDto,
  InjectRequestSchema,
  type InjectResult,
  MIN_BRIDGE_VERSION,
  MULTI_BRIDGE_VERSION,
  MULTI_CHANGE_EVENT,
  NETWORK_BRIDGE_VERSION,
  NETWORK_CHANGE_EVENT,
  NOTIFICATIONS_BRIDGE_VERSION,
  NOTIFICATIONS_CHANGE_EVENT,
  OCR_BRIDGE_VERSION,
  OCR_LINK_BRIDGE_VERSION,
  PENDING_TARGET_BRIDGE_VERSION,
  PENDING_UPLOAD_BRIDGE_VERSION,
  PendingEntrySchema,
  ROUTER_BRIDGE_VERSION,
  ROUTER_CHANGE_EVENT,
  ROUTER_ROTATION_BRIDGE_VERSION,
  ROUTER_SYNC_BRIDGE_VERSION,
  ROUTER_SYNC_PROGRESS_EVENT,
  SerialArgSchema,
  stripTerminalControl,
  UI_UPDATE_READY_EVENT,
} from './bridge-contract';
import { UI_MIN_BRIDGE_VERSION } from './ui-manifest';

const validInject = {
  id: 'run-1',
  brand: 'mikrotik',
  firmwareCode: 'AC',
  target: { ip: '192.168.88.1', username: 'admin', password: '' },
};

describe('HostSchema', () => {
  test('host hanya IPv4 atau nama host sah; "a;b" dan string kosong ditolak', () => {
    for (const ok of ['192.168.88.1', 'router.local', 'a-b.example.com']) {
      expect(HostSchema.safeParse(ok).success).toBe(true);
    }
    for (const bad of [
      '',
      'a;b',
      '1.2.3.4 & calc',
      '-n 100 1.2.3.4',
      '999.1.1.1',
      'host name',
      'x'.repeat(254),
      '1.2.3.4\n',
    ]) {
      expect(HostSchema.safeParse(bad).success).toBe(false);
    }
  });
});

describe('InjectRequestSchema', () => {
  test('InjectRequestSchema menolak id kosong dan firmwareCode kosong', () => {
    expect(InjectRequestSchema.safeParse(validInject).success).toBe(true);
    expect(InjectRequestSchema.safeParse({ ...validInject, id: '' }).success).toBe(false);
    expect(InjectRequestSchema.safeParse({ ...validInject, firmwareCode: '' }).success).toBe(false);
  });

  test('brandId opsional: id Merk sah diterima, kosong atau kelewat panjang ditolak', () => {
    expect(InjectRequestSchema.safeParse({ ...validInject, brandId: 'brand-1' }).success).toBe(
      true,
    );
    expect(InjectRequestSchema.safeParse({ ...validInject, brandId: '' }).success).toBe(false);
    expect(
      InjectRequestSchema.safeParse({ ...validInject, brandId: 'x'.repeat(101) }).success,
    ).toBe(false);
    expect(InjectRequestSchema.safeParse({ ...validInject, brandId: 'a\nb' }).success).toBe(false);
  });

  test('menolak id berkarakter aneh, merk tak dikenal, host tak sah, nilai kelewat panjang', () => {
    for (const patch of [
      { id: 'a b' },
      { id: '../x' },
      { id: 'x'.repeat(65) },
      { brand: 'cisco' },
      { firmwareCode: 'x'.repeat(101) },
      { target: { ...validInject.target, ip: 'a;b' } },
      { target: { ...validInject.target, username: '' } },
      { target: { ...validInject.target, username: 'u'.repeat(129) } },
      { target: { ...validInject.target, password: 'p'.repeat(257) } },
      { target: { ...validInject.target, password: 'a\nb' } },
    ]) {
      expect(InjectRequestSchema.safeParse({ ...validInject, ...patch }).success).toBe(false);
    }
  });

  test('menolak kunci tak dikenal (mis. jalur berkas atau mode dari renderer) dan bukan objek', () => {
    expect(InjectRequestSchema.safeParse({ ...validInject, scriptPath: 'C:\\x' }).success).toBe(
      false,
    );
    expect(InjectRequestSchema.safeParse(null).success).toBe(false);
    expect(InjectRequestSchema.safeParse('x').success).toBe(false);
  });

  test('kata sandi kosong diizinkan (Mikrotik admin bawaan)', () => {
    expect(InjectRequestSchema.safeParse(validInject).success).toBe(true);
  });
});

describe('DeviceRequestSchema', () => {
  const ok = { brand: 'ubiquiti', host: '10.0.0.2', username: 'ubnt', password: 'ubnt' };
  test('menerima permintaan sah dan menolak host/username kosong atau tak sah', () => {
    expect(DeviceRequestSchema.safeParse(ok).success).toBe(true);
    expect(DeviceRequestSchema.safeParse({ ...ok, host: '' }).success).toBe(false);
    expect(DeviceRequestSchema.safeParse({ ...ok, host: 'a b' }).success).toBe(false);
    expect(DeviceRequestSchema.safeParse({ ...ok, username: '' }).success).toBe(false);
    expect(DeviceRequestSchema.safeParse({ ...ok, extra: 1 }).success).toBe(false);
  });
});

describe('PendingEntrySchema dan SerialArgSchema', () => {
  const entry = {
    serial: 'AB12',
    brand: 'none',
    tipe: 'hAP',
    date: '2026-11-12',
    timestamp: '2026-11-12T08:00:00.000Z',
  };
  test('menerima entri sah; menolak serial kosong/spasi, tanggal dan waktu tak sah', () => {
    expect(PendingEntrySchema.safeParse(entry).success).toBe(true);
    expect(
      PendingEntrySchema.safeParse({ ...entry, reinjectedAt: '2026-11-12T09:00:00+07:00' }).success,
    ).toBe(true);
    expect(PendingEntrySchema.safeParse({ ...entry, serial: '' }).success).toBe(false);
    expect(PendingEntrySchema.safeParse({ ...entry, serial: '   ' }).success).toBe(false);
    expect(PendingEntrySchema.safeParse({ ...entry, serial: 'a'.repeat(65) }).success).toBe(false);
    expect(PendingEntrySchema.safeParse({ ...entry, date: '12/11/2026' }).success).toBe(false);
    expect(PendingEntrySchema.safeParse({ ...entry, timestamp: 'kemarin' }).success).toBe(false);
    expect(PendingEntrySchema.safeParse({ ...entry, brand: 'x' }).success).toBe(false);
    expect(PendingEntrySchema.safeParse({ ...entry, serial: 'A\nB' }).success).toBe(false);
  });
  test('BU dan lokasi opsional (jembatan v6): id wajib terisi bila ada, label boleh kosong, karakter kontrol ditolak', () => {
    const target = {
      buId: 'bu-1',
      buLabel: 'DEF - BU Bawaan',
      locationId: 'loc-1',
      locationLabel: 'QC-A - QC A',
    };
    expect(PendingEntrySchema.safeParse({ ...entry, ...target }).success).toBe(true);
    expect(PendingEntrySchema.safeParse({ ...entry, buId: 'bu-1', buLabel: '' }).success).toBe(
      true,
    );
    expect(PendingEntrySchema.safeParse({ ...entry, buId: '' }).success).toBe(false);
    expect(PendingEntrySchema.safeParse({ ...entry, locationId: 'a'.repeat(101) }).success).toBe(
      false,
    );
    expect(PendingEntrySchema.safeParse({ ...entry, locationLabel: 'A\nB' }).success).toBe(false);
    // Bahan unggah (jembatan v7).
    const upload = { itemId: 'item-1', clientId: '3f2b8c1e-5a4d-4e6f-9a1b-0c2d3e4f5a6b' };
    expect(PendingEntrySchema.safeParse({ ...entry, ...upload }).success).toBe(true);
    expect(PendingEntrySchema.safeParse({ ...entry, itemId: '' }).success).toBe(false);
    expect(PendingEntrySchema.safeParse({ ...entry, clientId: 'pendek' }).success).toBe(false);
    expect(PendingEntrySchema.safeParse({ ...entry, clientId: 'a b c d e f g h' }).success).toBe(
      false,
    );
    // Bidang di luar daftar tetap ditolak (skema ketat).
    expect(PendingEntrySchema.safeParse({ ...entry, extra: 'x' }).success).toBe(false);
  });
  test('serial argumen remove: tidak kosong, tidak berkarakter kontrol', () => {
    expect(SerialArgSchema.safeParse('AB12').success).toBe(true);
    expect(SerialArgSchema.safeParse('').success).toBe(false);
    expect(SerialArgSchema.safeParse(' ').success).toBe(false);
    expect(SerialArgSchema.safeParse('a\u0000b').success).toBe(false);
  });
  test('InjectIdSchema', () => {
    expect(InjectIdSchema.safeParse('abc-123_X').success).toBe(true);
    expect(InjectIdSchema.safeParse('a/b').success).toBe(false);
  });
});

describe('konstanta jembatan', () => {
  test('versi, dan semua nama kanal berpola qc:<grup>:<aksi> serta unik', () => {
    expect(BRIDGE_VERSION).toBe(33);
    expect(OCR_LINK_BRIDGE_VERSION).toBe(33);
    expect(OCR_BRIDGE_VERSION).toBe(32);
    expect(BUNDLE_APPLY_BRIDGE_VERSION).toBe(20);
    expect(ROUTER_ROTATION_BRIDGE_VERSION).toBe(19);
    expect(ROUTER_SYNC_BRIDGE_VERSION).toBe(18);
    expect(DEVICE_WEB_BRIDGE_VERSION).toBe(16);
    expect(ROUTER_BRIDGE_VERSION).toBe(15);
    expect(NETWORK_BRIDGE_VERSION).toBe(14);
    expect(UI_MIN_BRIDGE_VERSION).toBe(12);
    expect(BUNDLE_BRIDGE_VERSION).toBe(12);
    expect(AUTH_ERROR_BRIDGE_VERSION).toBe(11);
    expect(APP_BRIDGE_VERSION).toBe(10);
    expect(MULTI_BRIDGE_VERSION).toBe(9);
    expect(DRAFT_BRIDGE_VERSION).toBe(8);
    expect(PENDING_UPLOAD_BRIDGE_VERSION).toBe(7);
    expect(PENDING_TARGET_BRIDGE_VERSION).toBe(6);
    expect(NOTIFICATIONS_BRIDGE_VERSION).toBe(4);
    expect(CATALOG_BRIDGE_VERSION).toBe(5);
    expect(CATALOG_FILES_PATH).toBe('/catalog-files/');
    expect(MIN_BRIDGE_VERSION).toBe(2);
    const values = Object.values(BRIDGE_CHANNELS);
    expect(new Set(values).size).toBe(values.length);
    for (const channel of [
      ...values,
      INJECT_PROGRESS_EVENT,
      AUTH_CHANGE_EVENT,
      UI_UPDATE_READY_EVENT,
      NOTIFICATIONS_CHANGE_EVENT,
      CATALOG_CHANGE_EVENT,
      MULTI_CHANGE_EVENT,
      NETWORK_CHANGE_EVENT,
      ROUTER_CHANGE_EVENT,
      ROUTER_SYNC_PROGRESS_EVENT,
      DEVICE_WEB_CHANGE_EVENT,
    ]) {
      expect(channel).toMatch(/^qc:[a-z]+:[A-Za-z]+$/);
    }
  });
});

describe('stripTerminalControl', () => {
  test('membuang urutan warna/kursor (CSI) dan menyisakan teks', () => {
    expect(stripTerminalControl('\u001b[31mgalat\u001b[0m')).toBe('galat');
    expect(stripTerminalControl('\u001b[2K\u001b[1;32mOK\u001b[m')).toBe('OK');
    expect(stripTerminalControl('\u001b[?25lx\u001b[?25h')).toBe('x');
  });
  test('membuang OSC (judul jendela) berakhir BEL maupun ESC \\ dan escape dua karakter', () => {
    expect(stripTerminalControl('\u001b]0;judul\u0007isi')).toBe('isi');
    expect(stripTerminalControl('\u001b]0;judul\u001b\\isi')).toBe('isi');
    expect(stripTerminalControl('a\u001b=b\u001b>c')).toBe('abc');
  });
  test('urutan ANSI di tengah teks tidak memecah kata (agar penyamaran sandi tetap kena)', () => {
    expect(stripTerminalControl('pa\u001b[0mss\u001b[1mword')).toBe('password');
  });
  test('membuang karakter kontrol; CR/LF/TAB menjadi satu spasi', () => {
    expect(stripTerminalControl('a\u0007b\u0008c\u0000d\u007fe\u009bf')).toBe('abcdef');
    expect(stripTerminalControl('baris1\r\nbaris2\nbaris3\rbaris4\tx')).toBe(
      'baris1 baris2 baris3 baris4 x',
    );
  });
  test('escape terpotong di ujung tidak melempar; teks biasa tak berubah', () => {
    expect(stripTerminalControl('selesai\u001b')).toBe('selesai');
    expect(stripTerminalControl('selesai\u001b[3')).toBe('selesai');
    expect(stripTerminalControl('Perangkat tidak menjawab (é ü)')).toBe(
      'Perangkat tidak menjawab (é ü)',
    );
    expect(stripTerminalControl('')).toBe('');
  });
});

describe('kanal auth (BRIDGE_VERSION 2)', () => {
  test('MIN_BRIDGE_VERSION 2 (UI memakai bridge.auth, jadi jembatan v1 ditolak); kanal auth tak menerima argumen', () => {
    expect(MIN_BRIDGE_VERSION).toBe(2);
    expect(BRIDGE_CHANNELS.authStatus).toBe('qc:auth:status');
    expect(BRIDGE_CHANNELS.authLogin).toBe('qc:auth:login');
    expect(BRIDGE_CHANNELS.authLogout).toBe('qc:auth:logout');
    for (const schema of [BRIDGE_ARGS.authStatus, BRIDGE_ARGS.authLogin, BRIDGE_ARGS.authLogout]) {
      expect(schema.safeParse([]).success).toBe(true);
      expect(schema.safeParse(['https://jahat.example']).success).toBe(false);
    }
  });
});

describe('AuthStatus.error (jembatan v11)', () => {
  test('hanya dua kode galat yang dikenal; kode lain ditolak skema', () => {
    expect([...AUTH_ERROR_CODES]).toEqual(['LOGIN_FAILED', 'NOT_WHITELISTED']);
    expect(AuthErrorCodeSchema.safeParse('NOT_WHITELISTED').success).toBe(true);
    expect(AuthErrorCodeSchema.safeParse('LOGIN_FAILED').success).toBe(true);
    expect(AuthErrorCodeSchema.safeParse('APA_SAJA').success).toBe(false);
    expect(AuthErrorCodeSchema.safeParse('').success).toBe(false);
  });
  test('field error opsional: jembatan v11 ke atas mengisinya, UI minimum sekarang v12 (bundel)', () => {
    expect(UI_MIN_BRIDGE_VERSION).toBeGreaterThanOrEqual(AUTH_ERROR_BRIDGE_VERSION);
  });
});

describe('UI_MIN_BRIDGE_VERSION', () => {
  test('tidak melebihi BRIDGE_VERSION saat ini dan paling rendah 1 (dinaikkan hanya bila UI butuh fungsi jembatan baru)', () => {
    // Bundel UI yang diunduh tak boleh meminta jembatan yang lebih rendah dari yang dibutuhkan web.
    expect(UI_MIN_BRIDGE_VERSION).toBeGreaterThanOrEqual(MIN_BRIDGE_VERSION);
    expect(UI_MIN_BRIDGE_VERSION).toBeLessThanOrEqual(BRIDGE_VERSION);
  });

  test('minimal 12: UI web memakai bridge.bundle dan tak punya package.* (jembatan v12); v8 = bridge.draft', () => {
    expect(UI_MIN_BRIDGE_VERSION).toBe(12);
  });

  test('minimal 3: UI web memakai bridge.ui (onUpdateReady/reload, diperkenalkan di jembatan v3)', () => {
    // Bundel yang diunduh memakai `bridge.ui`; di aplikasi dengan jembatan v2 spanduk pembaruan akan error.
    expect(UI_MIN_BRIDGE_VERSION).toBeGreaterThanOrEqual(3);
  });
});

describe('kanal draft (jembatan v8)', () => {
  test('draftLoad tanpa argumen; draftSave menerima daftar objek', () => {
    expect(BRIDGE_ARGS.draftLoad.safeParse([]).success).toBe(true);
    expect(BRIDGE_ARGS.draftLoad.safeParse([1]).success).toBe(false);
    expect(BRIDGE_ARGS.draftSave.safeParse([[]]).success).toBe(true);
    expect(BRIDGE_ARGS.draftSave.safeParse([[{ serial: 'A' }]]).success).toBe(true);
    expect(BRIDGE_CHANNELS.draftLoad).toBe('qc:draft:load');
    expect(BRIDGE_CHANNELS.draftSave).toBe('qc:draft:save');
  });

  test('draftSave menolak argumen kosong/berlebih, baris bukan objek, dan melebihi batas baris', () => {
    expect(BRIDGE_ARGS.draftSave.safeParse([]).success).toBe(false);
    expect(BRIDGE_ARGS.draftSave.safeParse([[], []]).success).toBe(false);
    expect(BRIDGE_ARGS.draftSave.safeParse([['x']]).success).toBe(false);
    expect(BRIDGE_ARGS.draftSave.safeParse([[null]]).success).toBe(false);
    const rows = (count: number) => Array.from({ length: count }, (_, i) => ({ i }));
    expect(BRIDGE_ARGS.draftSave.safeParse([rows(DRAFT_MAX_ROWS)]).success).toBe(true);
    expect(BRIDGE_ARGS.draftSave.safeParse([rows(DRAFT_MAX_ROWS + 1)]).success).toBe(false);
  });

  test('draftSave menolak muatan JSON melebihi DRAFT_MAX_BYTES', () => {
    const big = { note: 'x'.repeat(DRAFT_MAX_BYTES + 1) };
    expect(BRIDGE_ARGS.draftSave.safeParse([[big]]).success).toBe(false);
  });

  test('draftSave menerima baris dengan qcForm berukuran maksimum (60 isian x 2000 karakter)', () => {
    const answers = Object.fromEntries(
      Array.from({ length: 60 }, (_, i) => [`f${i}`, 'a'.repeat(2000)]),
    );
    const row = {
      clientId: 'cid-1',
      serial: 'SN001',
      qcForm: {
        versionId: 'v1',
        version: 1,
        formName: 'Form Penuh',
        answers,
        verdict: 'fail',
        failNote: 'b'.repeat(1000),
      },
    };
    expect(BRIDGE_ARGS.draftSave.safeParse([[row]]).success).toBe(true);
  });
});

describe('kanal multi (jembatan v9)', () => {
  const multiKeys = Object.keys(BRIDGE_CHANNELS).filter((k) => k.startsWith('multi'));
  const validCfg = {
    firmwareCode: 'XW',
    concurrency: 4,
    excludeIp: '192.168.88.10',
    autoInject: false,
    target: {
      itemId: 'item-1',
      itemLabel: 'NanoStation',
      buId: 'bu-1',
      buLabel: 'BU',
      locationId: 'loc-1',
      locationLabel: 'Lokasi',
    },
  };
  const args = (name: keyof typeof BRIDGE_ARGS) => BRIDGE_ARGS[name];

  test('17 kanal multi*, unik, berawalan qc:multi:, dan punya skema argumen', () => {
    expect(multiKeys).toHaveLength(17);
    for (const key of multiKeys) {
      expect(BRIDGE_CHANNELS[key as keyof typeof BRIDGE_CHANNELS]).toMatch(/^qc:multi:[A-Za-z]+$/);
      expect(key in BRIDGE_ARGS).toBe(true);
    }
    expect(MULTI_CHANGE_EVENT).toBe('qc:multi:changed');
    expect(UI_MIN_BRIDGE_VERSION).toBe(12);
  });

  test('kanal tanpa argumen menolak argumen berlebih', () => {
    for (const name of [
      'multiStop',
      'multiScan',
      'multiInjectAll',
      'multiStopQueue',
      'multiCancelAll',
      'multiSnapshot',
      'multiPendingEvents',
    ] as const) {
      expect(args(name).safeParse([]).success).toBe(true);
      expect(args(name).safeParse(['x']).success).toBe(false);
    }
  });

  test('multiStart: brandId opsional, tak boleh kosong atau kepanjangan', () => {
    const parse = (brandId: unknown) =>
      BRIDGE_ARGS.multiStart.safeParse([{ ...validCfg, brandId }]).success;
    expect(parse('brand-ubiquiti-2')).toBe(true);
    expect(parse('')).toBe(false);
    expect(parse('x'.repeat(101))).toBe(false);
    expect(parse(5)).toBe(false);
  });

  test('multiStart: excludeIp opsional (diterima dan diabaikan; UI baru tidak mengirimnya)', () => {
    const { excludeIp: _omit, ...without } = validCfg;
    expect(BRIDGE_ARGS.multiStart.safeParse([without]).success).toBe(true);
    expect(BRIDGE_ARGS.multiStart.safeParse([{ ...without, lain: 1 }]).success).toBe(false);
  });

  test('multiStart: contoh sah diterima (excludeIp boleh kosong)', () => {
    expect(BRIDGE_ARGS.multiStart.safeParse([validCfg]).success).toBe(true);
    expect(BRIDGE_ARGS.multiStart.safeParse([{ ...validCfg, excludeIp: '' }]).success).toBe(true);
    expect(BRIDGE_ARGS.multiStart.safeParse([{ ...validCfg, concurrency: 1 }]).success).toBe(true);
    expect(BRIDGE_ARGS.multiStart.safeParse([{ ...validCfg, concurrency: 32 }]).success).toBe(true);
  });

  test('multiStart menolak argumen berlebih, concurrency 0/33/pecahan, excludeIp bukan IPv4, target tak lengkap, string kepanjangan', () => {
    const parse = (patch: Record<string, unknown>) =>
      BRIDGE_ARGS.multiStart.safeParse([{ ...validCfg, ...patch }]).success;
    expect(BRIDGE_ARGS.multiStart.safeParse([]).success).toBe(false);
    expect(BRIDGE_ARGS.multiStart.safeParse([validCfg, 1]).success).toBe(false);
    expect(parse({ concurrency: 0 })).toBe(false);
    expect(parse({ concurrency: 33 })).toBe(false);
    expect(parse({ concurrency: 2.5 })).toBe(false);
    expect(parse({ concurrency: '4' })).toBe(false);
    for (const bad of [
      'router.local',
      '999.1.1.1',
      '10.0.0',
      '10.0.0.1 ',
      '01.2.3.4',
      '1.2.3.4;ls',
    ]) {
      expect(parse({ excludeIp: bad })).toBe(false);
    }
    expect(parse({ firmwareCode: '' })).toBe(false);
    expect(parse({ firmwareCode: 'x'.repeat(101) })).toBe(false);
    expect(parse({ autoInject: 'ya' })).toBe(false);
    expect(parse({ extra: 1 })).toBe(false);
    for (const key of Object.keys(validCfg.target)) {
      const rest: Record<string, string> = { ...validCfg.target };
      delete rest[key];
      expect(parse({ target: rest })).toBe(false);
    }
    expect(parse({ target: { ...validCfg.target, itemLabel: 'x'.repeat(201) } })).toBe(false);
    expect(parse({ target: { ...validCfg.target, buId: 'x'.repeat(101) } })).toBe(false);
    expect(parse({ target: { ...validCfg.target, locationLabel: 'a\nb' } })).toBe(false);
    expect(parse({ target: { ...validCfg.target, extra: 'x' } })).toBe(false);
  });

  test('multiStart tidak menerima kredensial (kredensial dasar dibaca proses utama dari paket)', () => {
    expect(
      BRIDGE_ARGS.multiStart.safeParse([{ ...validCfg, base: { username: 'u', password: 'p' } }])
        .success,
    ).toBe(false);
    expect(BRIDGE_ARGS.multiStart.safeParse([{ ...validCfg, password: 'p' }]).success).toBe(false);
    // Boleh tidaknya paralel ditentukan proses utama dari katalog, tak dapat dikirim renderer.
    expect(BRIDGE_ARGS.multiStart.safeParse([{ ...validCfg, parallel: true }]).success).toBe(false);
  });

  test('argumen MAC: dinormalisasi; bukan MAC, kepanjangan, atau berlebih ditolak', () => {
    for (const name of ['multiInjectDevice', 'multiCancelDevice', 'multiOpenWeb'] as const) {
      const ok = args(name).safeParse(['aa-bb-cc-dd-ee-ff']);
      expect(ok.success).toBe(true);
      expect(ok.data).toEqual(['AA:BB:CC:DD:EE:FF']);
      for (const bad of [
        '',
        'xyz',
        'AA:BB:CC:DD:EE',
        'AA:BB:CC:DD:EE:FF:00',
        'A'.repeat(40),
        123,
      ]) {
        expect(args(name).safeParse([bad]).success).toBe(false);
      }
      expect(args(name).safeParse(['AA:BB:CC:DD:EE:FF', 'x']).success).toBe(false);
      expect(args(name).safeParse([]).success).toBe(false);
    }
  });

  test('multiSetConcurrency: bilangan bulat 1..32', () => {
    expect(BRIDGE_ARGS.multiSetConcurrency.safeParse([1]).success).toBe(true);
    expect(BRIDGE_ARGS.multiSetConcurrency.safeParse([32]).success).toBe(true);
    for (const bad of [0, 33, 1.5, '4', null]) {
      expect(BRIDGE_ARGS.multiSetConcurrency.safeParse([bad]).success).toBe(false);
    }
  });

  test('multiSetAutoInject: boolean saja', () => {
    expect(BRIDGE_ARGS.multiSetAutoInject.safeParse([true]).success).toBe(true);
    expect(BRIDGE_ARGS.multiSetAutoInject.safeParse([false]).success).toBe(true);
    expect(BRIDGE_ARGS.multiSetAutoInject.safeParse(['true']).success).toBe(false);
    expect(BRIDGE_ARGS.multiSetAutoInject.safeParse([]).success).toBe(false);
  });

  test('multiAddCredential: satu-satunya skema multi yang memuat password; username dan sandi wajib terisi dan dibatasi', () => {
    const cred = { username: 'admin', password: 's3cret' };
    expect(BRIDGE_ARGS.multiAddCredential.safeParse([cred]).success).toBe(true);
    expect(BRIDGE_ARGS.multiAddCredential.safeParse([{ ...cred, password: '' }]).success).toBe(
      false,
    );
    expect(BRIDGE_ARGS.multiAddCredential.safeParse([{ ...cred, username: '' }]).success).toBe(
      false,
    );
    expect(
      BRIDGE_ARGS.multiAddCredential.safeParse([{ ...cred, username: 'u'.repeat(129) }]).success,
    ).toBe(false);
    expect(
      BRIDGE_ARGS.multiAddCredential.safeParse([{ ...cred, password: 'p'.repeat(257) }]).success,
    ).toBe(false);
    expect(BRIDGE_ARGS.multiAddCredential.safeParse([{ ...cred, password: 'a\nb' }]).success).toBe(
      false,
    );
    expect(BRIDGE_ARGS.multiAddCredential.safeParse([{ ...cred, extra: 1 }]).success).toBe(false);
    // Skema multi lain tidak menerima objek ber-`password` (apa pun bentuk argumennya).
    const withPassword = { username: 'u', password: 'p' };
    for (const key of multiKeys) {
      if (key === 'multiAddCredential') continue;
      const schema = BRIDGE_ARGS[key as keyof typeof BRIDGE_ARGS];
      expect(schema.safeParse([withPassword]).success).toBe(false);
      expect(schema.safeParse([{ ...validCfg, password: 'p' }]).success).toBe(false);
    }
  });

  test('multiSetBlocked: alasan 1..200 karakter atau null', () => {
    expect(BRIDGE_ARGS.multiSetBlocked.safeParse([null]).success).toBe(true);
    expect(BRIDGE_ARGS.multiSetBlocked.safeParse(['Draft penuh']).success).toBe(true);
    expect(BRIDGE_ARGS.multiSetBlocked.safeParse(['x'.repeat(200)]).success).toBe(true);
    expect(BRIDGE_ARGS.multiSetBlocked.safeParse(['x'.repeat(201)]).success).toBe(false);
    expect(BRIDGE_ARGS.multiSetBlocked.safeParse(['']).success).toBe(false);
    expect(BRIDGE_ARGS.multiSetBlocked.safeParse(['a\nb']).success).toBe(false);
    expect(BRIDGE_ARGS.multiSetBlocked.safeParse([undefined]).success).toBe(false);
    expect(BRIDGE_ARGS.multiSetBlocked.safeParse([]).success).toBe(false);
  });

  test('multiSetRegistered: daftar serial, maks. DRAFT_MAX_ROWS entri, tiap entri serial sah', () => {
    expect(BRIDGE_ARGS.multiSetRegistered.safeParse([[]]).success).toBe(true);
    expect(BRIDGE_ARGS.multiSetRegistered.safeParse([['AB12', 'CD34']]).success).toBe(true);
    const many = (n: number) => Array.from({ length: n }, (_, i) => `S${i}`);
    expect(BRIDGE_ARGS.multiSetRegistered.safeParse([many(DRAFT_MAX_ROWS)]).success).toBe(true);
    expect(BRIDGE_ARGS.multiSetRegistered.safeParse([many(DRAFT_MAX_ROWS + 1)]).success).toBe(
      false,
    );
    expect(BRIDGE_ARGS.multiSetRegistered.safeParse([['']]).success).toBe(false);
    expect(BRIDGE_ARGS.multiSetRegistered.safeParse([['a'.repeat(65)]]).success).toBe(false);
    expect(BRIDGE_ARGS.multiSetRegistered.safeParse([[1]]).success).toBe(false);
    expect(BRIDGE_ARGS.multiSetRegistered.safeParse(['AB12']).success).toBe(false);
  });

  test('multiAckInjected: daftar id, maks. 500', () => {
    expect(BRIDGE_ARGS.multiAckInjected.safeParse([[]]).success).toBe(true);
    expect(
      BRIDGE_ARGS.multiAckInjected.safeParse([['3f2b8c1e-5a4d-4e6f-9a1b-0c2d3e4f5a6b']]).success,
    ).toBe(true);
    const ids = (n: number) => Array.from({ length: n }, (_, i) => `id-${i}`);
    expect(BRIDGE_ARGS.multiAckInjected.safeParse([ids(500)]).success).toBe(true);
    expect(BRIDGE_ARGS.multiAckInjected.safeParse([ids(501)]).success).toBe(false);
    expect(BRIDGE_ARGS.multiAckInjected.safeParse([['a b']]).success).toBe(false);
    expect(BRIDGE_ARGS.multiAckInjected.safeParse([['../x']]).success).toBe(false);
    expect(BRIDGE_ARGS.multiAckInjected.safeParse([['']]).success).toBe(false);
  });
});

describe('kanal app (jembatan v10)', () => {
  test('tiga kanal terdaftar dan tanpa argumen (argumen berlebih ditolak)', () => {
    expect(BRIDGE_CHANNELS.appVersion).toBe('qc:app:version');
    expect(BRIDGE_CHANNELS.appUpdate).toBe('qc:app:update');
    expect(BRIDGE_CHANNELS.appOpenDownloads).toBe('qc:app:openDownloads');
    expect(BRIDGE_CHANNELS.appCheck).toBe('qc:app:check');
    expect(BRIDGE_ARGS.appUpdate.safeParse(['1.2.3']).success).toBe(true);
    expect(BRIDGE_ARGS.appUpdate.safeParse(['x'.repeat(65)]).success).toBe(false);
    for (const key of ['appVersion', 'appOpenDownloads', 'appCheck'] as const) {
      expect(BRIDGE_ARGS[key].safeParse([]).success).toBe(true);
      expect(BRIDGE_ARGS[key].safeParse(['C:\rahasia']).success).toBe(false);
    }
  });
  test('UI_MIN_BRIDGE_VERSION = 12 (v10 app.* tetap dilindungi pemeriksaan versi di web)', () => {
    expect(UI_MIN_BRIDGE_VERSION).toBe(12);
  });
});

describe('kanal bundle (jembatan v12)', () => {
  test('bundleSync menerima tepat satu opsi force', () => {
    for (const force of [true, false]) {
      expect(BRIDGE_ARGS.bundleSync.safeParse([{ force }]).success).toBe(true);
    }
    for (const args of [[], [undefined], [{}], [{ force: 1 }], [{ force: true, lain: 1 }]]) {
      expect(BRIDGE_ARGS.bundleSync.safeParse(args).success).toBe(false);
    }
  });

  test('tiga kanal baru terdaftar; get dan status tanpa argumen; package.* dan multiPrepareBridge sudah tidak ada', () => {
    expect(BRIDGE_CHANNELS.bundleGet).toBe('qc:bundle:get');
    expect(BRIDGE_CHANNELS.bundleSync).toBe('qc:bundle:sync');
    expect(BRIDGE_CHANNELS.bundleStatus).toBe('qc:bundle:status');
    expect(BUNDLE_CHANGE_EVENT).toBe('qc:bundle:changed');
    for (const key of ['bundleGet', 'bundleApply', 'bundleStatus'] as const) {
      expect(BRIDGE_ARGS[key].safeParse([]).success).toBe(true);
      expect(BRIDGE_ARGS[key].safeParse(['C:\rahasia']).success).toBe(false);
    }
    const keys = Object.keys(BRIDGE_CHANNELS);
    for (const gone of ['packageLoad', 'packageChooseDir', 'multiPrepareBridge']) {
      expect(keys).not.toContain(gone);
      expect(gone in BRIDGE_ARGS).toBe(false);
    }
  });
});

describe('kanal network (jembatan v14)', () => {
  const keys = [
    'networkStatus',
    'networkCheck',
    'networkApply',
    'networkSetAdapter',
    'networkBypass',
  ] as const;

  test('lima kanal qc:network:*, unik, dengan skema argumen; peristiwa qc:network:changed', () => {
    for (const key of keys) {
      expect(BRIDGE_CHANNELS[key]).toMatch(/^qc:network:[A-Za-z]+$/);
      expect(key in BRIDGE_ARGS).toBe(true);
    }
    expect(NETWORK_CHANGE_EVENT).toBe('qc:network:changed');
    expect(Object.keys(BRIDGE_CHANNELS).filter((k) => k.startsWith('network'))).toHaveLength(5);
  });

  test('status, check, apply, dan bypass tanpa argumen; argumen berlebih ditolak', () => {
    for (const key of ['networkStatus', 'networkCheck', 'networkBypass'] as const) {
      expect(BRIDGE_ARGS[key].safeParse([]).success).toBe(true);
      expect(BRIDGE_ARGS[key].safeParse(['x']).success).toBe(false);
      expect(BRIDGE_ARGS[key].safeParse([{ ip: '1.2.3.4' }]).success).toBe(false);
    }
  });

  test('networkApply membawa SATU objek ketat {fix, adapterMac, computerIp} yang dikonfirmasi operator (keputusan 36)', () => {
    const ok = {
      fix: 'disable-dhcp',
      adapterMac: 'AA-BB-CC-00-00-01',
      computerIp: '10.3.1.50',
      prefixLength: 24,
    };
    const parse = (...args: unknown[]) => BRIDGE_ARGS.networkApply.safeParse(args).success;
    expect(parse(ok)).toBe(true);
    for (const fix of ['add', 'fix-prefix', 'disable-dhcp'])
      expect(parse({ ...ok, fix })).toBe(true);
    // Tanpa argumen, string polos (bentuk lama), atau argumen berlebih.
    expect(parse()).toBe(false);
    expect(parse('add')).toBe(false);
    expect(parse(ok, ok)).toBe(false);
    expect(parse(ok, 'x')).toBe(false);
    // Objek tak lengkap atau berlebih.
    for (const key of ['fix', 'adapterMac', 'computerIp', 'prefixLength']) {
      const rest: Record<string, unknown> = { ...ok };
      delete rest[key];
      expect(parse(rest)).toBe(false);
    }
    expect(parse({ ...ok, lain: 1 })).toBe(false);
    expect(parse({ ...ok, mode: 'dhcp-add' })).toBe(false);
    // Nilai tak sah.
    for (const fix of ['', 'dhcp-add', 'ADD', null, 1]) expect(parse({ ...ok, fix })).toBe(false);
    for (const adapterMac of [
      'aa-bb-cc-00-00-01',
      'AA:BB:CC:00:00:01',
      'zz',
      '',
      null,
      "AA-BB-CC-00-00-0'",
    ]) {
      expect(parse({ ...ok, adapterMac })).toBe(false);
    }
    // Keputusan 37: prefixLength bilangan bulat 1-32.
    for (const prefixLength of [1, 8, 16, 24, 32])
      expect(parse({ ...ok, prefixLength })).toBe(true);
    for (const prefixLength of [0, 33, -1, 24.5, '24', null, undefined, Number.NaN, {}]) {
      expect(parse({ ...ok, prefixLength })).toBe(false);
    }
    for (const computerIp of ['10.3.1', '10.3.1.50; calc', 'host.local', '', '01.2.3.4', null]) {
      expect(parse({ ...ok, computerIp })).toBe(false);
    }
  });

  test('networkSetAdapter menerima MAC bentuk Windows atau null dan menolak sisanya', () => {
    const parse = (v: unknown) => BRIDGE_ARGS.networkSetAdapter.safeParse([v]).success;
    expect(parse('AA-BB-CC-00-00-01')).toBe(true);
    expect(parse(null)).toBe(true);
    for (const bad of [
      'aa-bb-cc-00-00-01',
      'AA:BB:CC:00:00:01',
      'AA-BB-CC-00-00',
      'ZZ-BB-CC-00-00-01',
      '',
      'AA-BB-CC-00-00-01; calc',
      42,
      undefined,
      {},
    ]) {
      expect(parse(bad)).toBe(false);
    }
    expect(BRIDGE_ARGS.networkSetAdapter.safeParse([]).success).toBe(false);
    expect(BRIDGE_ARGS.networkSetAdapter.safeParse(['AA-BB-CC-00-00-01', 1]).success).toBe(false);
  });
});

describe('kanal router (jembatan v15)', () => {
  test('dua kanal qc:router:*, unik; peristiwa qc:router:changed; UI_MIN_BRIDGE_VERSION tetap 12', () => {
    expect(BRIDGE_CHANNELS.routerStatus).toBe('qc:router:status');
    expect(BRIDGE_CHANNELS.routerCheck).toBe('qc:router:check');
    expect(ROUTER_CHANGE_EVENT).toBe('qc:router:changed');
    // `routerSync*` (jembatan v18), `routerRotation*` (v19), dan `routerMode*` (v23)
    // sengaja dikecualikan: prefiksnya "router" juga, tetapi kanalnya beda grup ("routersync"/"routerrotation",
    // bukan "router").
    expect(
      Object.keys(BRIDGE_CHANNELS).filter(
        (k) =>
          k.startsWith('router') &&
          !k.startsWith('routerSync') &&
          !k.startsWith('routerRotation') &&
          !k.startsWith('routerMode') &&
          !k.startsWith('routerPort') &&
          !k.startsWith('routerSetup'),
      ),
    ).toHaveLength(2);
    expect(UI_MIN_BRIDGE_VERSION).toBe(12);
  });

  test('status dan check tanpa argumen; argumen berlebih ditolak', () => {
    for (const key of ['routerStatus', 'routerCheck'] as const) {
      expect(BRIDGE_ARGS[key].safeParse([]).success).toBe(true);
      expect(BRIDGE_ARGS[key].safeParse(['x']).success).toBe(false);
      expect(BRIDGE_ARGS[key].safeParse([{ password: 'x' }]).success).toBe(false);
    }
  });
});

describe('kanal penampil web perangkat (jembatan v16)', () => {
  const CHANNELS = {
    deviceWebOpen: 'qc:deviceweb:open',
    deviceWebReload: 'qc:deviceweb:reload',
    deviceWebClose: 'qc:deviceweb:close',
    deviceWebSetBounds: 'qc:deviceweb:setBounds',
    deviceWebSetVisible: 'qc:deviceweb:setVisible',
    deviceWebOpenExternal: 'qc:deviceweb:openExternal',
    deviceWebStatus: 'qc:deviceweb:status',
  } as const;

  test('tujuh kanal qc:deviceweb:* (v28 menambah openExternal), peristiwa qc:deviceweb:changed, UI_MIN_BRIDGE_VERSION tetap 12', () => {
    for (const [key, name] of Object.entries(CHANNELS)) {
      expect(BRIDGE_CHANNELS[key as keyof typeof CHANNELS]).toBe(name);
    }
    expect(Object.keys(BRIDGE_CHANNELS).filter((k) => k.startsWith('deviceWeb'))).toHaveLength(7);
    expect(DEVICE_WEB_CHANGE_EVENT).toBe('qc:deviceweb:changed');
    expect(UI_MIN_BRIDGE_VERSION).toBe(12);
  });

  test('open menerima merk tunggal atau MAC; target tanpa kind, kind tak dikenal, MAC buruk, brandId kosong ditolak', () => {
    const ok = (target: unknown) => BRIDGE_ARGS.deviceWebOpen.safeParse([target]).success;
    expect(ok({ kind: 'single', brandId: 'brand-1' })).toBe(true);
    expect(ok({ kind: 'multi', mac: 'aa:bb:cc:dd:ee:01' })).toBe(true);
    expect(ok({ brandId: 'brand-1' })).toBe(false);
    expect(ok({ kind: 'url', url: 'https://x/' })).toBe(false);
    expect(ok({ kind: 'multi', mac: 'tidak-sah' })).toBe(false);
    expect(ok({ kind: 'single', brandId: '' })).toBe(false);
    expect(ok({ kind: 'single', brandId: 'a'.repeat(101) })).toBe(false);
    expect(ok({ kind: 'single', brandId: 'x\u0000y' })).toBe(false);
    // Renderer tak pernah mengirim URL atau IP: bidang tambahan ditolak.
    expect(ok({ kind: 'single', brandId: 'b', url: 'https://evil/' })).toBe(false);
    expect(ok({ kind: 'single', brandId: 'b', ip: '8.8.8.8' })).toBe(false);
    expect(ok({ kind: 'multi', mac: 'aa:bb:cc:dd:ee:01', ip: '8.8.8.8' })).toBe(false);
    expect(BRIDGE_ARGS.deviceWebOpen.safeParse([]).success).toBe(false);
    expect(
      BRIDGE_ARGS.deviceWebOpen.safeParse([{ kind: 'single', brandId: 'b' }, 'x']).success,
    ).toBe(false);
  });

  test('MAC multi dinormalkan huruf besar', () => {
    const parsed = BRIDGE_ARGS.deviceWebOpen.parse([{ kind: 'multi', mac: 'aa-bb-cc-dd-ee-01' }]);
    expect(parsed[0]).toEqual({ kind: 'multi', mac: 'AA:BB:CC:DD:EE:01' });
  });

  test('setBounds: x dan y bilangan bulat -20000..20000, lebar dan tinggi 0..20000, empat bidang persis', () => {
    const ok = (rect: unknown) => BRIDGE_ARGS.deviceWebSetBounds.safeParse([rect]).success;
    expect(ok({ x: 0, y: 0, width: 800, height: 600 })).toBe(true);
    expect(ok({ x: 20000, y: 20000, width: 20000, height: 20000 })).toBe(true);
    expect(ok({ x: 1.5, y: 0, width: 800, height: 600 })).toBe(false);
    // Posisi negatif sah (badan penampil tergulir di atas tepi jendela); proses utama yang menjepit.
    expect(ok({ x: -1, y: -250, width: 800, height: 600 })).toBe(true);
    expect(ok({ x: -20000, y: -20000, width: 0, height: 0 })).toBe(true);
    expect(ok({ x: -20001, y: 0, width: 800, height: 600 })).toBe(false);
    expect(ok({ x: 0, y: 20001, width: 800, height: 600 })).toBe(false);
    // Ukuran tak boleh negatif.
    expect(ok({ x: 0, y: 0, width: -1, height: 600 })).toBe(false);
    expect(ok({ x: 0, y: 0, width: 800, height: -5 })).toBe(false);
    expect(ok({ x: 0, y: 0, width: 20001, height: 600 })).toBe(false);
    expect(ok({ x: 0, y: 0, width: Number.NaN, height: 600 })).toBe(false);
    expect(ok({ x: 0, y: 0, width: Number.POSITIVE_INFINITY, height: 600 })).toBe(false);
    expect(ok({ x: 0, y: 0, width: 800 })).toBe(false);
    expect(ok({ x: 0, y: 0, width: 800, height: 600, extra: 1 })).toBe(false);
    expect(ok({ x: '0', y: 0, width: 800, height: 600 })).toBe(false);
  });

  test('setVisible tuple boolean; reload, close, status tanpa argumen', () => {
    expect(BRIDGE_ARGS.deviceWebSetVisible.safeParse([true]).success).toBe(true);
    expect(BRIDGE_ARGS.deviceWebSetVisible.safeParse(['true']).success).toBe(false);
    expect(BRIDGE_ARGS.deviceWebSetVisible.safeParse([]).success).toBe(false);
    for (const key of ['deviceWebReload', 'deviceWebClose', 'deviceWebStatus'] as const) {
      expect(BRIDGE_ARGS[key].safeParse([]).success).toBe(true);
      expect(BRIDGE_ARGS[key].safeParse(['x']).success).toBe(false);
    }
  });
});

describe('kanal credentials (jembatan v17)', () => {
  test('tujuh kanal qc:credentials:* (v26 menambah tryDevice, v32 menambah addScan), peristiwa qc:credentials:changed, UI_MIN_BRIDGE_VERSION tetap 12', () => {
    expect(BRIDGE_VERSION).toBe(33);
    expect(OCR_LINK_BRIDGE_VERSION).toBe(33);
    expect(OCR_BRIDGE_VERSION).toBe(32);
    expect(CREDENTIALS_BRIDGE_VERSION).toBe(17);
    expect(BRIDGE_CHANNELS.credentialAdd).toBe('qc:credentials:add');
    expect(BRIDGE_CHANNELS.credentialAddScan).toBe('qc:credentials:addScan');
    expect(BRIDGE_CHANNELS.credentialStatus).toBe('qc:credentials:status');
    expect(BRIDGE_CHANNELS.credentialList).toBe('qc:credentials:list');
    expect(BRIDGE_CHANNELS.credentialUpdate).toBe('qc:credentials:update');
    expect(BRIDGE_CHANNELS.credentialRemove).toBe('qc:credentials:remove');
    expect(Object.keys(BRIDGE_CHANNELS).filter((k) => k.startsWith('credential'))).toHaveLength(7);
    expect(CREDENTIALS_CHANGE_EVENT).toBe('qc:credentials:changed');
    expect(UI_MIN_BRIDGE_VERSION).toBe(12);
  });

  test('credentialAddScan: ketat, terpisah dari credentialAdd, validasi seen/charset/source', () => {
    const valid = {
      username: 'admin',
      password: 'A01',
      seen: ['AO1'],
      charset: 'upper',
      source: 'ocr-computer',
    };
    const ok = (entry: unknown) => BRIDGE_ARGS.credentialAddScan.safeParse([entry]).success;
    expect(ok(valid)).toBe(true);
    expect(ok({ ...valid, seen: [] })).toBe(true);
    expect(ok({ ...valid, charset: 'mixed' })).toBe(true);
    expect(ok({ ...valid, extra: 1 })).toBe(false);
    expect(ok({ ...valid, password: '' })).toBe(false);
    expect(ok({ ...valid, password: 'a'.repeat(257) })).toBe(false);
    expect(ok({ ...valid, seen: Array.from({ length: 11 }, (_, i) => `p${i}`) })).toBe(false);
    expect(ok({ ...valid, seen: [''] })).toBe(false);
    expect(ok({ ...valid, seen: ['a\nb'] })).toBe(false);
    expect(ok({ ...valid, charset: 'lower' })).toBe(false);
    expect(ok({ ...valid, source: 'ocr-phone' })).toBe(true);
    expect(ok({ ...valid, source: 'manual' })).toBe(false);
    expect(ok({ ...valid, source: 'lain' })).toBe(false);
    expect(BRIDGE_ARGS.ocrLinkIdentity.safeParse([]).success).toBe(true);
    expect(BRIDGE_ARGS.ocrLinkIdentity.safeParse(['x']).success).toBe(false);
    expect(BRIDGE_ARGS.ocrLinkRotate.safeParse([]).success).toBe(true);
    expect(BRIDGE_ARGS.ocrLinkRotate.safeParse(['x']).success).toBe(false);
    expect(BRIDGE_ARGS.credentialAddScan.safeParse([]).success).toBe(false);
    expect(BRIDGE_ARGS.credentialAddScan.safeParse([valid, 'lebih']).success).toBe(false);
    // credentialAdd lama tetap menolak field scan
    expect(BRIDGE_ARGS.credentialAdd.safeParse([valid]).success).toBe(false);
  });

  test('attemptSession pada DeviceRequestSchema dan InjectRequestSchema wajib UUID bila ada', () => {
    const uuid = '11111111-2222-4333-8444-555555555555';
    const device = { brand: 'ubiquiti', host: '10.0.0.2' };
    expect(DeviceRequestSchema.safeParse({ ...device, attemptSession: uuid }).success).toBe(true);
    expect(DeviceRequestSchema.safeParse({ ...device, attemptSession: 'bukan-uuid' }).success).toBe(
      false,
    );
    const inject = {
      id: 'run-1',
      brand: 'ubiquiti',
      firmwareCode: 'AC',
      target: { ip: '10.0.0.2' },
    };
    expect(InjectRequestSchema.safeParse({ ...inject, attemptSession: uuid }).success).toBe(true);
    expect(InjectRequestSchema.safeParse({ ...inject, attemptSession: 'bukan-uuid' }).success).toBe(
      false,
    );
  });

  test('credentialList, credentialRemove tanpa/dengan id; credentialUpdate (Task 15)', () => {
    expect(BRIDGE_ARGS.credentialList.safeParse([]).success).toBe(true);
    expect(BRIDGE_ARGS.credentialList.safeParse(['x']).success).toBe(false);
    expect(BRIDGE_ARGS.credentialRemove.safeParse([1]).success).toBe(true);
    expect(BRIDGE_ARGS.credentialRemove.safeParse([0]).success).toBe(false);
    expect(BRIDGE_ARGS.credentialRemove.safeParse([-1]).success).toBe(false);
    expect(BRIDGE_ARGS.credentialRemove.safeParse([1.5]).success).toBe(false);
    expect(BRIDGE_ARGS.credentialRemove.safeParse([]).success).toBe(false);
    // Batas sama dengan credentialAdd/MultiCredentialSchema: username <=128 tanpa karakter kontrol, password <=256.
    const okUpdate = (entry: unknown) => BRIDGE_ARGS.credentialUpdate.safeParse([entry]).success;
    expect(okUpdate({ id: 1, username: 'admin', password: 'Rahasia' })).toBe(true);
    expect(okUpdate({ id: 0, username: 'admin', password: 'x' })).toBe(false);
    expect(okUpdate({ id: 1, username: '', password: 'x' })).toBe(false);
    expect(okUpdate({ id: 1, username: 'admin', password: '' })).toBe(false);
    expect(okUpdate({ id: 1, username: 'u'.repeat(129), password: 'x' })).toBe(false);
    expect(okUpdate({ id: 1, username: 'admin', password: 'p'.repeat(257) })).toBe(false);
    expect(okUpdate({ id: 1, username: 'admin', password: 'a\nb' })).toBe(false);
    expect(okUpdate({ id: 1, username: 'admin', password: 'x', extra: 1 })).toBe(false);
    expect(okUpdate({ username: 'admin', password: 'x' })).toBe(false);
  });

  test('credentialAdd: skema yang sama dengan multi.addCredential (keduanya wajib terisi, 128/256, tanpa karakter kontrol)', () => {
    const ok = (cred: unknown) => BRIDGE_ARGS.credentialAdd.safeParse([cred]).success;
    expect(ok({ username: 'admin', password: 'Rahasia' })).toBe(true);
    expect(ok({ username: 'admin', password: '' })).toBe(false);
    expect(ok({ username: '', password: 'x' })).toBe(false);
    expect(ok({ username: 'u'.repeat(129), password: 'x' })).toBe(false);
    expect(ok({ username: 'admin', password: 'p'.repeat(257) })).toBe(false);
    expect(ok({ username: 'admin', password: 'a\nb' })).toBe(false);
    expect(ok({ username: 'admin', password: 'x', extra: 1 })).toBe(false);
    expect(BRIDGE_ARGS.credentialAdd.safeParse([]).success).toBe(false);
  });

  test('credentialStatus tanpa argumen', () => {
    expect(BRIDGE_ARGS.credentialStatus.safeParse([]).success).toBe(true);
    expect(BRIDGE_ARGS.credentialStatus.safeParse(['x']).success).toBe(false);
  });

  test('device.readInfo dan inject.run boleh tanpa kredensial, tetapi tak boleh setengah dan batas lama tetap berlaku', () => {
    const device = { brand: 'ubiquiti', host: '10.0.0.2' };
    expect(DeviceRequestSchema.safeParse(device).success).toBe(true);
    expect(
      DeviceRequestSchema.safeParse({ ...device, username: 'ubnt', password: 'ubnt' }).success,
    ).toBe(true);
    expect(DeviceRequestSchema.safeParse({ ...device, username: 'ubnt' }).success).toBe(false);
    expect(DeviceRequestSchema.safeParse({ ...device, password: 'ubnt' }).success).toBe(false);
    expect(
      DeviceRequestSchema.safeParse({ ...device, username: 'u'.repeat(129), password: 'x' })
        .success,
    ).toBe(false);
    expect(
      DeviceRequestSchema.safeParse({ ...device, username: 'ubnt', password: 'a\nb' }).success,
    ).toBe(false);
    const inject = {
      id: 'run-1',
      brand: 'ubiquiti',
      firmwareCode: 'AC',
      target: { ip: '10.0.0.2' },
    };
    expect(InjectRequestSchema.safeParse(inject).success).toBe(true);
    expect(
      InjectRequestSchema.safeParse({ ...inject, target: { ip: '10.0.0.2', password: 'x' } })
        .success,
    ).toBe(false);
    expect(
      InjectRequestSchema.safeParse({
        ...inject,
        target: { ip: '10.0.0.2', username: 'u'.repeat(129), password: 'x' },
      }).success,
    ).toBe(false);
    // Sandi kosong sah bila dikirim bersama username (Mikrotik bawaan).
    expect(
      InjectRequestSchema.safeParse({
        ...inject,
        target: { ip: '10.0.0.2', username: 'admin', password: '' },
      }).success,
    ).toBe(true);
  });
});

describe('tahap verifikasi (InjectProgressDto/InjectResult, butir 64, mode tunggal saja)', () => {
  test('stage menerima "verifying"; info opsional model/serial/country terisi mulai tahap itu', () => {
    const tanpaInfo: InjectProgressDto = {
      stage: 'verifying',
      message: 'Memverifikasi perangkat…',
    };
    expect(tanpaInfo.info).toBeUndefined();
    const denganInfo: InjectProgressDto = {
      stage: 'verifying',
      message: 'Memverifikasi perangkat…',
      info: { model: 'ERX', serial: 'SN123', country: 'ID' },
    };
    expect(denganInfo.info?.serial).toBe('SN123');
    const hasil: InjectResult = {
      ok: true,
      stage: 'completed',
      message: 'Inject selesai',
      info: denganInfo.info,
    };
    expect(hasil.info?.model).toBe('ERX');
    const gagal: InjectResult = {
      ok: false,
      stage: 'failed',
      message: 'Perangkat tidak menjawab setelah skrip berjalan',
    };
    expect(gagal.info).toBeUndefined();
  });

  test('readRouterInfo tetap mewajibkan kredensial router', () => {
    const device = { brand: 'mikrotik', host: '192.168.88.1' };
    expect(BRIDGE_ARGS.deviceReadRouterInfo.safeParse([device]).success).toBe(false);
    expect(
      BRIDGE_ARGS.deviceReadRouterInfo.safeParse([{ ...device, username: 'admin', password: '' }])
        .success,
    ).toBe(true);
  });
});

describe('routerSync (jembatan v18, langkah 3 terapkan)', () => {
  const validStep = {
    op: 'add',
    type: 'bridge',
    key: 'BridgeAll',
    payload: { name: 'BridgeAll', disabled: 'false' },
  };

  test('routerSyncReadDiff tanpa argumen; argumen berlebih ditolak', () => {
    expect(BRIDGE_ARGS.routerSyncReadDiff.safeParse([]).success).toBe(true);
    expect(BRIDGE_ARGS.routerSyncReadDiff.safeParse(['x']).success).toBe(false);
  });

  test('routerSyncBackupAndApply: larik kosong dan ApplyStep sah (termasuk sub-operasi pool) diterima', () => {
    const parse = (steps: unknown) => BRIDGE_ARGS.routerSyncBackupAndApply.safeParse([steps]);
    expect(parse([]).success).toBe(true);
    expect(parse([validStep]).success).toBe(true);
    expect(
      parse([
        {
          op: 'update',
          type: 'dhcpServer',
          key: 'wifi',
          actualId: '*3C',
          payload: { 'lease-time': '1d', 'address-pool': 'cl-wifi-pool' },
          expectedActual: { 'lease-time': '12h', 'address-pool': 'cl-wifi-pool' },
          pool: {
            name: 'cl-wifi-pool',
            ranges: '10.0.0.10-10.0.0.100',
            expectedActual: { ranges: '10.0.0.10-10.0.0.90' },
          },
        },
        {
          op: 'remove',
          type: 'pool',
          key: 'pool-yatim',
          actualId: '*18',
          payload: {},
          expectedActual: { name: 'pool-yatim', ranges: '10.0.0.1-10.0.0.9' },
        },
      ]).success,
    ).toBe(true);
    // `ranges` kosong (belum terhitung) tetap bentuk sah secara skema -- `writePool` yang menolaknya saat eksekusi.
    expect(parse([{ ...validStep, pool: { name: 'cl-x-pool', ranges: '' } }]).success).toBe(true);
  });

  test('routerSyncBackupAndApply: field tak dikenal, op/type tak dikenal, actualId tak sah, karakter kontrol, argumen berlebih ditolak', () => {
    const parse = (patch: Record<string, unknown>) =>
      BRIDGE_ARGS.routerSyncBackupAndApply.safeParse([[{ ...validStep, ...patch }]]).success;
    expect(parse({})).toBe(true);
    expect(parse({ op: 'delete' })).toBe(false);
    expect(parse({ type: 'vlan' })).toBe(false);
    expect(parse({ key: '' })).toBe(false);
    expect(parse({ actualId: 'tidak-opak' })).toBe(false);
    expect(parse({ actualId: '*1' })).toBe(true);
    expect(parse({ extra: 1 })).toBe(false);
    expect(parse({ payload: { nama: 'a\nb' } })).toBe(false);
    expect(parse({ payload: { nama: 1 } })).toBe(false);
    expect(parse({ pool: { name: 'p', ranges: '1-2', extra: 1 } })).toBe(false);
    expect(BRIDGE_ARGS.routerSyncBackupAndApply.safeParse([[validStep], 'x']).success).toBe(false);
    expect(BRIDGE_ARGS.routerSyncBackupAndApply.safeParse([]).success).toBe(false);
  });

  test('routerSyncBackupAndApply: jumlah field payload dan jumlah langkah dibatasi', () => {
    const manyFields: Record<string, string> = {};
    for (let i = 0; i < 21; i++) manyFields[`f${i}`] = 'x';
    expect(
      BRIDGE_ARGS.routerSyncBackupAndApply.safeParse([[{ ...validStep, payload: manyFields }]])
        .success,
    ).toBe(false);
    const manySteps = Array.from({ length: 501 }, (_, i) => ({ ...validStep, key: `b${i}` }));
    expect(BRIDGE_ARGS.routerSyncBackupAndApply.safeParse([manySteps]).success).toBe(false);
  });

  test('qc:routersync:* unik, pola kanal benar; peristiwa progres; UI_MIN_BRIDGE_VERSION tetap 12', () => {
    expect(BRIDGE_CHANNELS.routerSyncReadDiff).toBe('qc:routersync:readDiff');
    expect(BRIDGE_CHANNELS.routerSyncBackupAndApply).toBe('qc:routersync:backupAndApply');
    expect(ROUTER_SYNC_PROGRESS_EVENT).toBe('qc:routersync:progress');
    expect(ROUTER_SYNC_BRIDGE_VERSION).toBe(18);
    expect(UI_MIN_BRIDGE_VERSION).toBe(12);
  });
});

describe('BRIDGE_ARGS.routerRotation* (fase 6 potongan)', () => {
  test('routerRotationSwitchTo menolak nama interface dengan karakter tak sah', () => {
    expect(() => BRIDGE_ARGS.routerRotationSwitchTo.parse(['brand-1', 'ether3; DROP'])).toThrow();
  });

  test('routerRotationSwitchTo menerima nama interface sah dan brandId sah', () => {
    expect(BRIDGE_ARGS.routerRotationSwitchTo.parse(['brand-1', 'ether3'])).toEqual([
      'brand-1',
      'ether3',
    ]);
  });

  test('routerRotationSwitchTo menolak brandId lebih dari BRAND_ID_MAX karakter', () => {
    expect(() => BRIDGE_ARGS.routerRotationSwitchTo.parse(['x'.repeat(101), 'ether3'])).toThrow();
  });

  test('routerRotationSetCandidates menolak daftar lebih dari batas wajar', () => {
    const tooMany = Array.from({ length: 65 }, (_, i) => `ether${i}`);
    expect(() => BRIDGE_ARGS.routerRotationSetCandidates.parse(['brand-1', tooMany])).toThrow();
  });

  test('routerRotationSetCandidates menerima daftar di dalam batas', () => {
    const ok = Array.from({ length: 64 }, (_, i) => `ether${i}`);
    expect(BRIDGE_ARGS.routerRotationSetCandidates.parse(['brand-1', ok])).toEqual(['brand-1', ok]);
  });

  test('routerRotationInterfaces/Candidates/Status: argumen berlebih ditolak (tuple ketat)', () => {
    expect(() => BRIDGE_ARGS.routerRotationInterfaces.parse(['brand-1'])).toThrow();
    expect(() => BRIDGE_ARGS.routerRotationCandidates.parse(['brand-1', 'ether3'])).toThrow();
    expect(() => BRIDGE_ARGS.routerRotationStatus.parse(['brand-1', 'ether3'])).toThrow();
  });

  test('qc:routerrotation:* unik, pola kanal benar (grup huruf kecil, sama dengan routersync)', () => {
    expect(BRIDGE_CHANNELS.routerRotationInterfaces).toBe('qc:routerrotation:interfaces');
    expect(BRIDGE_CHANNELS.routerRotationCandidates).toBe('qc:routerrotation:candidates');
    expect(BRIDGE_CHANNELS.routerRotationSetCandidates).toBe('qc:routerrotation:setCandidates');
    expect(BRIDGE_CHANNELS.routerRotationSwitchTo).toBe('qc:routerrotation:switchTo');
    expect(BRIDGE_CHANNELS.routerRotationStatus).toBe('qc:routerrotation:status');
  });
});
