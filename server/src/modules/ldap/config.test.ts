import { describe, expect, test } from 'bun:test';
import { ConfigError, loadConfig } from '@server/config';
import type { Db } from '@server/core/db';
import { envFromConfig } from '@server/server';
import { readAuthConfig } from './config';

const SENTINEL = 'SENTINEL-sandi-akun-baca';

const AD: Record<string, string> = {
  AUTH_METHODS: 'ldap',
  LDAP_TYPE: 'ad',
  LDAP_URL: 'ldaps://dc.kantor.test:636',
  LDAP_BIND_DN: 'CN=baca,DC=kantor,DC=test',
  LDAP_BIND_PASSWORD: SENTINEL,
  LDAP_BASE_DN: 'DC=kantor,DC=test',
};

const read = (env: Record<string, string>) => readAuthConfig((name) => env[name]?.trim() ?? '');

const BASE = {
  DATABASE_URL: 'mysql://qc_dev:rahasia-db@127.0.0.1:33063/qc_dev',
  SESSION_SECRET: 'rahasia-sesi-yang-cukup-panjang',
  ADMIN_EMAIL: 'admin@example.com',
};

describe('readAuthConfig', () => {
  test('kosong = Google saja, variabel LDAP_* diabaikan', () => {
    expect(read({})).toEqual({ auth: { google: true, ldap: null }, problems: [] });
    expect(read({ LDAP_URL: 'bukan-url' }).problems).toEqual([]);
  });

  test('metode aktif dibaca dari AUTH_METHODS', () => {
    expect(read(AD).auth.google).toBe(false);
    const both = read({ ...AD, AUTH_METHODS: ' Google , LDAP ' });
    expect(both.problems).toEqual([]);
    expect(both.auth.google).toBe(true);
    expect(both.auth.ldap).not.toBeNull();
  });

  test('metode tak dikenal atau daftar tanpa metode adalah masalah', () => {
    expect(read({ AUTH_METHODS: 'saml' }).problems.join()).toContain('AUTH_METHODS');
    expect(read({ AUTH_METHODS: ',' }).problems.join()).toContain('AUTH_METHODS');
  });

  test('bawaan Active Directory: filter membuang akun nonaktif, ID dari objectGUID', () => {
    const { auth, problems } = read(AD);
    expect(problems).toEqual([]);
    expect(auth.ldap?.settings).toEqual({
      url: 'ldaps://dc.kantor.test:636',
      startTls: false,
      caFile: '',
      bindDn: 'CN=baca,DC=kantor,DC=test',
      bindPassword: SENTINEL,
      baseDn: 'DC=kantor,DC=test',
      userFilter: '(&(mail={login})(!(userAccountControl:1.2.840.113556.1.4.803:=2)))',
      idAttribute: 'objectGUID',
      emailAttribute: 'mail',
      nameAttribute: 'displayName',
      groupAttribute: 'memberOf',
    });
    expect(auth.ldap?.policy).toEqual({
      emailDomains: [],
      limitEmailIp: 5,
      limitIp: 30,
      limitEmail: 20,
      sweepHoldCount: 3,
      sweepHoldPercent: 20,
    });
  });

  test('openldap memakai entryUUID dan mewajibkan filter; custom mewajibkan filter dan atribut ID', () => {
    expect(read({ ...AD, LDAP_TYPE: 'openldap' }).problems.join()).toContain('LDAP_USER_FILTER');
    const open = read({ ...AD, LDAP_TYPE: 'openldap', LDAP_USER_FILTER: '(mail={login})' });
    expect(open.problems).toEqual([]);
    expect(open.auth.ldap?.settings.idAttribute).toBe('entryUUID');

    const custom = read({ ...AD, LDAP_TYPE: 'custom' }).problems.join();
    expect(custom).toContain('LDAP_USER_FILTER');
    expect(custom).toContain('LDAP_ID_ATTRIBUTE');
  });

  test('semua variabel wajib yang kosong disebut', () => {
    const problems = read({ AUTH_METHODS: 'ldap' }).problems.join();
    for (const name of [
      'LDAP_TYPE',
      'LDAP_URL',
      'LDAP_BIND_DN',
      'LDAP_BIND_PASSWORD',
      'LDAP_BASE_DN',
    ]) {
      expect(problems).toContain(name);
    }
  });

  test('nilai tak sah ditolak', () => {
    const cases: [Record<string, string>, string][] = [
      [{ LDAP_TYPE: 'lain' }, 'LDAP_TYPE'],
      [{ LDAP_USER_FILTER: '(mail=tetap)' }, 'LDAP_USER_FILTER'],
      [{ LDAP_URL: 'http://dc.kantor.test' }, 'LDAP_URL'],
      [{ LDAP_URL: 'ldaps://pengguna:sandi@dc.kantor.test' }, 'LDAP_URL'],
      [{ LDAP_URL: 'ldap://dc.kantor.test' }, 'LDAP_STARTTLS'],
      [{ LDAP_STARTTLS: 'ya' }, 'LDAP_STARTTLS'],
      [{ LDAP_ALLOW_PLAINTEXT: '1' }, 'LDAP_ALLOW_PLAINTEXT'],
      [{ LDAP_EMAIL_DOMAINS: 'a@kantor.test' }, 'LDAP_EMAIL_DOMAINS'],
      [{ LDAP_LIMIT_EMAIL_IP: '0' }, 'LDAP_LIMIT_EMAIL_IP'],
      [{ LDAP_LIMIT_IP: 'banyak' }, 'LDAP_LIMIT_IP'],
      [{ LDAP_LIMIT_EMAIL: '-1' }, 'LDAP_LIMIT_EMAIL'],
      [{ LDAP_SWEEP_HOLD_COUNT: '0' }, 'LDAP_SWEEP_HOLD_COUNT'],
      [{ LDAP_SWEEP_HOLD_PERCENT: '101' }, 'LDAP_SWEEP_HOLD_PERCENT'],
    ];
    for (const [override, name] of cases) {
      const { auth, problems } = read({ ...AD, ...override });
      expect(problems.join(), JSON.stringify(override)).toContain(name);
      expect(auth.ldap, JSON.stringify(override)).toBeNull();
    }
  });

  test('ldap:// diterima dengan StartTLS atau izin polos yang eksplisit', () => {
    const url = 'ldap://qc-ldap:389';
    expect(read({ ...AD, LDAP_URL: url, LDAP_STARTTLS: 'true' }).problems).toEqual([]);
    expect(read({ ...AD, LDAP_URL: url, LDAP_ALLOW_PLAINTEXT: 'true' }).problems).toEqual([]);
  });

  test('domain, batas, dan atribut yang diisi dibaca', () => {
    const { auth } = read({
      ...AD,
      LDAP_EMAIL_DOMAINS: ' Kantor.co.id ,x.test',
      LDAP_GROUP_ATTRIBUTE: 'department',
      LDAP_CA_FILE: '/run/secrets/ca.crt',
      LDAP_LIMIT_EMAIL_IP: '3',
      LDAP_SWEEP_HOLD_PERCENT: '50',
    });
    expect(auth.ldap?.policy.emailDomains).toEqual(['kantor.co.id', 'x.test']);
    expect(auth.ldap?.policy.limitEmailIp).toBe(3);
    expect(auth.ldap?.policy.sweepHoldPercent).toBe(50);
    expect(auth.ldap?.settings.groupAttribute).toBe('department');
    expect(auth.ldap?.settings.caFile).toBe('/run/secrets/ca.crt');
  });
});

