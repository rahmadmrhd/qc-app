/** Implementasi `LdapDirectory` di atas `ldapts`: satu koneksi per operasi, sertifikat TLS selalu diperiksa. */
import { readFileSync } from 'node:fs';
import net from 'node:net';
import type { ConnectionOptions } from 'node:tls';
import {
  Client,
  type ClientOptions,
  Filter,
  InvalidCredentialsError,
  type SearchOptions,
} from 'ldapts';
import { type LdapDirectory, type LdapEntry, LdapUnavailableError } from './directory';

export interface LdapSettings {
  url: string;
  startTls: boolean;
  /** Berkas CA internal; `''` = pakai CA bawaan sistem. */
  caFile: string;
  bindDn: string;
  bindPassword: string;
  baseDn: string;
  userFilter: string;
  idAttribute: string;
  emailAttribute: string;
  nameAttribute: string;
  groupAttribute: string;
}

/** Bagian `ldapts.Client` yang dipakai; tes menyuntik tiruannya. */
export interface LdapClientPort {
  startTLS(options: ConnectionOptions): Promise<void>;
  bind(dn: string, password: string): Promise<void>;
  search(
    baseDn: string,
    options: SearchOptions,
  ): Promise<{ searchEntries: Record<string, unknown>[] }>;
  unbind(): Promise<void>;
}

export type LdapClientFactory = (options: ClientOptions) => LdapClientPort;

const DEFAULT_TIMEOUT_MS = 5000;
/** Dua hasil sudah cukup untuk tahu bahwa hasilnya bukan tepat satu. */
const SEARCH_LIMIT = 2;
/** Atribut biner Active Directory: harus dibaca sebagai byte. */
const BINARY_ID = 'objectguid';

export function fillUserFilter(filter: string, login: string): string {
  const escaped = Filter.escape(login);
  return filter.replaceAll('{login}', () => escaped);
}

/** Nilai atribut sebagai array; nama atribut LDAP tidak membedakan huruf besar dan kecil. */
function valuesOf(raw: Record<string, unknown>, name: string): unknown[] {
  const wanted = name.toLowerCase();
  const key = Object.keys(raw).find((candidate) => candidate.toLowerCase() === wanted);
  if (key === undefined) return [];
  const value = raw[key];
  return Array.isArray(value) ? value : [value];
}

function textsOf(raw: Record<string, unknown>, name: string): string[] {
  return valuesOf(raw, name)
    .map((value) => (Buffer.isBuffer(value) ? value.toString('utf8') : String(value ?? '')))
    .filter((value) => value !== '');
}

function stableId(raw: Record<string, unknown>, attribute: string): string {
  const values = valuesOf(raw, attribute);
  if (values.length !== 1) return '';
  const value = values[0];
  if (Buffer.isBuffer(value)) return value.toString('base64');
  // objectGUID yang terbaca sebagai teks sudah rusak (byte non-UTF-8 hilang): jangan dipakai.
  if (attribute.toLowerCase() === BINARY_ID) return '';
  return typeof value === 'string' ? value : '';
}

export function toLdapEntry(raw: Record<string, unknown>, settings: LdapSettings): LdapEntry {
  return {
    dn: String(raw.dn ?? ''),
    id: stableId(raw, settings.idAttribute),
    emails: textsOf(raw, settings.emailAttribute)
      .map((email) => email.trim())
      .filter((email) => email !== ''),
    name: textsOf(raw, settings.nameAttribute)[0] ?? '',
    groups: textsOf(raw, settings.groupAttribute),
  };
}

/** Kode galat saja (mis. `ECONNREFUSED`, `ERR_TLS_CERT_ALTNAME_INVALID`): pesan asli bisa memuat DN atau data lain. */
function reasonOf(error: unknown): string {
  if (!(error instanceof Error)) return 'galat tak dikenal';
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' || typeof code === 'number'
    ? `${error.name} ${code}`
    : error.name;
}

