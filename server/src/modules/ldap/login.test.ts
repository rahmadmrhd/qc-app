import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { newId } from '@server/core/id';
import {
  insertBusinessUnitStmt,
  insertLocationStmt,
  insertRoleStmt,
  insertUserStmt,
  loadAccessTables,
  type UserRecord,
} from '@server/modules/access/repo';
import { createFakeLdap, type FakeLdap, type FakeLdapEntry } from '@server-test/fake-ldap';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import type { PartialPermissionMap } from '@shared/permissions';
import type { LdapPolicy } from './config';
import { clearLoginAttempts } from './limits';
import { loginWithLdap } from './login';
import { findLinkByEmail, insertLinkStmt, insertRuleStmt, listLinks } from './repo';

const NOW = '2026-01-15T03:00:00.000Z';
const QC_GROUP = 'cn=qc-inspector,ou=groups,dc=uji';
const WH_GROUP = 'cn=gudang,ou=groups,dc=uji';
const stamp = { createdAt: NOW, updatedAt: NOW, updatedBy: 'admin@gmail.com' };
const alive = { deletedAt: '', deletedBy: '' };

let env: TestEnv;
let fake: FakeLdap;
let warnings: string[];
let restoreWarn: () => void;

function person(overrides: Partial<FakeLdapEntry> = {}): FakeLdapEntry {
  return {
    dn: 'uid=aktif,ou=people,dc=uji',
    id: 'id-aktif',
    emails: ['qc.aktif@ldap-uji.test'],
    name: 'QC Aktif',
    groups: [QC_GROUP],
    password: 'rahasia-aktif',
    ...overrides,
  };
}

function newcomer(overrides: Partial<FakeLdapEntry> = {}): FakeLdapEntry {
  return person({
    dn: 'uid=baru,ou=people,dc=uji',
    id: 'id-baru',
    emails: ['baru@ldap-uji.test'],
    name: 'Karyawan Baru',
    password: 'rahasia-baru',
    ...overrides,
  });
}

const POLICY: LdapPolicy = {
  emailDomains: [],
  limitEmailIp: 5,
  limitIp: 30,
  limitEmail: 20,
  sweepHoldCount: 3,
  sweepHoldPercent: 20,
};

async function setup(entries: FakeLdapEntry[] = [person()], policy: Partial<LdapPolicy> = {}) {
  fake = createFakeLdap(entries);
  env = await createTestEnv({ LDAP: { directory: fake, policy: { ...POLICY, ...policy } } });
}

function login(name = 'qc.aktif@ldap-uji.test', password = 'rahasia-aktif', ip = '10.0.0.1') {
  return loginWithLdap(env, { login: name, password, ip });
}

async function addUser(overrides: Partial<UserRecord> = {}): Promise<UserRecord> {
  const user: UserRecord = {
    ...stamp,
    ...alive,
    id: newId(),
    email: 'qc.aktif@ldap-uji.test',
    name: 'Terdaftar',
    status: 'active',
    assignments: [],
    buAssignments: [],
    sharedAccount: false,
    ...overrides,
  };
  await insertUserStmt(env.DB, user).run();
  if (user.deletedAt !== '') {
    await env.DB.prepare('UPDATE users SET deleted_at = ?, deleted_by = ? WHERE id = ?')
      .bind(user.deletedAt, user.deletedBy, user.id)
      .run();
  }
  return user;
}

async function addRole(permissions: PartialPermissionMap): Promise<string> {
  const id = newId();
  await insertRoleStmt(env.DB, {
    ...stamp,
    ...alive,
    id,
    name: `Role ${id}`,
    description: '',
    permissions,
  }).run();
  return id;
}

async function addRule(
  groupValue: string,
  assignments: { locationId: string | null; roleIds: string[] }[],
  buAssignments: { buId: string | null; roleIds: string[] }[] = [],
): Promise<string> {
  const id = newId();
  await insertRuleStmt(env.DB, {
    ...stamp,
    id,
    groupValue,
    description: '',
    assignments,
    buAssignments,
  }).run();
  return id;
}