describe('loadConfig dengan LDAP', () => {
  test('LDAP saja tidak membutuhkan OAUTH_*; Google aktif tetap membutuhkannya', () => {
    expect(loadConfig({ ...BASE, ...AD }).auth.google).toBe(false);
    for (const env of [BASE, { ...BASE, ...AD, AUTH_METHODS: 'google,ldap' }]) {
      expect(() => loadConfig(env)).toThrow(/OAUTH_CLIENT_ID.*OAUTH_CLIENT_SECRET/);
    }
  });

  test('galat konfigurasi hanya menyebut nama variabel', () => {
    let message = '';
    try {
      loadConfig({ ...BASE, ...AD, LDAP_TYPE: 'lain', LDAP_USER_FILTER: 'rahasia-filter' });
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      message = (error as ConfigError).message;
    }
    expect(message).toContain('LDAP_TYPE');
    expect(message).not.toContain(SENTINEL);
    expect(message).not.toContain('rahasia-filter');
  });

  test('envFromConfig memasang direktori LDAP; berkas CA yang hilang menggagalkan start', () => {
    const env = envFromConfig(loadConfig({ ...BASE, ...AD }), {} as Db);
    expect(env.AUTH_GOOGLE).toBe(false);
    expect(env.LDAP?.policy.limitIp).toBe(30);
    expect(typeof env.LDAP?.directory.searchByLogin).toBe('function');
    const missing = loadConfig({ ...BASE, ...AD, LDAP_CA_FILE: `${import.meta.path}.tidak-ada` });
    expect(() => envFromConfig(missing, {} as Db)).toThrow();
  });

  test('tanpa LDAP, Env tidak membawa direktori', () => {
    const env = envFromConfig(
      loadConfig({ ...BASE, OAUTH_CLIENT_ID: 'a', OAUTH_CLIENT_SECRET: 'b' }),
      {} as Db,
    );
    expect(env.AUTH_GOOGLE).toBe(true);
    expect('LDAP' in env).toBe(false);
  });
});