async function withDeadline<T>(work: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(Object.assign(new Error('batas waktu'), { code: 'ETIMEDOUT' })),
      timeoutMs,
    );
  });
  try {
    return await Promise.race([work, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Pada mode StartTLS hanya satu sambungan yang boleh dibuat: `ldapts` menyambung ulang sendiri bila koneksi putus,
 * dan sambungan baru itu tidak dinaikkan ke TLS lagi (bind berikutnya akan mengirim password polos).
 */
function singleConnection(): typeof net.connect {
  let used = false;
  return ((port: number, host: string) => {
    if (used) throw Object.assign(new Error('sambungan ulang ditolak'), { code: 'ERECONNECT' });
    used = true;
    return net.connect(port, host);
  }) as typeof net.connect;
}

export function createLdapDirectory(
  settings: LdapSettings,
  createClient: LdapClientFactory = (options) => new Client(options) as LdapClientPort,
  options: { timeoutMs?: number } = {},
): LdapDirectory {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const url = new URL(settings.url);
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const secure = url.protocol === 'ldaps:';
  const ca = settings.caFile === '' ? undefined : readFileSync(settings.caFile);
  const tls: ConnectionOptions = {
    // Eksplisit agar `NODE_TLS_REJECT_UNAUTHORIZED=0` sekalipun tidak mematikan pemeriksaan.
    rejectUnauthorized: true,
    ...(ca ? { ca } : {}),
    // SNI hanya untuk nama host; alamat IP dicocokkan lewat `host`.
    ...(net.isIP(host) === 0 ? { servername: host } : {}),
  };

  function clientOptions(): ClientOptions {
    return {
      url: settings.url,
      timeout: timeoutMs,
      connectTimeout: timeoutMs,
      ...(secure ? { tlsOptions: { ...tls } } : {}),
      ...(!secure && settings.startTls ? { createConnection: singleConnection() } : {}),
    };
  }

  /** Buka koneksi (naik ke TLS bila diminta), jalankan `work`, selalu tutup; semua galat menjadi `LdapUnavailableError`. */
  async function session<T>(
    stage: string,
    work: (client: LdapClientPort) => Promise<T>,
  ): Promise<T> {
    let client: LdapClientPort | undefined;
    try {
      client = createClient(clientOptions());
      if (!secure && settings.startTls) {
        // Handshake StartTLS tidak diberi batas waktu oleh `ldapts`.
        await withDeadline(client.startTLS({ ...tls, host }), timeoutMs);
      }
      return await work(client);
    } catch (error) {
      if (error instanceof LdapUnavailableError) throw error;
      throw new LdapUnavailableError(`LDAP tidak dapat dipakai (${stage}: ${reasonOf(error)})`);
    } finally {
      if (client) await withDeadline(client.unbind(), timeoutMs).catch(() => {});
    }
  }

  function search(filter: string, attributes: string[]): Promise<LdapEntry[]> {
    return session('pencarian', async (client) => {
      await client.bind(settings.bindDn, settings.bindPassword);
      const binary = settings.idAttribute.toLowerCase() === BINARY_ID;
      const result = await client.search(settings.baseDn, {
        scope: 'sub',
        filter,
        sizeLimit: SEARCH_LIMIT,
        attributes,
        explicitBufferAttributes: binary ? [...new Set([settings.idAttribute, 'objectGUID'])] : [],
      });
      return result.searchEntries.map((entry) => toLdapEntry(entry, settings));
    });
  }

  return {
    searchByLogin: (login) =>
      search(fillUserFilter(settings.userFilter, login), [
        settings.idAttribute,
        settings.emailAttribute,
        settings.nameAttribute,
        settings.groupAttribute,
      ]),
    countByEmail: async (email) =>
      (
        await search(`(${settings.emailAttribute}=${Filter.escape(email)})`, [
          settings.emailAttribute,
        ])
      ).length,
    async verifyPassword(dn, password) {
      // Bind dengan password kosong adalah bind anonim yang "berhasil" di banyak server.
      if (dn === '' || password === '') return false;
      return session('verifikasi password', async (client) => {
        try {
          await client.bind(dn, password);
          return true;
        } catch (error) {
          if (error instanceof InvalidCredentialsError) return false;
          throw error;
        }
      });
    },
  };
}
