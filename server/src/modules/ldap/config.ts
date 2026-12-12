/**
 * Konfigurasi metode login: `AUTH_METHODS` dan `LDAP_*` (spek `docs/superpowers/specs/2026-12-04-login-ldap-design.md`
 * bagian 6). Dipanggil `loadConfig`; pesan masalah hanya menyebut nama variabel, tidak pernah nilainya.
 */
import type { LdapSettings } from './client';
import type { LdapDirectory } from './directory';

export interface LdapPolicy {
  /** Domain email yang boleh masuk lewat LDAP (huruf kecil); kosong = semua. */
  emailDomains: string[];
  /** Batas percobaan gagal per email + alamat IP, per alamat IP, dan per email dari semua alamat. */
  limitEmailIp: number;
  limitIp: number;
  limitEmail: number;
  /** Pengaman penonaktifan massal pemeriksaan berkala. */
  sweepHoldCount: number;
  sweepHoldPercent: number;
}

/** LDAP yang aktif di proses ini (`Env.LDAP`). */
export interface LdapRuntime {
  directory: LdapDirectory;
  policy: LdapPolicy;
}

export interface AuthConfig {
  google: boolean;
  ldap: { settings: LdapSettings; policy: LdapPolicy } | null;
}

const METHODS = ['google', 'ldap'];

/** Bawaan menurut jenis server. Filter AD membuang akun nonaktif (bit `ACCOUNTDISABLE` pada `userAccountControl`). */
const TYPES: Record<string, { userFilter: string; idAttribute: string }> = {
  ad: {
    userFilter: '(&(mail={login})(!(userAccountControl:1.2.840.113556.1.4.803:=2)))',
    idAttribute: 'objectGUID',
  },
  openldap: { userFilter: '', idAttribute: 'entryUUID' },
  custom: { userFilter: '', idAttribute: '' },
};

export function readAuthConfig(get: (name: string) => string): {
  auth: AuthConfig;
  problems: string[];
} {
  const problems: string[] = [];
  const raw = get('AUTH_METHODS') || 'google';
  const methods = raw
    .split(',')
    .map((method) => method.trim().toLowerCase())
    .filter((method) => method !== '');
  if (methods.length === 0 || methods.some((method) => !METHODS.includes(method))) {
    problems.push('AUTH_METHODS harus google, ldap, atau google,ldap');
  }
  const google = methods.includes('google');
  if (!methods.includes('ldap')) return { auth: { google, ldap: null }, problems };

  const own: string[] = [];
  const required = (name: string, value: string): string => {
    if (value === '') own.push(`${name} wajib diisi bila AUTH_METHODS memuat ldap`);
    return value;
  };
  const flag = (name: string): boolean => {
    const value = get(name).toLowerCase();
    if (!['', 'true', 'false'].includes(value)) own.push(`${name} harus true atau false`);
    return value === 'true';
  };
  const integer = (name: string, fallback: number, max: number): number => {
    const value = get(name);
    if (value === '') return fallback;
    const parsed = /^\d+$/.test(value) ? Number(value) : 0;
    if (parsed < 1 || parsed > max) own.push(`${name} harus bilangan bulat 1-${max}`);
    return parsed;
  };

  const typeName = required('LDAP_TYPE', get('LDAP_TYPE')).toLowerCase();
  const type = TYPES[typeName];
  if (typeName !== '' && type === undefined) own.push('LDAP_TYPE harus ad, openldap, atau custom');

  const url = required('LDAP_URL', get('LDAP_URL'));
  const startTls = flag('LDAP_STARTTLS');
  const allowPlaintext = flag('LDAP_ALLOW_PLAINTEXT');
  if (url !== '') {
    let parsed: URL | undefined;
    try {
      parsed = new URL(url);
    } catch {
      parsed = undefined;
    }
    if (
      parsed === undefined ||
      !['ldap:', 'ldaps:'].includes(parsed.protocol) ||
      parsed.hostname === '' ||
      parsed.username !== '' ||
      parsed.password !== ''
    ) {
      own.push('LDAP_URL harus ldaps://host:port atau ldap://host:port, tanpa kredensial');
    } else if (parsed.protocol === 'ldap:' && !startTls && !allowPlaintext) {
      own.push(
        'LDAP_URL ldap:// membutuhkan LDAP_STARTTLS=true, atau LDAP_ALLOW_PLAINTEXT=true untuk LDAP uji di jaringan internal',
      );
    }
  }

  const userFilter = get('LDAP_USER_FILTER') || (type?.userFilter ?? '');
  if (type !== undefined) {
    if (userFilter === '') own.push(`LDAP_USER_FILTER wajib diisi bila LDAP_TYPE=${typeName}`);
    else if (!userFilter.includes('{login}')) own.push('LDAP_USER_FILTER harus memuat {login}');
  }
  const idAttribute = get('LDAP_ID_ATTRIBUTE') || (type?.idAttribute ?? '');
  if (type !== undefined && idAttribute === '') {
    own.push(`LDAP_ID_ATTRIBUTE wajib diisi bila LDAP_TYPE=${typeName}`);
  }

  const emailDomains = get('LDAP_EMAIL_DOMAINS')
    .split(',')
    .map((domain) => domain.trim().toLowerCase())
    .filter((domain) => domain !== '');
  if (emailDomains.some((domain) => /[@\s]/.test(domain))) {
    own.push('LDAP_EMAIL_DOMAINS harus daftar domain (tanpa @), dipisah koma');
  }

  const settings: LdapSettings = {
    url,
    startTls,
    caFile: get('LDAP_CA_FILE'),
    bindDn: required('LDAP_BIND_DN', get('LDAP_BIND_DN')),
    bindPassword: required('LDAP_BIND_PASSWORD', get('LDAP_BIND_PASSWORD')),
    baseDn: required('LDAP_BASE_DN', get('LDAP_BASE_DN')),
    userFilter,
    idAttribute,
    emailAttribute: get('LDAP_EMAIL_ATTRIBUTE') || 'mail',
    nameAttribute: get('LDAP_NAME_ATTRIBUTE') || 'displayName',
    groupAttribute: get('LDAP_GROUP_ATTRIBUTE') || 'memberOf',
  };
  const policy: LdapPolicy = {
    emailDomains,
    limitEmailIp: integer('LDAP_LIMIT_EMAIL_IP', 5, 1000),
    limitIp: integer('LDAP_LIMIT_IP', 30, 1000),
    limitEmail: integer('LDAP_LIMIT_EMAIL', 20, 1000),
    sweepHoldCount: integer('LDAP_SWEEP_HOLD_COUNT', 3, 1000),
    sweepHoldPercent: integer('LDAP_SWEEP_HOLD_PERCENT', 20, 100),
  };

  problems.push(...own);
  return { auth: { google, ldap: own.length > 0 ? null : { settings, policy } }, problems };
}
