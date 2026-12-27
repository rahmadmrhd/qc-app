// Klien REST router jump. `probeRouter` (fase 5a) hanya `GET` pada empat jalur tetap; tak ada jalur yang disusun dari
// data. `sendRouterRequest` (langkah 3, terapkan) adalah helper TULIS baru yang mewarisi batas waktu dan ukuran
// badan yang sama (`DEFAULT_TIMEOUT_MS`/`BODY_LIMIT_BYTES` via `readLimited`) -- dipakai `apply-client.ts` untuk
// `GET`-by-id, `PUT`, `PATCH`, dan `DELETE`. Jalur ber-`.id` SELALU disusun PEMANGGIL dari `ApplyStep.actualId`;
// `sendRouterRequest` sendiri TIDAK memvalidasi bentuk `.id` -- itu tanggung jawab pemanggil (lihat `apply-client.ts`).
// Sandi router hanya hidup di satu header `Authorization` per permintaan: tak pernah masuk hasil, log, atau pesan galat
// (hasil hanya berupa data bertipe atau kode `outcome`). `probeRouter` TIDAK PERNAH melempar.
// `fetch` global Node dengan `redirect: 'manual'`: pengalihan tak diikuti, jadi sandi tak diteruskan ke host lain.
// Router tanpa IPv4 dicapai lewat IPv6 link-local ber-zone dengan `linkLocalFetch` (juga tanpa mengikuti pengalihan).

import { isIpv4 } from '@countrylock/multi/lease';
import {
  type BridgePortEntry,
  FILES_SCRIPT_NAME,
  MARKER_SCRIPT_NAME,
  type PortConfigKind,
  portConflicts,
  type RouterFacts,
  type RouterInterface,
  type RouterProbe,
} from '@countrylock/router';
import { LINK_LOCAL_HOST, linkLocalFetch } from './link-local-fetch';

export interface ProbeRouterOptions {
  /** IPv4 atau link-local ber-zone (`fe80::…%<ifIndex>`); selain itu tanpa permintaan = `unavailable`. */
  host: string;
  username: string;
  /** Boleh kosong (router baru ber-`admin` tanpa sandi). */
  password: string;
  /** Port HTTP; bawaan 80 (hanya diubah oleh tes). */
  port?: number;
  fetchImpl?: typeof fetch;
  /** Batas waktu per permintaan; bawaan 4 detik. */
  timeoutMs?: number;
  /**
   * Pembatalan dari pemanggil (pemeriksaan diganti atau dihentikan): permintaan yang berjalan diputus dan tak ada permintaan
   * lanjutan yang dikirim, jadi kredensial bundel lama tak terus mengalir ke router.
   */
  signal?: AbortSignal;
}

export const DEFAULT_TIMEOUT_MS = 4000;
const BODY_LIMIT_BYTES = 256 * 1024;
const TEXT_LIMIT = 100;

const PATH_RESOURCE = '/rest/system/resource';
const PATH_IDENTITY = '/rest/system/identity';
const PATH_DEVICE_MODE = '/rest/system/device-mode';
const PATH_ROUTERBOARD = '/rest/system/routerboard';
// Diekspor (langkah 4): `apply-client.ts` memakai jalur yang SAMA untuk menulis penanda `qc-state` (`writeMarker`)
// -- satu sumber, bukan salinan literal, pola yang sama dengan `PATH_BRIDGES` dkk. di `inventory-client.ts`.
export const PATH_SCRIPT = '/rest/system/script';
// Fase 6 (rotasi interface Mode Tunggal): PINDAH KE SINI dari `inventory-client.ts` (ruling implementer --
// `inventory-client.ts` IMPOR dari `rest-client.ts`, bukan sebaliknya; `listBridgePorts`/`addBridgePort`/
// `removeBridgePort` baru di berkas INI butuh jalur ini, dan mengimpornya dari `inventory-client.ts` akan
// membuat impor sirkular rest-client.ts <-> inventory-client.ts. `inventory-client.ts` kini mengimpor BALIK
// dan meneruskannya (re-export) supaya `apply-client.ts` yang sudah mengimpornya dari sana tak perlu diubah --
// tetap SATU sumber literal, hanya lapisan pemiliknya berpindah ke lapisan dasar).
export const PATH_DHCP_SERVERS = '/rest/ip/dhcp-server';
export const PATH_INTERFACES = '/rest/interface';
export const PATH_BRIDGE_PORTS = '/rest/interface/bridge/port';
export const PATH_BRIDGE_HOST = '/rest/interface/bridge/host';
export const PATH_ARP = '/rest/ip/arp';
export const PATH_NEIGHBORS = '/rest/ip/neighbor';
/** `contents` sengaja tak diminta: berkas teks akan membuat jawaban melewati batas badan. */
export const PATH_FILES = '/rest/file?.proplist=name,size,type';
/** Nama bridge/interface RouterOS aman untuk ditempel ke URL atau badan permintaan TULIS (`addBridgePort`) --
 *  huruf/angka/tanda hubung saja, maks. 32 karakter (RouterOS membatasi nama interface sampai sekitar itu).
 *  Nama yang tak lolos pola ini DITOLAK SEBELUM permintaan apa pun dikirim (gagal tertutup, sama dengan
 *  `ROUTER_ID_PATTERN` di bawah untuk `.id`). */