async function auditRows(action: string) {
  const result = await env.DB.prepare(
    'SELECT actor, target, target_id FROM audit_log WHERE action = ? ORDER BY id',
  )
    .bind(action)
    .all<{ actor: string; target: string; target_id: string }>();
  return result.results;
}

const users = async () => (await loadAccessTables(env)).users;

beforeEach(() => {
  warnings = [];
  const spy = spyOn(console, 'warn').mockImplementation((...args: unknown[]) => {
    warnings.push(args.map(String).join(' '));
  });
  restoreWarn = () => spy.mockRestore();
});

afterEach(() => {
  restoreWarn();
  // Tidak satu pun baris log memuat password uji.
  expect(warnings.filter((line) => line.includes('rahasia'))).toEqual([]);
});

describe('loginWithLdap: masuk', () => {
  test('email berhuruf besar dan berspasi pinggir masuk ke akun yang sama dan tertaut', async () => {
    await setup();
    await addUser();
    expect(await login(' QC.Aktif@LDAP-uji.test ')).toEqual({
      ok: true,
      email: 'qc.aktif@ldap-uji.test',
    });
    expect(await findLinkByEmail(env, 'qc.aktif@ldap-uji.test')).toMatchObject({
      ldapId: 'id-aktif',
      login: 'QC.Aktif@LDAP-uji.test',
      origin: 'manual',
      ruleIds: [],
    });
    expect(await users()).toHaveLength(1);
  });

  test('isian login terakhir diperbarui, tautan tetap satu', async () => {
    await setup([person({ logins: ['qc.aktif@ldap-uji.test', 'qaktif'] })]);
    await addUser();
    await login();
    env.clock.advance(60_000);
    expect((await login('qaktif')).ok).toBe(true);
    const links = await listLinks(env);
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({ login: 'qaktif', linkedAt: NOW });
    expect(links[0]?.updatedAt).not.toBe(NOW);
  });

  test('password dikirim apa adanya, termasuk spasi pinggir', async () => {
    await setup([person({ password: '  rahasia-spasi  ' })]);
    await addUser();
    expect((await login('qc.aktif@ldap-uji.test', 'rahasia-spasi')).ok).toBe(false);
    expect((await login('qc.aktif@ldap-uji.test', '  rahasia-spasi  ')).ok).toBe(true);
  });

  test('ADMIN_EMAIL tanpa baris user masuk dan tertaut', async () => {
    await setup([person({ emails: ['admin@gmail.com'] })]);
    expect(await login('admin@gmail.com')).toEqual({ ok: true, email: 'admin@gmail.com' });
    expect(await findLinkByEmail(env, 'admin@gmail.com')).toMatchObject({ origin: 'manual' });
    expect(await users()).toHaveLength(0);
  });

  test('domain yang tercantum diterima (persis, bukan akhiran)', async () => {
    await setup([person()], { emailDomains: ['ldap-uji.test'] });
    await addUser();
    expect((await login()).ok).toBe(true);
  });
});

