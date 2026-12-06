import { describe, expect, test } from 'bun:test';
import type net from 'node:net';
import { type ClientOptions, InvalidCredentialsError, type SearchOptions } from 'ldapts';
import {
  createLdapDirectory,
  fillUserFilter,
  type LdapClientPort,
  type LdapSettings,
  toLdapEntry,
} from './client';
import { LdapUnavailableError } from './directory';

const SECRET = 'rahasia-akun-baca';

const SETTINGS: LdapSettings = {
  url: 'ldaps://ldap.kantor.test:636',
  startTls: false,
  caFile: '',
  bindDn: 'cn=baca,dc=kantor,dc=test',
  bindPassword: SECRET,
  baseDn: 'ou=orang,dc=kantor,dc=test',
  userFilter: '(mail={login})',
  idAttribute: 'entryUUID',
  emailAttribute: 'mail',
  nameAttribute: 'displayName',
  groupAttribute: 'memberOf',
};

interface FakeBehaviour {
  bind?: (dn: string, password: string) => Promise<void>;
  startTLS?: () => Promise<void>;
  entries?: Record<string, unknown>[];
  search?: () => Promise<void>;
}

function fakeClients(behaviour: FakeBehaviour = {}) {
  const calls: string[] = [];
  const clients: ClientOptions[] = [];
  const tlsUpgrades: Record<string, unknown>[] = [];
  const binds: [string, string][] = [];
  const searches: { base: string; options: SearchOptions }[] = [];
  const factory = (options: ClientOptions): LdapClientPort => {
    clients.push(options);
    return {
      async startTLS(tlsOptions) {
        calls.push('startTLS');
        tlsUpgrades.push({ ...tlsOptions });
        await behaviour.startTLS?.();
      },
      async bind(dn, password) {
        calls.push('bind');
        binds.push([dn, password]);
        await behaviour.bind?.(dn, password);
      },
      async search(base, searchOptions) {
        calls.push('search');
        searches.push({ base, options: searchOptions });
        await behaviour.search?.();
        return { searchEntries: behaviour.entries ?? [] };
      },
      async unbind() {
        calls.push('unbind');
      },
    };
  };
  return { factory, calls, clients, tlsUpgrades, binds, searches };
}

async function rejection(promise: Promise<unknown>): Promise<Error> {
  try {
    await promise;
  } catch (error) {
    return error as Error;
  }
  throw new Error('diharapkan gagal');
}

describe('fillUserFilter', () => {
  test('masukan di-escape sehingga tidak bisa mengubah filter', () => {
    expect(fillUserFilter('(mail={login})', 'a*)(uid=*')).toBe('(mail=a\\2a\\29\\28uid=\\2a)');
  });

  test('semua {login} diganti, dan tanda $ tidak ditafsirkan', () => {
    expect(fillUserFilter('(|(mail={login})(uid={login}))', "a$&$'b")).toBe(
      "(|(mail=a$&$'b)(uid=a$&$'b))",
    );
  });
});

describe('toLdapEntry', () => {
  test('atribut grup tak ada, teks tunggal, atau array selalu menjadi array utuh', () => {
    const dn = 'CN=Gudang\\, Timur,OU=Grup Ünit,DC=x';
    expect(toLdapEntry({ dn: 'cn=a' }, SETTINGS).groups).toEqual([]);
    expect(toLdapEntry({ dn: 'cn=a', memberOf: dn }, SETTINGS).groups).toEqual([dn]);
    expect(toLdapEntry({ dn: 'cn=a', memberOf: [dn, 'cn=b'] }, SETTINGS).groups).toEqual([
      dn,
      'cn=b',
    ]);
    expect(toLdapEntry({ dn: 'cn=a', memberof: [] }, SETTINGS).groups).toEqual([]);
  });

  test('nama atribut dibaca tanpa membedakan huruf besar dan kecil', () => {
    const entry = toLdapEntry(
      {
        dn: 'cn=a',
        EntryUUID: '6f9b',
        MAIL: [' a@kantor.test ', ''],
        displayname: 'Nama A',
        memberof: 'cn=g',
      },
      SETTINGS,
    );
    expect(entry).toEqual({
      dn: 'cn=a',
      id: '6f9b',
      emails: ['a@kantor.test'],
      name: 'Nama A',
      groups: ['cn=g'],
    });
  });

  test('objectGUID biner yang bukan UTF-8 menghasilkan ID base64 yang sama pada tiap pembacaan', () => {
    const guid = Buffer.from([0xff, 0x00, 0x81, 0xc3, 0x28, 0xfe, 1, 2, 3, 4, 5, 6, 7, 8, 9, 0x80]);
    const settings = { ...SETTINGS, idAttribute: 'objectGUID' };
    const first = toLdapEntry({ dn: 'cn=a', objectGUID: Buffer.from(guid) }, settings).id;
    const second = toLdapEntry({ dn: 'cn=a', objectGUID: [Buffer.from(guid)] }, settings).id;
    expect(first).toBe(guid.toString('base64'));
    expect(second).toBe(first);
  });

  test('ID yang tak ada, ganda, atau objectGUID yang sudah terlanjur jadi teks dibiarkan kosong', () => {
    expect(toLdapEntry({ dn: 'cn=a' }, SETTINGS).id).toBe('');
    expect(toLdapEntry({ dn: 'cn=a', entryUUID: ['a', 'b'] }, SETTINGS).id).toBe('');
    expect(
      toLdapEntry({ dn: 'cn=a', objectGUID: 'teks' }, { ...SETTINGS, idAttribute: 'objectGUID' })
        .id,
    ).toBe('');
  });
});