export const SAFE_INTERFACE_NAME = /^[a-zA-Z0-9-]{1,32}$/;

export type Outcome = Extract<RouterProbe, { ok: false }>['outcome'];

type Fetched = { ok: true; json: unknown } | { ok: false; outcome: Outcome };

const fail = (outcome: Outcome): Fetched => ({ ok: false, outcome });

const clip = (value: string): string => value.slice(0, TEXT_LIMIT);

/** Membaca badan bertahap; lebih dari batas = `null` (pembacaan dihentikan). */
async function readLimited(response: Response): Promise<string | null> {
  const body = response.body;
  if (body === null) return '';
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > BODY_LIMIT_BYTES) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** Satu `GET` ke jalur tetap; semua kegagalan menjadi `outcome`. */
export async function fetchRouterJson(
  fetchImpl: typeof fetch,
  base: string,
  path: string,
  authorization: string,
  timeoutMs: number,
  signal: AbortSignal | undefined,
): Promise<Fetched> {
  let response: Response;
  try {
    response = await fetchImpl(`${base}${path}`, {
      method: 'GET',
      headers: { authorization, accept: 'application/json' },
      redirect: 'manual',
      cache: 'no-store',
      signal:
        signal === undefined
          ? AbortSignal.timeout(timeoutMs)
          : AbortSignal.any([AbortSignal.timeout(timeoutMs), signal]),
    });
  } catch {
    // Dibatalkan pemanggil = `cancelled` (bukan keadaan router; tak boleh memulai pencarian MNDP). Selain itu galat jaringan
    // atau batas waktu: dibedakan dari pengalihan lewat status, bukan lewat teks galat.
    return fail(signal?.aborted ? 'cancelled' : 'unreachable');
  }
  const status = response.status;
  // Node mengembalikan status 3xx asli pada `redirect: 'manual'`; `opaqueredirect` (status 0) dijaga untuk jaga-jaga.
  if (response.type === 'opaqueredirect' || (status >= 300 && status < 400)) {
    await response.body?.cancel().catch(() => undefined);
    return fail('bad-response');
  }
  if (status !== 200) {
    await response.body?.cancel().catch(() => undefined);
    if (status === 401 || status === 403) return fail('auth-failed');
    if (status === 404) return fail('not-v7');
    if (status >= 500) return fail('unavailable');
    return fail('bad-response');
  }
  let text: string | null;
  try {
    text = await readLimited(response);
  } catch {
    // Header sudah diterima (router menjawab) tetapi badan gagal dibaca (menggantung, putus, batas waktu): router
    // terjangkau, jadi bukan `unreachable` (yang memulai pencarian MNDP dan dapat menyimpulkan `rest-off` keliru).
    return fail(signal?.aborted ? 'cancelled' : 'unavailable');
  }
  if (text === null) return fail('bad-response');
  try {
    return { ok: true, json: JSON.parse(text) as unknown };
  } catch {
    return fail('bad-response');
  }
}

export type RouterWriteMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export type RouterRequestResult =
  | { ok: true; status: number; json: unknown }
  | { ok: false; outcome: Outcome };