describe('loginWithLdap: penolakan', () => {
  test('password kosong ditolak tanpa menyentuh LDAP', async () => {
    await setup();
    expect(await login('qc.aktif@ldap-uji.test', '')).toEqual({ ok: false, reason: 'invalid' });
    expect(fake.calls).toEqual([]);
  });

  test('isian kosong atau terlalu panjang ditolak tanpa menyentuh LDAP', async () => {
    await setup();
    for (const [name, password] of [
      ['   ', 'x'],
      [`${'a'.repeat(250)}@x.id`, 'x'],
      ['qc.aktif@ldap-uji.test', 'x'.repeat(257)],
    ] as const) {
      expect(await login(name, password)).toEqual({ ok: false, reason: 'invalid' });
    }
    expect(fake.calls).toEqual([]);
  });

  interface RejectedCase {
    label: string;
    entries: FakeLdapEntry[];
    name?: string;
    password?: string;
    policy?: Partial<LdapPolicy>;
  }

  // Daftar objek, bukan `test.each` berbaris tak sama panjang: Bun menganggap parameter sisa sebagai callback `done`.
  const cases: RejectedCase[] = [
    { label: 'tidak ditemukan', entries: [person()], name: 'tidak.ada@ldap-uji.test' },
    { label: 'dua hasil', entries: [person(), person({ dn: 'uid=kembar', id: 'id-kembar' })] },
    { label: 'password salah', entries: [person()], password: 'salah' },
    { label: 'tanpa email', entries: [person({ emails: [], logins: ['qc.aktif@ldap-uji.test'] })] },
    {
      label: 'email tidak sah',
      entries: [person({ emails: ['bukan-email'], logins: ['qc.aktif@ldap-uji.test'] })],
    },
    {
      label: 'dua nilai email',
      entries: [person({ emails: ['qc.aktif@ldap-uji.test', 'lain@ldap-uji.test'] })],
    },
    {
      label: 'email dipakai entri lain yang nonaktif',
      entries: [person(), person({ dn: 'uid=lama', id: 'id-lama', disabled: true })],
    },
    {
      label: 'domain di luar daftar (akhiran yang sama tidak cukup)',
      entries: [person({ emails: ['qc.aktif@jahat-ldap-uji.test'] })],
      name: 'qc.aktif@jahat-ldap-uji.test',
      policy: { emailDomains: ['ldap-uji.test'] },
    },
    { label: 'ID LDAP kosong', entries: [person({ id: '' })] },
    { label: 'ID LDAP terlalu panjang', entries: [person({ id: 'x'.repeat(256) })] },
  ];

  for (const { label, entries, name, password, policy } of cases) {
    test(`${label} → invalid, tanpa tautan atau akun`, async () => {
      await setup(entries, policy);
      await addRule(QC_GROUP, [{ locationId: null, roleIds: [await addRole({ qc: 'edit' })] }]);
      expect(await login(name, password)).toEqual({ ok: false, reason: 'invalid' });
      expect(await listLinks(env)).toEqual([]);
      expect(await users()).toEqual([]);
    });
  }

  test('email tertaut ke ID lain → invalid dan masuk Log Audit', async () => {
    await setup();
    await addUser();
    await insertLinkStmt(env.DB, {
      email: 'qc.aktif@ldap-uji.test',
      ldapId: 'id-karyawan-lama',
      login: 'qc.aktif@ldap-uji.test',
      origin: 'manual',
      ruleIds: [],
      linkedAt: NOW,
      updatedAt: NOW,
    }).run();
    expect(await login()).toEqual({ ok: false, reason: 'invalid' });
    expect(await auditRows('user.ldap_link_conflict')).toEqual([
      { actor: 'system', target: 'qc.aktif@ldap-uji.test', target_id: '' },
    ]);
    expect((await findLinkByEmail(env, 'qc.aktif@ldap-uji.test'))?.ldapId).toBe('id-karyawan-lama');
  });

  test('ID tertaut ke email lain → invalid, tanpa akun baru walau cocok aturan', async () => {
    await setup([newcomer({ id: 'id-dipakai' })]);
    await addRule(QC_GROUP, [{ locationId: null, roleIds: [await addRole({ qc: 'edit' })] }]);
    await insertLinkStmt(env.DB, {
      email: 'email.lama@ldap-uji.test',
      ldapId: 'id-dipakai',
      login: 'email.lama@ldap-uji.test',
      origin: 'rule',
      ruleIds: ['r'],
      linkedAt: NOW,
      updatedAt: NOW,
    }).run();
    expect(await login('baru@ldap-uji.test', 'rahasia-baru')).toEqual({
      ok: false,
      reason: 'invalid',
    });
    expect(await users()).toEqual([]);
    expect(await auditRows('user.ldap_link_conflict')).toHaveLength(1);
  });

  test('tautan ADMIN_EMAIL juga diperiksa', async () => {
    await setup([person({ emails: ['admin@gmail.com'] })]);
    await insertLinkStmt(env.DB, {
      email: 'admin@gmail.com',
      ldapId: 'id-lain',
      login: 'admin@gmail.com',
      origin: 'manual',
      ruleIds: [],
      linkedAt: NOW,
      updatedAt: NOW,
    }).run();
    expect(await login('admin@gmail.com')).toEqual({ ok: false, reason: 'invalid' });
  });

  test('password benar tetapi tak berhak: not_registered, tanpa tautan', async () => {
    await setup();
    expect(await login()).toEqual({ ok: false, reason: 'not_registered' });
    expect(await listLinks(env)).toEqual([]);
    expect(await users()).toEqual([]);
  });

  test('akun nonaktif dan terhapus yang cocok aturan tetap ditolak dan tidak berubah', async () => {
    for (const overrides of [
      { status: 'inactive' as const },
      { deletedAt: NOW, deletedBy: 'admin@gmail.com' },
    ]) {
      await setup();
      await addRule(QC_GROUP, [{ locationId: null, roleIds: [await addRole({ qc: 'edit' })] }]);
      await addUser(overrides);
      const before = await users();
      expect(await login()).toEqual({ ok: false, reason: 'not_registered' });
      expect(await users()).toEqual(before);
      expect(await listLinks(env)).toEqual([]);
    }
  });

  test('akun dari aturan yang pindah grup ditolak tanpa dinonaktifkan di sini', async () => {
    await setup([newcomer()]);
    await addRule(QC_GROUP, [{ locationId: null, roleIds: [await addRole({ qc: 'edit' })] }]);
    expect((await login('baru@ldap-uji.test', 'rahasia-baru')).ok).toBe(true);
    fake.entries = [newcomer({ groups: ['cn=lain,dc=uji'] })];
    expect(await login('baru@ldap-uji.test', 'rahasia-baru')).toEqual({
      ok: false,
      reason: 'not_registered',
    });
    expect((await users())[0]?.status).toBe('active');
  });

  test('direktori tak terjangkau → unavailable', async () => {
    await setup();
    await addUser();
    fake.unavailable = true;
    expect(await login()).toEqual({ ok: false, reason: 'unavailable' });
    expect(await listLinks(env)).toEqual([]);
  });

  test('direktori yang tak menjawab diputus batas waktu → unavailable', async () => {
    await setup();
    fake.searchByLogin = () => new Promise(() => {});
    const result = await loginWithLdap(
      env,
      { login: 'qc.aktif@ldap-uji.test', password: 'rahasia-aktif', ip: '10.0.0.1' },
      { timeoutMs: 20 },
    );
    expect(result).toEqual({ ok: false, reason: 'unavailable' });
  });
});