describe('verifyPassword', () => {
  test('password atau DN kosong ditolak tanpa membuka koneksi', async () => {
    const fake = fakeClients();
    const directory = createLdapDirectory(SETTINGS, fake.factory);
    expect(await directory.verifyPassword('cn=a', '')).toBe(false);
    expect(await directory.verifyPassword('', 'x')).toBe(false);
    expect(fake.clients).toHaveLength(0);
  });

  test('bind sebagai pengguna dengan password apa adanya, lalu unbind', async () => {
    const fake = fakeClients();
    const directory = createLdapDirectory(SETTINGS, fake.factory);
    expect(await directory.verifyPassword('cn=a', '  spasi  ')).toBe(true);
    expect(fake.binds).toEqual([['cn=a', '  spasi  ']]);
    expect(fake.calls).toEqual(['bind', 'unbind']);
  });

  test('kredensial ditolak = false', async () => {
    const fake = fakeClients({
      bind: async () => {
        throw new InvalidCredentialsError();
      },
    });
    expect(await createLdapDirectory(SETTINGS, fake.factory).verifyPassword('cn=a', 'x')).toBe(
      false,
    );
    expect(fake.calls).toEqual(['bind', 'unbind']);
  });

  test('galat lain = LdapUnavailableError tanpa password', async () => {
    const fake = fakeClients({
      bind: async (_dn, password) => {
        throw Object.assign(new Error(`gagal untuk ${password}`), { code: 'ECONNRESET' });
      },
    });
    const error = await rejection(
      createLdapDirectory(SETTINGS, fake.factory).verifyPassword('cn=a', 'sandi-pengguna'),
    );
    expect(error).toBeInstanceOf(LdapUnavailableError);
    expect(`${error} ${error.stack} ${JSON.stringify(error)}`).not.toContain('sandi-pengguna');
    expect(error.message).toContain('ECONNRESET');
    expect(error.cause).toBeUndefined();
  });
});

describe('pencarian', () => {
  test('akun baca yang ditolak berarti direktori tak dapat dipakai, bukan "tidak ditemukan"', async () => {
    const fake = fakeClients({
      bind: async () => {
        throw new InvalidCredentialsError();
      },
    });
    const error = await rejection(createLdapDirectory(SETTINGS, fake.factory).searchByLogin('a'));
    expect(error).toBeInstanceOf(LdapUnavailableError);
    expect(error.message).not.toContain(SECRET);
    expect(fake.calls).toEqual(['bind', 'unbind']);
  });

  test('searchByLogin memakai filter login ter-escape, batas 2, dan meminta atribut eksplisit', async () => {
    const fake = fakeClients({
      entries: [{ dn: 'cn=a', entryUUID: 'id-a', mail: 'a@kantor.test' }],
    });
    const found = await createLdapDirectory(SETTINGS, fake.factory).searchByLogin('a*');
    expect(found.map((entry) => entry.id)).toEqual(['id-a']);
    expect(fake.binds).toEqual([[SETTINGS.bindDn, SECRET]]);
    expect(fake.searches[0]?.base).toBe(SETTINGS.baseDn);
    expect(fake.searches[0]?.options).toMatchObject({
      scope: 'sub',
      filter: '(mail=a\\2a)',
      sizeLimit: 2,
      attributes: ['entryUUID', 'mail', 'displayName', 'memberOf'],
      explicitBufferAttributes: [],
    });
  });

  test('objectGUID diminta sebagai byte, juga bila ditulis beda huruf', async () => {
    const fake = fakeClients();
    await createLdapDirectory(
      { ...SETTINGS, idAttribute: 'objectguid' },
      fake.factory,
    ).searchByLogin('a');
    expect(fake.searches[0]?.options.explicitBufferAttributes).toEqual([
      'objectguid',
      'objectGUID',
    ]);
  });

  test('countByEmail memakai filter email polos tanpa filter login', async () => {
    const fake = fakeClients({ entries: [{ dn: 'cn=a' }, { dn: 'cn=b' }] });
    const directory = createLdapDirectory(
      { ...SETTINGS, userFilter: '(&(mail={login})(aktif=1))' },
      fake.factory,
    );
    expect(await directory.countByEmail('a)(x@kantor.test')).toBe(2);
    expect(fake.searches[0]?.options).toMatchObject({
      filter: '(mail=a\\29\\28x@kantor.test)',
      sizeLimit: 2,
    });
  });

  test('pencarian yang gagal tetap menutup koneksi', async () => {
    const fake = fakeClients({
      search: async () => {
        throw new Error('putus');
      },
    });
    const error = await rejection(createLdapDirectory(SETTINGS, fake.factory).searchByLogin('a'));
    expect(error).toBeInstanceOf(LdapUnavailableError);
    expect(fake.calls).toEqual(['bind', 'search', 'unbind']);
  });
});