/**
 * Satu permintaan REST ber-METODE ke jalur yang sudah disusun PEMANGGIL (langkah 3, terapkan); tak pernah melempar.
 * BEDA dengan `fetchRouterJson`: status HTTP apa pun yang badannya terbaca (termasuk 4xx/5xx, dan badan kosong pada
 * `204`) dikembalikan sebagai `ok:true` -- pemanggil (`apply-client.ts`) yang menafsirkan kode status sesuai
 * konteksnya (mis. `404` pada pengecekan-sebelum-tulis berarti "objek sudah hilang", beda makna dari `404` pada
 * `fetchRouterJson` yang berarti "bukan RouterOS v7"). Hanya kegagalan di level transport (jaringan, batas waktu,
 * pembatalan, pengalihan, atau badan yang gagal dibaca/rusak) yang jadi `ok:false`.
 */
export async function sendRouterRequest(
  fetchImpl: typeof fetch,
  base: string,
  path: string,
  method: RouterWriteMethod,
  authorization: string,
  timeoutMs: number,
  signal: AbortSignal | undefined,
  body?: Record<string, string>,
): Promise<RouterRequestResult> {
  let response: Response;
  const headers: Record<string, string> =
    body === undefined
      ? { authorization, accept: 'application/json' }
      : { authorization, accept: 'application/json', 'content-type': 'application/json' };
  try {
    response = await fetchImpl(`${base}${path}`, {
      method,
      headers,
      redirect: 'manual',
      cache: 'no-store',
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal:
        signal === undefined
          ? AbortSignal.timeout(timeoutMs)
          : AbortSignal.any([AbortSignal.timeout(timeoutMs), signal]),
    });
  } catch {
    return { ok: false, outcome: signal?.aborted ? 'cancelled' : 'unreachable' };
  }
  const status = response.status;
  if (response.type === 'opaqueredirect' || (status >= 300 && status < 400)) {
    await response.body?.cancel().catch(() => undefined);
    return { ok: false, outcome: 'bad-response' };
  }
  if (status === 204) {
    await response.body?.cancel().catch(() => undefined);
    return { ok: true, status, json: null };
  }
  let text: string | null;
  try {
    text = await readLimited(response);
  } catch {
    return { ok: false, outcome: signal?.aborted ? 'cancelled' : 'unavailable' };
  }
  if (text === null) return { ok: false, outcome: 'bad-response' };
  if (text === '') return { ok: true, status, json: null };
  try {
    return { ok: true, status, json: JSON.parse(text) as unknown };
  } catch {
    return { ok: false, outcome: 'bad-response' };
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** `.id` RouterOS opak (§5.2a): berawalan `*`, lalu heksadesimal (mis. `*1`, `*3C`, `*18`). SATU definisi
 *  (Minor #8, perbaikan final putaran whole-branch, review akhir -- sebelumnya disalin persis di
 *  `apply-client.ts` dan `credential-rotation.ts`) dipakai sebelum `.id` ditempel ke URL mana pun, karena `.id`
 *  adalah data router yang tak dipercaya bentuknya. */
export const ROUTER_ID_PATTERN = /^\*[0-9A-Fa-f]+$/;

/** `.id` dari `record` bila ADA dan berbentuk sah (`ROUTER_ID_PATTERN`), selain itu `null` -- dipakai setelah
 *  `record` ditemukan (lewat `findObjectId` di bawah, atau pencarian lain yang sudah punya record-nya sendiri,
 *  mis. `writePool`/`writeMarker` di `apply-client.ts`). */
export function validObjectId(record: Record<string, unknown>): string | null {
  const id = record['.id'];
  return typeof id === 'string' && ROUTER_ID_PATTERN.test(id) ? id : null;
}

/**
 * Cari entri PERTAMA di `list` (bentuk jawaban RouterOS, `unknown` -- tak dipercaya) dengan `entry[field] ===
 * value`, lalu kembalikan `.id`-nya (`validObjectId`). `null` bila `list` bukan array, tak ada entri yang
 * cocok, atau `.id` entri yang cocok tak sah -- gagal TERTUTUP di semua kasus itu, pola sama dengan
 * `findPoolByName`/`writeMarker` (`apply-client.ts`): bentuk jawaban tak terduga tidak dianggap "tak ditemukan"
 * yang aman.
 */
export function findObjectId(list: unknown, field: string, value: string): string | null {
  if (!Array.isArray(list)) return null;
  for (const entry of list) {
    if (isRecord(entry) && entry[field] === value) return validObjectId(entry);
  }
  return null;
}

/** Status permintaan TULIS (`PUT`/`PATCH`/`DELETE`) ada di rentang 2xx APA PUN -- bentuk REST RouterOS §5.2a
 *  belum diverifikasi di router nyata, dan router mungkin menjawab status yang tak eksak sama dengan konvensi
 *  lama; mencocokkan status eksak akan melaporkan tulis yang SUNGGUH berhasil sebagai gagal. SATU definisi
 *  (Minor #8) dipakai `apply-client.ts` (`expectWriteSuccess`) dan `credential-rotation.ts`
 *  (`writeNewPassword`). */
export function expectWriteOk(result: RouterRequestResult): boolean {
  return result.ok && result.status >= 200 && result.status < 300;
}

/** Jawaban berbentuk objek, atau larik berisi satu objek (RouterOS memakai keduanya). */
function firstObject(json: unknown): Record<string, unknown> | null {
  if (isRecord(json)) return json;
  if (Array.isArray(json) && isRecord(json[0])) return json[0];
  return null;
}

function readIdentity(result: Fetched): string | null {
  if (!result.ok) return null;
  const record = firstObject(result.json);
  const name = record?.name;
  return typeof name === 'string' ? clip(name) : null;
}

/** `serial-number` RouterOS -- CHR/non-RouterBoard melaporkan string kosong (bukan tak ada field), jadi kosong
 *  diperlakukan sama dengan tak ada: `null`, bukan `''` (keputusan pemilik 2026-12-14). */
function readSerialNumber(result: Fetched): string | null {
  if (!result.ok) return null;
  const record = firstObject(result.json);
  const serial = record?.['serial-number'];
  if (typeof serial !== 'string' || serial.length === 0) return null;
  return clip(serial);
}

function readDeviceMode(result: Fetched): Record<string, string> | null {
  if (!result.ok) return null;
  const record = firstObject(result.json);
  if (record === null) return null;
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(record)) {
    if (typeof value === 'string') out[key] = clip(value);
    else if (typeof value === 'boolean' || typeof value === 'number') out[key] = String(value);
  }
  return out;
}

/** `source` objek skrip bernama `name`; `readable: false` = daftar atau isinya tak terbaca. */
function readScriptSource(result: Fetched, name: string): RouterFacts['marker'] {
  if (!result.ok || !Array.isArray(result.json)) return { readable: false, source: null };
  // Daftar dibaca utuh lalu disaring di sini (bukan `?name=`): bentuk jawaban tak dipercaya.
  for (const entry of result.json) {
    if (isRecord(entry) && entry.name === name) {
      const source = entry.source;
      return typeof source === 'string'
        ? { readable: true, source }
        : { readable: false, source: null };
    }
  }
  return { readable: true, source: null };
}

/** Catatan `qc-files` dan daftar berkas router. Salah satunya gagal dibaca = `null`, bukan "berkas hilang". */
function readFiles(script: Fetched, listing: Fetched): RouterFacts['files'] {
  const record = readScriptSource(script, FILES_SCRIPT_NAME);
  if (!record.readable || !listing.ok || !Array.isArray(listing.json)) return null;
  const entries: { name: string; size: number | null }[] = [];
  for (const entry of listing.json) {
    if (!isRecord(entry) || typeof entry.name !== 'string') continue;
    const size = entry.size === undefined ? Number.NaN : Number(entry.size);
    entries.push({ name: entry.name, size: Number.isSafeInteger(size) ? size : null });
  }
  return { record: record.source, listing: entries };
}

/** Bridge yang semua DHCP Server-nya nonaktif. Status aktif tak direkonsiliasi (K5b), jadi hanya diperingatkan. */
function readIdleDhcpBridges(result: Fetched): string[] {
  if (!result.ok || !Array.isArray(result.json)) return [];
  const active = new Map<string, boolean>();
  for (const entry of result.json) {
    if (!isRecord(entry) || typeof entry.interface !== 'string') continue;
    const enabled = entry.disabled !== true && entry.disabled !== 'true';
    active.set(entry.interface, active.get(entry.interface) === true || enabled);
  }
  return [...active].filter(([, enabled]) => !enabled).map(([bridge]) => clip(bridge));
}

/** Awal URL dan `fetch` bawaan untuk alamat router; `null` = alamat ditolak. */
function resolveTarget(options: ProbeRouterOptions) {
  const { host } = options;
  const port = options.port ?? 80;
  const linkLocal = LINK_LOCAL_HOST.test(host);
  if (!(linkLocal || isIpv4(host)) || !Number.isInteger(port) || port < 1 || port > 65535) {
    return null;
  }
  return {
    base: linkLocal ? `http://[${host}]:${port}` : `http://${host}:${port}`,
    fetchImpl: options.fetchImpl ?? (linkLocal ? linkLocalFetch : fetch),
  };
}

/** Memeriksa router: keterjangkauan, kredensial, versi, lalu identitas, device-mode, dan penanda. Tidak pernah melempar. */
export async function probeRouter(options: ProbeRouterOptions): Promise<RouterProbe> {
  try {
    const { username, password } = options;
    const target = resolveTarget(options);
    if (target === null) return { ok: false, outcome: 'unavailable', detail: 'bad-address' };
    const { base, fetchImpl } = target;
    const signal = options.signal;
    if (signal?.aborted) return { ok: false, outcome: 'cancelled' };
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const authorization = `Basic ${Buffer.from(`${username}:${password}`, 'utf8').toString('base64')}`;
    const get = (path: string) =>
      fetchRouterJson(fetchImpl, base, path, authorization, timeoutMs, signal);

    const resource = await get(PATH_RESOURCE);
    if (!resource.ok) return resource;
    const record = firstObject(resource.json);
    const version = record?.version;
    const board = record?.['board-name'];
    if (typeof version !== 'string' || typeof board !== 'string') {
      return { ok: false, outcome: 'bad-response' };
    }

    // Dibatalkan selagi `resource` berjalan: jangan kirim permintaan lanjutan.
    if (signal?.aborted) return { ok: false, outcome: 'cancelled' };

    // Kegagalan sendiri-sendiri setelah `resource` sukses bersifat parsial, bukan galat.
    const [identity, deviceMode, script, routerboard, dhcpServers, files] = await Promise.all([
      get(PATH_IDENTITY),
      get(PATH_DEVICE_MODE),
      get(PATH_SCRIPT),
      get(PATH_ROUTERBOARD),
      get(PATH_DHCP_SERVERS),
      get(PATH_FILES),
    ]);
    if (signal?.aborted) return { ok: false, outcome: 'cancelled' };
    return {
      ok: true,
      facts: {
        version: clip(version),
        board: clip(board),
        identity: readIdentity(identity),
        serialNumber: readSerialNumber(routerboard),
        deviceMode: readDeviceMode(deviceMode),
        marker: readScriptSource(script, MARKER_SCRIPT_NAME),
        files: readFiles(script, files),
        idleDhcpBridges: readIdleDhcpBridges(dhcpServers),
      },
    };
  } catch {
    return { ok: false, outcome: 'unavailable' };
  }
}

/** Ruang bebas penyimpanan router dalam byte; `null` = tak terbaca. */
export async function readFreeBytes(options: ProbeRouterOptions): Promise<number | null> {
  const resolved = resolveWriteCtx(options);
  if (!resolved.ok) return null;
  const { base, authorization, fetchImpl, timeoutMs, signal } = resolved.ctx;
  const result = await fetchRouterJson(
    fetchImpl,
    base,
    PATH_RESOURCE,
    authorization,
    timeoutMs,
    signal,
  );
  const free = result.ok ? Number(firstObject(result.json)?.['free-hdd-space'] ?? Number.NaN) : NaN;
  return Number.isSafeInteger(free) && free >= 0 ? free : null;
}

// --- Fase 6 (rotasi interface Mode Tunggal): klien REST TULIS untuk interface dan bridge-port ---
//
// Konteks (base/authorization/fetchImpl/timeoutMs/signal) dibangun INLINE di tiap fungsi publik, sama seperti
// `probeRouter` di atas -- BUKAN lewat `resolveCtx` milik `apply-client.ts` (fungsi privat berkas itu, dan
// mengimpornya akan membalik arah ketergantungan: `apply-client.ts` mengimpor dari berkas INI, bukan
// sebaliknya). Duplikasi validasi kecil ini sudah ada polanya di proyek (persis `probeRouter` vs `resolveCtx`).

interface WriteCtx {
  base: string;
  authorization: string;
  fetchImpl: typeof fetch;
  timeoutMs: number;
  signal: AbortSignal | undefined;
}

function resolveWriteCtx(
  options: ProbeRouterOptions,
): { ok: true; ctx: WriteCtx } | { ok: false; outcome: Outcome } {
  const { username, password } = options;
  const target = resolveTarget(options);
  if (target === null) return { ok: false, outcome: 'unavailable' };
  const signal = options.signal;
  if (signal?.aborted) return { ok: false, outcome: 'cancelled' };
  return {
    ok: true,
    ctx: {
      base: target.base,
      authorization: `Basic ${Buffer.from(`${username}:${password}`, 'utf8').toString('base64')}`,
      fetchImpl: target.fetchImpl,
      timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      signal,
    },
  };
}

function writeSend(
  ctx: WriteCtx,
  path: string,
  method: RouterWriteMethod,
  body?: Record<string, string>,
): Promise<RouterRequestResult> {
  return sendRouterRequest(
    ctx.fetchImpl,
    ctx.base,
    path,
    method,
    ctx.authorization,
    ctx.timeoutMs,
    ctx.signal,
    body,
  );
}

/**
 * Satu permintaan REST ke jalur tetap (boleh ber-`.id` yang sudah lolos `ROUTER_ID_PATTERN`). Tak pernah melempar;
 * jawaban tulis yang memuat galat RouterOS = `bad-response`.
 */
export async function routerRequest(
  options: ProbeRouterOptions,
  path: string,
  method: RouterWriteMethod = 'GET',
  body?: Record<string, string>,
): Promise<RouterRequestResult> {
  try {
    const resolved = resolveWriteCtx(options);
    if (!resolved.ok) return resolved;
    const result = await writeSend(resolved.ctx, path, method, body);
    if (!result.ok || method === 'GET' || expectWriteOk(result)) return result;
    return { ok: false, outcome: 'bad-response' };
  } catch {
    return { ok: false, outcome: 'unavailable' };
  }
}

/** Daftar objek ber-`.id` sah di satu koleksi; `null` = tak terbaca. */
export async function listObjects(
  options: ProbeRouterOptions,
  path: string,
): Promise<{ id: string; fields: Record<string, unknown> }[] | null> {
  const result = await routerRequest(options, path);
  if (!result.ok || !Array.isArray(result.json)) return null;
  return result.json.flatMap((entry) => {
    const id = isRecord(entry) ? validObjectId(entry) : null;
    return id === null ? [] : [{ id, fields: entry as Record<string, unknown> }];
  });
}

/** Satu entri `GET PATH_INTERFACES`, RouterOS -> `RouterInterface`. `bridge` SELALU `null` di sini (koleksi
 *  `/rest/interface` sendiri tak membawa keanggotaan bridge; lihat `RouterInterface.bridge` di `types.ts`). */
function toRouterInterface(entry: Record<string, unknown>): RouterInterface | null {
  const name = entry.name;
  const type = entry.type;
  if (typeof name !== 'string' || typeof type !== 'string') return null;
  const mac = entry['mac-address'];
  return {
    name,
    type,
    mac: typeof mac === 'string' ? mac : '',
    running: entry.running === true || entry.running === 'true',
    bridge: null,
  };
}

/** Daftar interface fisik router (`GET /rest/interface`). `bridge` selalu `null` -- diisi pemanggil (task 4
 *  `interfaces()`) menyilangkan dengan `listBridgePorts`. Tak pernah melempar. */
export async function listInterfaces(
  options: ProbeRouterOptions,
): Promise<{ ok: true; interfaces: RouterInterface[] } | { ok: false; outcome: Outcome }> {
  try {
    const resolved = resolveWriteCtx(options);
    if (!resolved.ok) return resolved;
    const result = await writeSend(resolved.ctx, PATH_INTERFACES, 'GET');
    if (!result.ok) return result;
    if (!Array.isArray(result.json)) return { ok: false, outcome: 'bad-response' };
    const interfaces: RouterInterface[] = [];
    for (const entry of result.json) {
      if (isRecord(entry)) {
        const mapped = toRouterInterface(entry);
        // I-1 (review akhir): `/rest/interface` mengembalikan SEMUA jenis interface (bridge, vlan, wlan, dst),
        // bukan hanya port ethernet fisik. Spek G1 minta "daftar interface ethernet" -- tanpa saringan ini,
        // dialog kandidat (web) menawarkan bridge/VLAN sebagai kandidat rotasi, dan memilihnya akan gagal di
        // `addBridgePort` (atau, untuk VLAN, mungkin DITERIMA RouterOS dan menyentuh VLAN yang tak berhubungan).
        if (mapped !== null && mapped.type === 'ether') interfaces.push(mapped);
      }
    }
    return { ok: true, interfaces };
  } catch {
    return { ok: false, outcome: 'unavailable' };
  }
}

const PORT_CONFIG_PATHS: Record<PortConfigKind, string> = {
  address: '/rest/ip/address',
  dhcpClient: '/rest/ip/dhcp-client',
  dhcpServer: PATH_DHCP_SERVERS,
  pppoeClient: '/rest/interface/pppoe-client',
  pppoeServer: '/rest/interface/pppoe-server/server',
  vlan: '/rest/interface/vlan',
};

/**
 * Port yang punya konfigurasi sendiri beserta alasannya (`portConflicts`). Satu menu tak terbaca = gagal: port tak boleh
 * dianggap bebas hanya karena konfigurasinya tak terlihat. Tak pernah melempar.
 */
export async function listPortConflicts(
  options: ProbeRouterOptions,
): Promise<{ ok: true; blocked: Map<string, string> } | { ok: false; outcome: Outcome }> {
  try {
    const resolved = resolveWriteCtx(options);
    if (!resolved.ok) return resolved;
    const lists = await Promise.all(
      Object.entries(PORT_CONFIG_PATHS).map(async ([kind, path]) => {
        const result = await writeSend(resolved.ctx, path, 'GET');
        if (!result.ok) return result;
        if (!Array.isArray(result.json)) return { ok: false as const, outcome: 'bad-response' };
        return {
          ok: true as const,
          used: result.json.flatMap((entry) =>
            isRecord(entry) && typeof entry.interface === 'string'
              ? [{ kind: kind as PortConfigKind, interface: entry.interface }]
              : [],
          ),
        };
      }),
    );
    const used: { kind: PortConfigKind; interface: string }[] = [];
    for (const list of lists) {
      if (!list.ok) return { ok: false, outcome: list.outcome as Outcome };
      used.push(...list.used);
    }
    return { ok: true, blocked: portConflicts(used) };
  } catch {
    return { ok: false, outcome: 'unavailable' };
  }
}

/** Daftar keanggotaan bridge-port (`GET PATH_BRIDGE_PORTS`). Entri dengan `.id` tak sah dilewati (gagal
 *  tertutup per-entri, sama dengan pola `readBridgePortBridges`/`findPoolByName`). Tak pernah melempar. */
export async function listBridgePorts(
  options: ProbeRouterOptions,
): Promise<{ ok: true; ports: BridgePortEntry[] } | { ok: false; outcome: Outcome }> {
  try {
    const resolved = resolveWriteCtx(options);
    if (!resolved.ok) return resolved;
    const result = await writeSend(resolved.ctx, PATH_BRIDGE_PORTS, 'GET');
    if (!result.ok) return result;
    if (!Array.isArray(result.json)) return { ok: false, outcome: 'bad-response' };
    const ports: BridgePortEntry[] = [];
    for (const entry of result.json) {
      if (!isRecord(entry)) continue;
      const bridge = entry.bridge;
      const iface = entry.interface;
      if (typeof bridge !== 'string' || typeof iface !== 'string') continue;
      const id = validObjectId(entry);
      if (id !== null) ports.push({ id, bridge, interface: iface });
    }
    return { ok: true, ports };
  } catch {
    return { ok: false, outcome: 'unavailable' };
  }
}

/** Tambah satu entri bridge-port (`PUT PATH_BRIDGE_PORTS`). `bridge`/`interface` divalidasi `SAFE_INTERFACE_NAME`
 *  SEBELUM permintaan apa pun dikirim (tak sah -> `bad-response`, tanpa mengirim). Tak pernah melempar. */
export async function addBridgePort(
  options: ProbeRouterOptions,
  input: { bridge: string; interface: string },
): Promise<{ ok: true } | { ok: false; outcome: Outcome }> {
  try {
    if (!SAFE_INTERFACE_NAME.test(input.bridge) || !SAFE_INTERFACE_NAME.test(input.interface)) {
      return { ok: false, outcome: 'bad-response' };
    }
    const resolved = resolveWriteCtx(options);
    if (!resolved.ok) return resolved;
    const result = await writeSend(resolved.ctx, PATH_BRIDGE_PORTS, 'PUT', {
      bridge: input.bridge,
      interface: input.interface,
    });
    if (!result.ok) return result;
    return expectWriteOk(result) ? { ok: true } : { ok: false, outcome: 'bad-response' };
  } catch {
    return { ok: false, outcome: 'unavailable' };
  }
}

/** Hapus satu entri bridge-port lewat `.id` (`DELETE PATH_BRIDGE_PORTS/<id>`). `.id` divalidasi `ROUTER_ID_PATTERN`
 *  SEBELUM URL disusun. Tak pernah melempar. */
export async function removeBridgePort(
  options: ProbeRouterOptions,
  id: string,
): Promise<{ ok: true } | { ok: false; outcome: Outcome }> {
  try {
    if (!ROUTER_ID_PATTERN.test(id)) return { ok: false, outcome: 'bad-response' };
    const resolved = resolveWriteCtx(options);
    if (!resolved.ok) return resolved;
    const result = await writeSend(resolved.ctx, `${PATH_BRIDGE_PORTS}/${id}`, 'DELETE');
    if (!result.ok) return result;
    return expectWriteOk(result) ? { ok: true } : { ok: false, outcome: 'bad-response' };
  } catch {
    return { ok: false, outcome: 'unavailable' };
  }
}

/** Hapus entri DINAMIS `/rest/ip/arp` (entri statis dilewati; dipanggil `planSwitch` lewat task 4 setelah rotasi berhasil, supaya entri
 *  ARP ke interface lama tak bertahan). `GET` lalu `DELETE` berurutan (TAK paralel) per entri ber-`.id` sah;
 *  berhenti pada kegagalan DELETE PERTAMA (jurnal task 4 tetap mencerminkan "belum selesai" bila ini gagal di
 *  tengah). Daftar kosong = sukses tanpa `DELETE` apa pun. Tak pernah melempar. */
export async function clearArp(
  options: ProbeRouterOptions,
): Promise<{ ok: true } | { ok: false; outcome: Outcome }> {
  try {
    const resolved = resolveWriteCtx(options);
    if (!resolved.ok) return resolved;
    const { ctx } = resolved;
    const list = await writeSend(ctx, PATH_ARP, 'GET');
    if (!list.ok) return list;
    if (!Array.isArray(list.json)) return { ok: false, outcome: 'bad-response' };
    for (const entry of list.json) {
      if (!isRecord(entry)) continue;
      // Entri statis (`dynamic` false, boolean atau string RouterOS) dan binding DHCP-ARP milik operator TIDAK
      // dihapus (review PR 217-221): rotasi hanya membuang cache ARP dinamis ke interface lama.
      if (entry.dynamic === false || entry.dynamic === 'false') continue;
      const id = validObjectId(entry);
      if (id === null) continue;
      const result = await writeSend(ctx, `${PATH_ARP}/${id}`, 'DELETE');
      if (!result.ok) return result;
      if (!expectWriteOk(result)) return { ok: false, outcome: 'bad-response' };
    }
    return { ok: true };
  } catch {
    return { ok: false, outcome: 'unavailable' };
  }
}

/** Deteksi port komputer (G3): daftar keanggotaan host bridge (`GET PATH_BRIDGE_HOST`). Badan bukan array ->
 *  gagal tertutup, sama dengan `listInterfaces`. Tak pernah melempar. */
export async function listBridgeHosts(
  options: ProbeRouterOptions,
): Promise<
  | { ok: true; hosts: Array<{ bridge: string; mac: string; interface: string }> }
  | { ok: false; outcome: Outcome }
> {
  try {
    const resolved = resolveWriteCtx(options);
    if (!resolved.ok) return resolved;
    const result = await writeSend(resolved.ctx, PATH_BRIDGE_HOST, 'GET');
    if (!result.ok) return result;
    if (!Array.isArray(result.json)) return { ok: false, outcome: 'bad-response' };
    const hosts: Array<{ bridge: string; mac: string; interface: string }> = [];
    for (const entry of result.json) {
      if (!isRecord(entry)) continue;
      const bridge = entry.bridge;
      const mac = entry['mac-address'];
      const iface = entry['on-interface'];
      if (typeof bridge === 'string' && typeof mac === 'string' && typeof iface === 'string') {
        hosts.push({ bridge, mac, interface: iface });
      }
    }
    return { ok: true, hosts };
  } catch {
    return { ok: false, outcome: 'unavailable' };
  }
}