describe('loginWithLdap: akun dari aturan grup', () => {
  test('dua aturan cocok: satu akun dengan gabungan paket, tautan mengingat kedua aturan', async () => {
    await setup([newcomer({ groups: [QC_GROUP.toUpperCase(), WH_GROUP] })]);
    const qc = await addRole({ qc: 'edit' });
    const wh = await addRole({ handover: 'edit' });
    const locationId = newId();
    await insertLocationStmt(env.DB, {
      ...stamp,
      ...alive,
      id: locationId,
      code: 'JKT',
      name: 'Jakarta',
      status: 'active',
    }).run();
    const buId = newId();
    await insertBusinessUnitStmt(env.DB, {
      ...stamp,
      ...alive,
      id: buId,
      code: 'UM',
      name: 'Umum',
      status: 'active',
    }).run();
    const first = await addRule(QC_GROUP, [{ locationId, roleIds: [qc] }]);
    env.clock.advance(1);
    const second = await addRule(
      WH_GROUP,
      [{ locationId, roleIds: [wh] }],
      [{ buId, roleIds: [wh] }],
    );

    expect(await login('baru@ldap-uji.test', 'rahasia-baru')).toEqual({
      ok: true,
      email: 'baru@ldap-uji.test',
    });
    const [user, ...rest] = await users();
    expect(rest).toEqual([]);
    expect(user).toMatchObject({
      email: 'baru@ldap-uji.test',
      name: 'Karyawan Baru',
      status: 'active',
      sharedAccount: false,
      updatedBy: 'system',
      buAssignments: [{ buId, roleIds: [wh] }],
    });
    expect(user?.assignments).toHaveLength(1);
    expect(user?.assignments[0]?.roleIds.sort()).toEqual([qc, wh].sort());
    const link = await findLinkByEmail(env, 'baru@ldap-uji.test');
    expect(link?.origin).toBe('rule');
    expect(link?.ruleIds.sort()).toEqual([first, second].sort());
    expect(await auditRows('user.ldap_create')).toEqual([
      { actor: 'system', target: 'baru@ldap-uji.test', target_id: user?.id ?? '' },
    ]);
  });

  test('nama kosong memakai email; nama sangat panjang dipotong 255 karakter', async () => {
    await setup([newcomer({ name: '  ' })]);
    await addRule(QC_GROUP, [{ locationId: null, roleIds: [await addRole({ qc: 'edit' })] }]);
    await login('baru@ldap-uji.test', 'rahasia-baru');
    expect((await users())[0]?.name).toBe('baru@ldap-uji.test');

    await setup([newcomer({ name: '😀'.repeat(300) })]);
    await addRule(QC_GROUP, [{ locationId: null, roleIds: [await addRole({ qc: 'edit' })] }]);
    await login('baru@ldap-uji.test', 'rahasia-baru');
    expect((await users())[0]?.name).toBe('😀'.repeat(255));
  });

  test('paket yang hanya berisi role berizin access tidak membuat akun', async () => {
    await setup([newcomer()]);
    await addRule(QC_GROUP, [{ locationId: null, roleIds: [await addRole({ access: 'view' })] }]);
    expect(await login('baru@ldap-uji.test', 'rahasia-baru')).toEqual({
      ok: false,
      reason: 'not_registered',
    });
    expect(await users()).toEqual([]);
    expect(await listLinks(env)).toEqual([]);
  });

  test('dua login pertama serentak membuat satu akun dan keduanya masuk', async () => {
    await setup([newcomer()]);
    await addRule(QC_GROUP, [{ locationId: null, roleIds: [await addRole({ qc: 'edit' })] }]);
    const results = await Promise.all([
      login('baru@ldap-uji.test', 'rahasia-baru'),
      login('baru@ldap-uji.test', 'rahasia-baru'),
    ]);
    expect(results.map((result) => result.ok)).toEqual([true, true]);
    expect(await users()).toHaveLength(1);
    expect(await listLinks(env)).toHaveLength(1);
    expect(await auditRows('user.ldap_create')).toHaveLength(1);
  });

  test('dua login pertama serentak untuk akun yang sudah ada: keduanya masuk', async () => {
    await setup();
    await addUser();
    const results = await Promise.all([login(), login()]);
    expect(results.map((result) => result.ok)).toEqual([true, true]);
    expect(await listLinks(env)).toHaveLength(1);
  });
});