describe('TLS', () => {
  test('ldaps: sertifikat selalu diperiksa, CA dibaca dari berkas', async () => {
    const fake = fakeClients();
    await createLdapDirectory(
      { ...SETTINGS, caFile: import.meta.path },
      fake.factory,
    ).searchByLogin('a');
    expect(fake.clients[0]?.tlsOptions).toMatchObject({
      rejectUnauthorized: true,
      servername: 'ldap.kantor.test',
    });
    expect(String(fake.clients[0]?.tlsOptions?.ca)).toContain('bun:test');
    expect(fake.calls).not.toContain('startTLS');
  });

  test('berkas CA yang tak ada menggagalkan pembuatan direktori', () => {
    expect(() =>
      createLdapDirectory({ ...SETTINGS, caFile: `${import.meta.path}.tidak-ada` }),
    ).toThrow();
  });

  test('StartTLS dinaikkan sebelum bind, dengan nama host untuk pemeriksaan sertifikat', async () => {
    const fake = fakeClients();
    await createLdapDirectory(
      { ...SETTINGS, url: 'ldap://ldap.kantor.test', startTls: true },
      fake.factory,
    ).verifyPassword('cn=a', 'x');
    expect(fake.calls).toEqual(['startTLS', 'bind', 'unbind']);
    // `tlsOptions` di konstruktor membuat ldapts langsung memakai TLS pada ldap://.
    expect(fake.clients[0]?.tlsOptions).toBeUndefined();
    expect(fake.tlsUpgrades[0]).toMatchObject({
      rejectUnauthorized: true,
      host: 'ldap.kantor.test',
      servername: 'ldap.kantor.test',
    });
  });

  test('StartTLS: sambung ulang diam-diam (tanpa TLS) ditolak', async () => {
    const fake = fakeClients();
    await createLdapDirectory(
      { ...SETTINGS, url: 'ldap://127.0.0.1:1', startTls: true },
      fake.factory,
    ).verifyPassword('cn=a', 'x');
    const connect = fake.clients[0]?.createConnection as typeof net.connect;
    const socket = connect(1, '127.0.0.1');
    socket.on('error', () => {});
    socket.destroy();
    expect(() => connect(1, '127.0.0.1')).toThrow();
    // Alamat IP tidak boleh dikirim sebagai SNI.
    expect(fake.tlsUpgrades[0]?.servername).toBeUndefined();
  });

  test('ldap:// polos tidak memakai TLS sama sekali', async () => {
    const fake = fakeClients();
    await createLdapDirectory(
      { ...SETTINGS, url: 'ldap://qc-ldap:389' },
      fake.factory,
    ).verifyPassword('cn=a', 'x');
    expect(fake.clients[0]?.tlsOptions).toBeUndefined();
    expect(fake.calls).toEqual(['bind', 'unbind']);
  });

  test('StartTLS yang menggantung berakhir dengan galat dan password tak terkirim', async () => {
    const fake = fakeClients({ startTLS: () => new Promise<void>(() => {}) });
    const error = await rejection(
      createLdapDirectory(
        { ...SETTINGS, url: 'ldap://ldap.kantor.test', startTls: true },
        fake.factory,
        { timeoutMs: 20 },
      ).verifyPassword('cn=a', 'x'),
    );
    expect(error).toBeInstanceOf(LdapUnavailableError);
    expect(fake.calls).not.toContain('bind');
  });
});
