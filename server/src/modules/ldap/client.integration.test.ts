/**
 * Klien LDAP terhadap OpenLDAP sungguhan (`.github/actions/ldap`, data `deploy/ldap-test/seed.ldif`). Dilewati bila
 * `QC_TEST_LDAP_URL` kosong. Membuktikan juga bahwa Bun memeriksa sertifikat dan nama host pada LDAPS maupun StartTLS.
 */
import { describe, expect, test } from 'bun:test';
import { createLdapDirectory, type LdapSettings } from './client';
import { LdapUnavailableError } from './directory';

const LDAPS_URL = process.env.QC_TEST_LDAP_URL ?? '';
const STARTTLS_URL = process.env.QC_TEST_LDAP_STARTTLS_URL ?? '';
const CA_FILE = process.env.QC_TEST_LDAP_CA ?? '';

const BASE: LdapSettings = {
  url: LDAPS_URL,
  startTls: false,
  caFile: CA_FILE,
  bindDn: 'cn=baca,dc=ldap-uji,dc=test',
  bindPassword: 'uji-akun-baca',
  baseDn: 'ou=orang,dc=ldap-uji,dc=test',
  userFilter: '(mail={login})',
  idAttribute: 'entryUUID',
  emailAttribute: 'mail',
  nameAttribute: 'displayName',
  groupAttribute: 'memberOf',
};

const MODES: [string, Partial<LdapSettings>][] = [
  ['ldaps', {}],
  ['StartTLS', { url: STARTTLS_URL, startTls: true }],
];

/** Nama yang sama dengan alamat, tetapi tidak tercantum di sertifikat. */
const wrongHost = (url: string) => url.replace('ldap-uji.test', '127.0.0.1');

describe.skipIf(LDAPS_URL === '')('LDAP sungguhan', () => {
  describe.each(MODES)('%s', (_mode, override) => {
    const settings = () => ({
      ...BASE,
      ...override,
      ...(override.startTls ? { url: STARTTLS_URL } : {}),
    });

    test('mencari pengguna beserta ID stabil, email, nama, dan grup', async () => {
      const directory = createLdapDirectory(settings());
      const [first, ...rest] = await directory.searchByLogin('qc.aktif@ldap-uji.test');
      expect(rest).toEqual([]);
      expect(first?.dn).toBe('uid=qc.aktif,ou=orang,dc=ldap-uji,dc=test');
      expect(first?.id).toMatch(/^[0-9a-f]{8}-[0-9a-f-]{27}$/);
      expect(first?.emails).toEqual(['qc.aktif@ldap-uji.test']);
      expect(first?.name).toBe('QC Aktif');
      expect(first?.groups.map((group) => group.toLowerCase())).toEqual([
        'cn=qc-inspector,ou=grup,dc=ldap-uji,dc=test',
      ]);
      expect((await directory.searchByLogin('qc.aktif@ldap-uji.test'))[0]?.id).toBe(first?.id);
    });

    test('grup nol atau lebih dari satu, termasuk nama berkoma dan non-ASCII', async () => {
      const directory = createLdapDirectory(settings());
      expect((await directory.searchByLogin('tanpagrup@ldap-uji.test'))[0]?.groups).toEqual([]);
      const groups = (await directory.searchByLogin('gudang.aktif@ldap-uji.test'))[0]?.groups ?? [];
      expect(groups).toHaveLength(2);
      expect(groups.some((group) => group.includes('Gudang'))).toBe(true);
    });

    test('pencarian yang tak cocok dan karakter filter tidak mengembalikan siapa pun', async () => {
      const directory = createLdapDirectory(settings());
      expect(await directory.searchByLogin('tidak.ada@ldap-uji.test')).toEqual([]);
      expect(await directory.searchByLogin('*')).toEqual([]);
      expect(await directory.countByEmail('*')).toBe(0);
      expect(await directory.countByEmail('qc.aktif@ldap-uji.test')).toBe(1);
    });

    test('password benar diterima, salah dan kosong ditolak', async () => {
      const directory = createLdapDirectory(settings());
      const dn = 'uid=qc.aktif,ou=orang,dc=ldap-uji,dc=test';
      expect(await directory.verifyPassword(dn, 'uji-qc-aktif')).toBe(true);
      expect(await directory.verifyPassword(dn, 'salah')).toBe(false);
      expect(await directory.verifyPassword(dn, '')).toBe(false);
    });

    test('akun baca yang salah = direktori tak dapat dipakai', async () => {
      const directory = createLdapDirectory({ ...settings(), bindPassword: 'salah' });
      await expect(directory.searchByLogin('qc.aktif@ldap-uji.test')).rejects.toThrow(
        LdapUnavailableError,
      );
    });

    test('sertifikat dari CA tak dikenal ditolak', async () => {
      const directory = createLdapDirectory({ ...settings(), caFile: '' });
      await expect(directory.searchByLogin('qc.aktif@ldap-uji.test')).rejects.toThrow(
        LdapUnavailableError,
      );
    });

    test('nama host yang tak tercantum di sertifikat ditolak', async () => {
      const directory = createLdapDirectory({ ...settings(), url: wrongHost(settings().url) });
      await expect(directory.searchByLogin('qc.aktif@ldap-uji.test')).rejects.toThrow(
        LdapUnavailableError,
      );
    });
  });
});