describe('loginWithLdap: pembatas percobaan', () => {
  const wrong = (ip = '10.0.0.1', name = 'qc.aktif@ldap-uji.test') => login(name, 'salah', ip);

  test('percobaan ke-6 dari IP yang sama diblokir sebelum menyentuh LDAP', async () => {
    await setup();
    await addUser();
    for (let i = 0; i < 5; i++) expect(await wrong()).toEqual({ ok: false, reason: 'invalid' });
    fake.calls.length = 0;
    expect(await login()).toEqual({ ok: false, reason: 'limited' });
    expect(fake.calls).toEqual([]);
  });

  test('huruf besar dan spasi pada email tidak memberi jatah baru', async () => {
    await setup();
    for (const name of [
      'qc.aktif@ldap-uji.test',
      'QC.AKTIF@ldap-uji.test',
      ' qc.aktif@ldap-uji.test',
      'Qc.Aktif@Ldap-Uji.Test',
      'qc.aktif@ldap-uji.test ',
    ]) {
      await wrong('10.0.0.1', name);
    }
    expect(await login()).toEqual({ ok: false, reason: 'limited' });
  });

  test('alamat IPv6 dalam /64 yang sama berbagi jatah', async () => {
    await setup();
    for (let i = 1; i <= 5; i++) await wrong(`2001:db8:1:2::${i}`);
    expect(await login(undefined, undefined, '2001:db8:1:2:ffff::9')).toEqual({
      ok: false,
      reason: 'limited',
    });
  });

  test('satu IP yang memborbardir tidak mengunci korban dari alamat lain', async () => {
    await setup();
    await addUser();
    for (let i = 0; i < 25; i++) await wrong('10.0.0.66');
    expect((await login(undefined, undefined, '10.0.0.1')).ok).toBe(true);
  });

  test('percobaan ke-21 untuk satu email dari banyak IP diblokir', async () => {
    await setup();
    await addUser();
    for (let i = 0; i < 20; i++) {
      expect(await wrong(`10.0.1.${i}`)).toEqual({ ok: false, reason: 'invalid' });
    }
    expect(await login(undefined, undefined, '10.0.9.9')).toEqual({ ok: false, reason: 'limited' });
  });

  test('satu IP yang mencoba banyak email diblokir setelah 30', async () => {
    await setup();
    for (let i = 0; i < 30; i++) await wrong('10.0.0.5', `orang${i}@ldap-uji.test`);
    expect(await wrong('10.0.0.5', 'orang99@ldap-uji.test')).toEqual({
      ok: false,
      reason: 'limited',
    });
  });

  test('login berhasil tidak menghabiskan jatah', async () => {
    await setup();
    await addUser();
    for (let i = 0; i < 4; i++) await wrong();
    for (let i = 0; i < 8; i++) expect((await login()).ok).toBe(true);
    expect(await wrong()).toEqual({ ok: false, reason: 'invalid' });
    expect(await login()).toEqual({ ok: false, reason: 'limited' });
  });

  test('jendela yang lewat membuka jatah lagi', async () => {
    await setup();
    await addUser();
    for (let i = 0; i < 5; i++) await wrong();
    env.clock.advance(15 * 60 * 1000 + 1);
    expect((await login()).ok).toBe(true);
  });

  test('clearLoginAttempts membuka blokir email itu (semua alamat), bukan email lain', async () => {
    await setup();
    await addUser();
    for (let i = 0; i < 5; i++) await wrong('10.0.0.1');
    for (let i = 0; i < 5; i++) await wrong('10.0.0.2', 'lain@ldap-uji.test');
    await clearLoginAttempts(env, ' QC.Aktif@ldap-uji.test ');
    expect((await login()).ok).toBe(true);
    expect(await wrong('10.0.0.2', 'lain@ldap-uji.test')).toEqual({
      ok: false,
      reason: 'limited',
    });
  });

  test('kiriman serentak tidak melewati batas', async () => {
    await setup();
    const results = await Promise.all(Array.from({ length: 12 }, () => wrong()));
    expect(results.filter((result) => !result.ok && result.reason === 'invalid')).toHaveLength(5);
    expect(fake.calls.filter((call) => call.startsWith('search:'))).toHaveLength(5);
  });

  test('gagal mencatat percobaan menggagalkan login (tidak meloloskan tanpa batas)', async () => {
    await setup();
    await addUser();
    await env.DB.exec('RENAME TABLE rate_limits TO rate_limits_simpan');
    try {
      await expect(login()).rejects.toThrow();
      expect(fake.calls).toEqual([]);
    } finally {
      await env.DB.exec('RENAME TABLE rate_limits_simpan TO rate_limits');
    }
  });
});
