// Kontrak murni bundel Country Lock (spek `docs/superpowers/specs/2026-11-28-country-lock-sync-bundel-design.md`
// §5.1-5.2): batas, validator nama jalur, penarik rujukan `/temp/...` dan `{placeholder}` dari skrip, dokumen
// pengaturan berskema 2 (profil per Merk), validasi draf sebelum terbit, dan bentuk string kanonik hash. Murni: tanpa `node:*`,
// `crypto`, DOM, atau `fetch`; sha256 dihitung pemanggil (server, web, desktop), modul ini hanya membentuk stringnya.

import { isWholeScriptIssue, prepareInjectScript } from './countrylock-inject-lines';
import { normalizeKey } from './items';
import { BIDI_RANGES, hasControlChars } from './text';

/** Batas isi berkas teks (skrip, pengaturan) per revisi. */
export const CL_TEXT_MAX_BYTES = 200 * 1024;
/** Batas berkas biner router (firmware, `.npk`, `.cfg`). */
export const CL_BINARY_MAX_BYTES = 64 * 1024 * 1024;
/** Ukuran potongan unggah biner; di bawah rute biner terbesar yang dikunci tes badan permintaan. */
export const CL_CHUNK_BYTES = 4 * 1024 * 1024;
/** Panjang maksimum nama jalur berkas di bundel. */
export const CL_PATH_MAX = 200;
/** Jumlah berkas hidup maksimum di draf. */
export const CL_FILES_MAX = 400;
/**
 * Batas panjang catatan `qc-files` satu bundel. RouterOS menyimpan utuh 60.000 karakter; selama sinkron catatan memuat
 * jalur bundel lama DAN baru, jadi satu bundel hanya boleh memakai setengahnya.
 */
export const CL_ROUTER_RECORD_MAX = 30_000;
/** Panjang maksimum kode firmware. */
export const FIRMWARE_CODE_MAX = 40;
/**
 * Batas ukuran JSON satu panggilan impor (byte UTF-8). Di bawah 1 MB agar muatan terburuk tetap jauh di bawah batas JSON
 * REST 2 MB (invarian `body.test.ts`); klien memecah impor yang lebih besar.
 */
export const CL_IMPORT_MAX_JSON_BYTES = 900_000;

/** Tujuh placeholder yang dikenal skrip (dijaga sama dengan `countrylock/src/script-template.ts` oleh tes paritas). */
export const PLACEHOLDER_NAMES: readonly string[] = [
  'ipTarget',
  'usernameTarget',
  'passwordTarget',
  'ipServer',
  'usernameServer',
  'passwordServer',
  'sshKey',
];

/** Jalur berkas dokumen pengaturan di bundel. */
export const SETTINGS_PATH = 'settings.json';

/** Peran berkas: pengaturan dan skrip dipakai komputer; `router` ditaruh di `/temp/<jalur>` router jump. */
export type ClFileRole = 'settings' | 'script' | 'router';

/** Jenis driver inject per profil Merk (Fase 1b): menentukan cara skrip dijalankan, bukan identitas Merk. */
export type ClDriver = 'mikrotik' | 'ubiquiti';

/** @deprecated Dipakai jalur desktop lama sampai Fase 2; pakai `ClDriver` (identitas Merk = id Merk di `ClProfile`). */
export type ClBrand = ClDriver;

// Nama perangkat cadangan Windows (tak dapat dipakai sebagai nama berkas, dengan atau tanpa ekstensi, tak peka huruf).
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])$/i;
// Karakter terlarang di nama berkas Windows; `:` juga menutup huruf drive (`C:`) dan alternate data stream (`a:b`).
const WINDOWS_FORBIDDEN = /[<>:"|?*]/;

/**
 * Pesan galat untuk nama jalur yang tak sah, atau `null` bila sah. Berkas bundel ditulis ke disk Windows oleh aplikasi
 * desktop, jadi nama yang berbahaya di Windows ditolak di sini: nama perangkat cadangan (CON, PRN, AUX, NUL, COM1-9,
 * LPT1-9) per bagian, bagian berakhir titik atau spasi, dan karakter `<>:"|?*`. Hanya dipakai saat MENULIS/menerbitkan;
 * berkas lama yang sudah tersimpan tetap terbaca dan `validateDraft` memberi galat `INVALID_PATH` saat diterbitkan.
 */
export function validateClPath(path: string): string | null {
  if (path === '') return 'Nama berkas kosong';
  if (path.length > CL_PATH_MAX) return `Nama berkas maksimal ${CL_PATH_MAX} karakter`;
  if (hasControlChars(path)) return 'Nama berkas memuat karakter kontrol';
  if (path.includes('\\')) return 'Nama berkas tidak boleh memuat garis miring terbalik';
  if (path.startsWith('/')) return 'Nama berkas tidak boleh diawali garis miring';
  for (const segment of path.split('/')) {
    if (segment === '') return 'Nama berkas tidak boleh punya bagian kosong';
    if (segment === '.' || segment === '..') return 'Nama berkas tidak boleh memuat . atau ..';
    if (WINDOWS_FORBIDDEN.test(segment)) {
      return 'Nama berkas tidak boleh memuat karakter < > : " | ? * (tidak sah di Windows)';
    }
    if (segment.endsWith('.') || segment.endsWith(' ')) {
      return 'Bagian nama berkas tidak boleh berakhir titik atau spasi (tidak sah di Windows)';
    }
    if (WINDOWS_RESERVED.test((segment.split('.')[0] ?? '').trimEnd())) {
      return 'Nama berkas memakai nama cadangan Windows (CON, PRN, AUX, NUL, COM1-9, LPT1-9)';
    }
  }
  return null;
}

/** Pesan untuk nama baru yang memuat karakter di luar daftar yang diizinkan. */
export const CL_NAME_MESSAGE =
  'Nama hanya boleh berisi huruf (A-Z), angka, titik, garis bawah (_), dan tanda hubung (-)';

const NEW_SEGMENT = /^[A-Za-z0-9._-]+$/;

/**
 * Aturan untuk nama BARU (membuat, unggah berkas baru, impor, folder): `validateClPath` ditambah daftar karakter yang aman
 * dipakai di rujukan skrip dan di router (spasi, kutip, kurung, koma, dan `;` memotong rujukan). Sengaja terpisah dari
 * `validateClPath`, yang juga dipakai pembaca manifest desktop: bundel dan berkas lama tetap terbaca.
 */
export function validateNewClPath(path: string): string | null {
  const problem = validateClPath(path);
  if (problem !== null) return problem;
  return path.split('/').every((segment) => NEW_SEGMENT.test(segment)) ? null : CL_NAME_MESSAGE;
}

/** Mengganti tiap karakter terlarang dengan `-` (garis miring dipertahankan sebagai pemisah folder). */
export function sanitizeClPath(path: string): string {
  return path.replace(/[^A-Za-z0-9._/-]/gu, '-');
}

/**
 * Nama pengganti saat `path` sudah terpakai ("Nama otomatis", spek 2026-12-04 §7.2): akhiran `-2`, `-3`, ... sebelum
 * ekstensi terakhir, sampai `taken` tak lagi mengenalinya. Folder dan nama berawalan titik tanpa ekstensi lain diberi
 * akhiran utuh di belakang. `taken` yang menentukan perbandingan (pemanggil membandingkan tanpa beda huruf besar/kecil).
 */
export function autoRenameClPath(
  path: string,
  taken: (candidate: string) => boolean,
  isFolder: boolean,
): string {
  const slash = path.lastIndexOf('/');
  const prefix = path.slice(0, slash + 1);
  const name = path.slice(slash + 1);
  const dot = isFolder ? -1 : name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const extension = dot > 0 ? name.slice(dot) : '';
  for (let index = 2; ; index += 1) {
    const candidate = `${prefix}${stem}-${index}${extension}`;
    if (!taken(candidate)) return candidate;
  }
}

/** Karakter kontrol yang ditolak di isi berkas teks: semua C0 kecuali tab, LF, dan CR. */
export function hasForbiddenControl(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) return true;
  }
  return false;
}

const BOM = 0xfeff;

/**
 * Karakter tersembunyi (spek 2026-12-04 §7.10): DEL, kontrol C1, pengatur arah teks, karakter tanpa lebar, dan pemisah
 * baris/paragraf Unicode. `U+FEFF` di awal berkas (BOM) dikecualikan oleh `hiddenCharLine`.
 */
const HIDDEN_RANGES: readonly (readonly [number, number])[] = [
  [0x7f, 0x9f],
  ...BIDI_RANGES,
  [0x200b, 0x200d],
  [0x2028, 0x2029],
  [0x2060, 0x2060],
  [BOM, BOM],
];

const isHidden = (code: number): boolean =>
  HIDDEN_RANGES.some(([from, to]) => code >= from && code <= to);

/** Pola semua karakter tersembunyi, agar editor menampilkannya sebagai tanda yang terlihat. */
export function hiddenCharPattern(): RegExp {
  const escaped = (code: number) => `\\u${code.toString(16).padStart(4, '0')}`;
  const body = HIDDEN_RANGES.map(([from, to]) =>
    from === to ? escaped(from) : `${escaped(from)}-${escaped(to)}`,
  ).join('');
  return new RegExp(`[${body}]`);
}

/** Nomor baris (mulai 1) karakter tersembunyi pertama, atau `null`. BOM di awal berkas bukan temuan. */
export function hiddenCharLine(text: string): number | null {
  let line = 1;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 0x0a || (code === 0x0d && text.charCodeAt(i + 1) !== 0x0a)) line += 1;
    else if (isHidden(code) && !(i === 0 && code === BOM)) return line;
  }
  return null;
}

/** Skrip area Komputer disimpan tanpa BOM awal: ia diketik atau dikirim baris demi baris (spek 2026-12-04 §7.10). */
export function stripBom(text: string): string {
  return text.charCodeAt(0) === BOM ? text.slice(1) : text;
}

export const hiddenCharMessage = (line: number): string =>
  `Baris ${line} memuat karakter tersembunyi`;

/**
 * Aturan "berkas teks" (spek 2026-12-04 §7.6) atas isi yang sudah terbukti UTF-8 sah: tanpa karakter kontrol selain tab,
 * LF, dan CR, tanpa karakter tersembunyi (§7.10), dan ukuran aslinya (`size`, byte) tak melebihi `CL_TEXT_MAX_BYTES`. Ekstensi berkas tidak dipakai. Pemanggil
 * yang membaca byte wajib memakai pembaca UTF-8 fatal yang mempertahankan BOM, agar isinya tersimpan sama persis.
 */
export function isClTextContent(text: string, size: number): boolean {
  return size <= CL_TEXT_MAX_BYTES && !hasForbiddenControl(text) && hiddenCharLine(text) === null;
}

/** Kunci perbandingan nama jalur (huruf kecil) untuk mendeteksi bentrok huruf besar/kecil. */
export function pathKey(path: string): string {
  return path.toLowerCase();
}

/** Area folder: berkas komputer (pengaturan, skrip) atau berkas router jump. Folder disimpan per area. */
export type ClArea = 'computer' | 'router';

/** Nama area untuk pesan dan tampilan. */
export const CL_AREA_LABELS: Record<ClArea, string> = {
  computer: 'Komputer',
  router: 'Router jump',
};

export function areaOfRole(role: ClFileRole): ClArea {
  return role === 'router' ? 'router' : 'computer';
}

/** Folder tempat sebuah jalur berada, dari yang terluar: `a/b/c` menjadi `['a', 'a/b']`. */
export function parentFolders(path: string): string[] {
  const segments = path.split('/');
  return segments.slice(1).map((_, index) => segments.slice(0, index + 1).join('/'));
}

/** Batas folder tersimpan: gabungan kedua area, tiap tingkat dihitung satu (spek 2026-12-04 §7.1). */
export const CL_FOLDERS_MAX = 20;
export const CL_FOLDERS_MESSAGE = `Paling banyak ${CL_FOLDERS_MAX} folder`;

/** Folder pada `paths` (beserta induknya) yang belum tersimpan di `area`; tak peka huruf besar/kecil, tanpa duplikat. */
export function missingFolders(
  paths: readonly string[],
  folders: readonly { area: ClArea; path: string }[],
  area: ClArea,
): string[] {
  const known = new Set(
    folders.filter((folder) => folder.area === area).map((folder) => pathKey(folder.path)),
  );
  const missing: string[] = [];
  for (const path of paths) {
    if (path === '') continue;
    for (const folder of [...parentFolders(path), path]) {
      if (known.has(pathKey(folder))) continue;
      known.add(pathKey(folder));
      missing.push(folder);
    }
  }
  return missing;
}

/** Menambah `added` folder ke `total` melewati batas; yang tak menambah folder selalu boleh, juga di atas batas. */
export function exceedsFolderLimit(total: number, added: number): boolean {
  return added > 0 && total + added > CL_FOLDERS_MAX;
}

/**
 * Menulis bagian folder pada `path` mengikuti penulisan folder yang sudah ada (`folders` dari area yang sama), agar satu
 * folder tak punya dua penulisan huruf besar/kecil. Nama terakhir tak pernah diubah.
 */
export function applyFolderCasing(path: string, folders: readonly string[]): string {
  const known = new Map(folders.map((folder) => [pathKey(folder), folder]));
  const segments = path.split('/');
  for (const [index, parent] of parentFolders(path).entries()) {
    const existing = known.get(pathKey(parent));
    if (existing !== undefined) segments.splice(0, index + 1, ...existing.split('/'));
  }
  return segments.join('/');
}

// `/temp/<jalur>` yang tidak didahului karakter jalur (agar `/disk/temp/x` tidak terhitung); jalur berhenti di spasi,
// kutip, titik koma, kurung, atau koma.
export const TEMP_REF_PATTERN = /(?<![\w.-])\/temp\/([^\s"'`;()[\]{}\\,]+)/g;

/** Membuang titik di akhir rujukan. Bukan regex `\.+$`: pada deretan titik panjang ia memakan waktu kuadratik. */
export function trimTrailingDots(raw: string): string {
  let end = raw.length;
  while (end > 0 && raw[end - 1] === '.') end -= 1;
  return raw.slice(0, end);
}

/** Jalur berkas dari rujukan `/temp/<jalur>` (termasuk `src-path=/temp/<jalur>`), tanpa duplikat, urut kemunculan. */
export function extractTempRefs(text: string): string[] {
  const found = new Set<string>();
  for (const match of text.matchAll(TEMP_REF_PATTERN)) {
    const name = trimTrailingDots(match[1] ?? '');
    if (name !== '') found.add(name);
  }
  return [...found];
}

/** Isi `{nama}` unik pada teks, urut kemunculan (nama tak dikenal ikut; pemanggil membandingkan dengan `PLACEHOLDER_NAMES`). */
export function extractPlaceholders(text: string): string[] {
  const found = new Set<string>();
  for (const match of text.matchAll(/\{([A-Za-z0-9_]+)\}/g)) {
    const name = match[1] ?? '';
    if (name !== '') found.add(name);
  }
  return [...found];
}

/** Merk Country Lock dari nama merk di Data Item (tak peka huruf besar/kecil dan spasi); `null` bila bukan Mikrotik/Ubiquiti. */
export function countryLockBrandOf(name: string): ClDriver | null {
  const key = normalizeKey(name);
  return key === 'mikrotik' || key === 'ubiquiti' ? key : null;
}

// --- Dokumen pengaturan (skema 2 atau 3, parser selalu mengeluarkan skema 3) ------------------------------------
// Menggantikan `config.QC` (spek §5.2). Tidak ada `folder`, `version`, `manualCredentialInput`, `sshKeys`, `interfaceList`,
// atau `interfaceComp`; daftar firmware ada di tabel firmware server, bukan di dokumen ini. Profil runtime mode dan
// keadaan router (`routerDesired`, `ClProfile.nat`, skema 3 — spek `2026-12-10-country-lock-router-desired-state-design.md`
// langkah 1) menyusul lewat kenaikan `schema` dan `minApp`.

/** Nama bridge di router jump (APA ADANYA, mis. "BridgeAll", "UBNTSingle"). */
export interface ClBridgeDesired {
  name: string;
}

/** Alamat IP (dengan prefix, mis. "192.168.88.2/24") yang harus ada pada satu bridge. */
export interface ClIpAddressDesired {
  address: string;
  /** Nama bridge; TIDAK divalidasi harus ada di `ClRouterDesired.bridges` di sini (urusan `validateDraft`). */
  bridge: string;
}

/**
 * DHCP Server; `poolLabel` hanya label tampilan — isi pool TIDAK disimpan di sini, melainkan dihitung lewat
 * `dhcpServerPoolRanges` (G3): untuk `'all'` dari `computeIpPool`, untuk `'mikrotik-only'` pool terkunci ke satu
 * alamat tetap (BUKAN hasil hitungan — spek induk §5.6: "mengunci Mikrotik ke 192.168.88.1 (terkunci)").
 */
export interface ClDhcpServerDesired {
  name: string;
  bridge: string;
  poolLabel: 'all' | 'mikrotik-only';
  /** Format RouterOS apa adanya, mis. "1m", "5s". */
  leaseTime: string;
  /** Alamat IPv4 terkunci; wajib diisi (dan harus IPv4 sah) bila `poolLabel === 'mikrotik-only'`, tidak berlaku (harus kosong) untuk `'all'`. */
  lockedAddress?: string;
}

/** DHCP Network; subnet (dengan prefix) dan gateway. */
export interface ClDhcpNetworkDesired {
  network: string;
  gateway: string;
}

/** Keadaan router jump yang diinginkan (bridge, IP Address, DHCP Server/Network); IP Pool TIDAK disimpan di sini (G3). */
export interface ClRouterDesired {
  bridges: ClBridgeDesired[];
  addresses: ClIpAddressDesired[];
  dhcpServers: ClDhcpServerDesired[];
  dhcpNetworks: ClDhcpNetworkDesired[];
}

/** NAT src/dst per profil Merk; `null` = tidak ada NAT jenis itu (mis. Mikrotik biasanya tanpa NAT). */
export interface ClNat {
  srcNat: { dstAddress: string; outInterface: string; toAddresses: string } | null;
  dstNat: { dstAddress: string; toAddresses: string } | null;
}

/**
 * Nama bridge/pool yang sudah diputuskan DIBUANG dari router nyata (spek §3): tidak boleh dipakai lagi di
 * `routerDesired.bridges[].name` atau `dhcpServers[].name` pada draf baru (ditegakkan `validateDraft`, bukan di sini).
 */
export const DISCARD_NAMES: readonly string[] = [
  'BridgeMikrotik',
  'BridgeNet',
  'pool1',
  'dhcp_pool3',
];

export interface ClMode {
  /** IP perangkat target; hanya bermakna di mode single (kosong di multi). */
  ip: string;
  /** Nilai placeholder `{ipServer}`. */
  ipServer: string;
  connectVia: 'Target' | 'Server';
  interfaceBridge: string;
}

/** Profil per Merk (berkunci id Merk di Data Item): driver inject, kredensial bawaan target, tautan web, dan profil mode. */
export interface ClProfile {
  /** Id Merk (`brands.id`, maks. 100 karakter). */
  brandId: string;
  driver: ClDriver;
  /** Kredensial bawaan target. */
  username: string;
  password: string;
  /** Templat tautan web perangkat (memuat `{ip}`). */
  web: string;
  modes: { single: ClMode; multi: ClMode };
  /** NAT src/dst untuk Merk ini (skema 3). */
  nat: ClNat;
}

export interface ClSettings {
  schema: 3;
  /** Router jump: alamat, kredensial, dan nama bridge. */
  router: { ip: string; username: string; password: string; interfaceBridge: string };
  /** Keadaan router jump yang diinginkan (skema 3): bridge, IP Address, DHCP Server/Network. */
  routerDesired: ClRouterDesired;
  /** Jaringan komputer yang diharapkan. */
  network: { computerIp: string; prefixLength: number };
  profiles: ClProfile[];
}

/** Panjang maksimum id Merk (= kolom `brands.id`). */
export const BRAND_ID_MAX = 100;
const SETTINGS_V1_MESSAGE = 'Pengaturan masih berskema lama; simpan ulang lewat halaman Pengaturan';

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isIpv4(value: string): boolean {
  const parts = value.split('.');
  if (parts.length !== 4) return false;
  return parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255);
}

/** IPv4 -> bilangan 0..2^32-1; pemanggil memvalidasi `isIpv4` dulu. Pakai aritmetika biasa, bukan bitwise (aman di 32 bit). */
function ipv4ToInt(value: string): number {
  return value.split('.').reduce((acc, part) => acc * 256 + Number(part), 0);
}

/** `ipv4ToInt`, tapi `null` bila bukan IPv4 yang sah (dipakai untuk menyaring `exclude` yang sampah). */
function tryIpv4ToInt(value: string): number | null {
  return isIpv4(value) ? ipv4ToInt(value) : null;
}

function intToIpv4(value: number): string {
  return [24, 16, 8, 0].map((shift) => Math.floor(value / 2 ** shift) % 256).join('.');
}

/** Alamat + panjang prefix dari CIDR (`A.B.C.D/N`, N 0-32); `null` bila bentuknya tak sah. */
function parseAddressPrefix(subnet: string): { value: number; prefix: number } | null {
  const slash = subnet.indexOf('/');
  if (slash < 0) return null;
  const address = subnet.slice(0, slash);
  const prefixText = subnet.slice(slash + 1);
  if (!isIpv4(address) || !/^\d{1,2}$/.test(prefixText)) return null;
  const prefix = Number(prefixText);
  if (prefix < 0 || prefix > 32) return null;
  return { value: ipv4ToInt(address), prefix };
}

/** Alamat/prefix CIDR -> host pertama/terakhir dalam subnet; `null` bila bentuknya tak sah. */
function parseCidr(subnet: string): { first: number; last: number } | null {
  const parsed = parseAddressPrefix(subnet);
  if (parsed === null) return null;
  const { value, prefix } = parsed;
  // /32: satu alamat saja, tanpa network/broadcast terpisah (formula umum di bawah akan terbalik untuk kasus ini).
  if (prefix === 32) return { first: value, last: value };
  const blockSize = 2 ** (32 - prefix);
  const network = Math.floor(value / blockSize) * blockSize;
  return { first: network + 1, last: network + blockSize - 2 };
}

function formatIpRange(first: number, last: number): string {
  return first === last ? intToIpv4(first) : `${intToIpv4(first)}-${intToIpv4(last)}`;
}

/** Alamat/prefix CIDR -> string network kanonik (`A.B.C.0/N`-style, prefix dipertahankan); `null` bila tak sah. */
function networkAddressOf(subnet: string): string | null {
  const parsed = parseAddressPrefix(subnet);
  if (parsed === null) return null;
  const { value, prefix } = parsed;
  if (prefix === 32) return `${intToIpv4(value)}/32`;
  const blockSize = 2 ** (32 - prefix);
  const network = Math.floor(value / blockSize) * blockSize;
  return `${intToIpv4(network)}/${prefix}`;
}

/** Bagian alamat sebelum `/` (tanpa prefix); nilai tanpa `/` dikembalikan apa adanya. */
function bareAddress(cidr: string): string {
  const slash = cidr.indexOf('/');
  return slash < 0 ? cidr : cidr.slice(0, slash);
}

/**
 * Rentang RouterOS (`ranges=`) untuk subnet CIDR dikurangi alamat yang dikecualikan (di luar subnet diabaikan).
 * Subnet/alamat tak sah -> `''` (dipakai form admin saat mengetik; tidak melempar). Tanpa pengecualian yang jatuh di
 * subnet -> satu rentang penuh `host-pertama-host-terakhir`. Semua host terkecualikan -> `''`.
 */
export function computeIpPool(subnet: string, exclude: string[]): string {
  const parsed = parseCidr(subnet);
  if (parsed === null) return '';
  const { first, last } = parsed;
  if (first > last) return '';
  const excluded = new Set<number>();
  for (const address of exclude) {
    const value = tryIpv4ToInt(address);
    if (value !== null && value >= first && value <= last) excluded.add(value);
  }
  const sorted = [...excluded].sort((a, b) => a - b);
  const ranges: string[] = [];
  let start = first;
  for (const value of sorted) {
    if (start <= value - 1) ranges.push(formatIpRange(start, value - 1));
    start = value + 1;
  }
  if (start <= last) ranges.push(formatIpRange(start, last));
  return ranges.join(',');
}

class SettingsError extends Error {}

function text(node: Json, key: string, where: string): string {
  const value = node[key];
  if (typeof value !== 'string') throw new SettingsError(`${where}.${key} harus berupa teks`);
  return value;
}

function ip(node: Json, key: string, where: string, allowEmpty: boolean): string {
  const value = text(node, key, where);
  if (value === '' && allowEmpty) return value;
  if (!isIpv4(value)) throw new SettingsError(`${where}.${key} bukan alamat IPv4 yang sah`);
  return value;
}

function bridge(node: Json, where: string): string {
  const value = text(node, 'interfaceBridge', where);
  if (value.trim() === '' || hasControlChars(value)) {
    throw new SettingsError(`${where}.interfaceBridge wajib diisi`);
  }
  return value;
}

/** Teks wajib non-kosong tanpa karakter kontrol (pola sama dengan `bridge()`, untuk field `routerDesired`/`nat`). */
function nonEmptyText(node: Json, key: string, where: string): string {
  const value = text(node, key, where);
  if (value.trim() === '' || hasControlChars(value)) {
    throw new SettingsError(`${where}.${key} wajib diisi`);
  }
  return value;
}

function object(parent: Json, key: string, where: string): Json {
  const value = parent[key];
  if (!isObject(value))
    throw new SettingsError(`${where === '' ? key : `${where}.${key}`} harus berupa objek`);
  return value;
}

function parseMode(parent: Json, key: 'single' | 'multi', where: string): ClMode {
  const here = `${where}.modes.${key}`;
  const node = object(object(parent, 'modes', where), key, `${where}.modes`);
  const connectVia = node.connectVia;
  if (connectVia !== 'Target' && connectVia !== 'Server') {
    throw new SettingsError(`${here}.connectVia harus Target atau Server`);
  }
  return {
    ip: ip(node, 'ip', here, true),
    ipServer: ip(node, 'ipServer', here, false),
    connectVia,
    interfaceBridge: bridge(node, here),
  };
}

const DRIVERS: readonly ClDriver[] = ['mikrotik', 'ubiquiti'];

function parseWeb(node: Json, where: string): string {
  const web = text(node, 'web', where);
  if (web !== '' && !web.includes('{ip}')) {
    throw new SettingsError(`${where}.web harus memuat {ip}`);
  }
  return web;
}

function parseRouterNetwork(root: Json): {
  router: ClSettings['router'];
  network: ClSettings['network'];
} {
  const router = object(root, 'router', '');
  const network = object(root, 'network', '');
  const prefixLength = network.prefixLength;
  if (
    typeof prefixLength !== 'number' ||
    !Number.isInteger(prefixLength) ||
    prefixLength < 1 ||
    prefixLength > 32
  ) {
    throw new SettingsError('network.prefixLength harus bilangan bulat 1-32');
  }
  return {
    router: {
      ip: ip(router, 'ip', 'router', false),
      username: text(router, 'username', 'router'),
      password: text(router, 'password', 'router'),
      interfaceBridge: bridge(router, 'router'),
    },
    network: { computerIp: ip(network, 'computerIp', 'network', false), prefixLength },
  };
}

function emptyRouterDesired(): ClRouterDesired {
  return { bridges: [], addresses: [], dhcpServers: [], dhcpNetworks: [] };
}

function defaultNat(): ClNat {
  return { srcNat: null, dstNat: null };
}

/** Daftar opsional `node[key]`; bawaan `[]` bila key tak ada. Tiap item diurai lewat `parseItem`. */
function parseOptionalList<T>(
  node: Json,
  key: string,
  where: string,
  parseItem: (item: Json, itemWhere: string) => T,
): T[] {
  const value = node[key];
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new SettingsError(`${where}.${key} harus berupa daftar`);
  return value.map((item, index) => {
    const itemWhere = `${where}.${key}[${index}]`;
    if (!isObject(item)) throw new SettingsError(`${itemWhere} harus berupa objek`);
    return parseItem(item, itemWhere);
  });
}

function parseBridgeDesired(item: Json, where: string): ClBridgeDesired {
  return { name: nonEmptyText(item, 'name', where) };
}

function parseIpAddressDesired(item: Json, where: string): ClIpAddressDesired {
  return {
    address: nonEmptyText(item, 'address', where),
    bridge: nonEmptyText(item, 'bridge', where),
  };
}

function parseDhcpServerDesired(item: Json, where: string): ClDhcpServerDesired {
  const poolLabel = item.poolLabel;
  if (poolLabel !== 'all' && poolLabel !== 'mikrotik-only') {
    throw new SettingsError(`${where}.poolLabel harus all atau mikrotik-only`);
  }
  const name = nonEmptyText(item, 'name', where);
  const bridge = nonEmptyText(item, 'bridge', where);
  const leaseTime = nonEmptyText(item, 'leaseTime', where);
  const lockedAddressValue = item.lockedAddress;
  if (poolLabel === 'mikrotik-only') {
    if (typeof lockedAddressValue !== 'string' || !isIpv4(lockedAddressValue)) {
      throw new SettingsError(
        `${where}.lockedAddress wajib berupa alamat IPv4 yang sah bila poolLabel mikrotik-only`,
      );
    }
    return { name, bridge, poolLabel, leaseTime, lockedAddress: lockedAddressValue };
  }
  if (lockedAddressValue !== undefined) {
    throw new SettingsError(`${where}.lockedAddress tidak berlaku untuk poolLabel all`);
  }
  return { name, bridge, poolLabel, leaseTime };
}

function parseDhcpNetworkDesired(item: Json, where: string): ClDhcpNetworkDesired {
  return {
    network: nonEmptyText(item, 'network', where),
    gateway: nonEmptyText(item, 'gateway', where),
  };
}

/**
 * `routerDesired` dari akar dokumen; bawaan semua larik kosong bila key `routerDesired` tak ada di `root` (skema 2
 * lama otomatis terbaca sebagai default kosong, tanpa fungsi upgrade terpisah). Hanya parsing bentuk: `bridge` pada
 * address/dhcpServer TIDAK diperiksa harus ada di `bridges[]` di sini (urusan `validateDraft`).
 */
function parseRouterDesired(root: Json, where: string): ClRouterDesired {
  const value = root.routerDesired;
  if (value === undefined) return emptyRouterDesired();
  const here = where === '' ? 'routerDesired' : `${where}.routerDesired`;
  if (!isObject(value)) throw new SettingsError(`${here} harus berupa objek`);
  return {
    bridges: parseOptionalList(value, 'bridges', here, parseBridgeDesired),
    addresses: parseOptionalList(value, 'addresses', here, parseIpAddressDesired),
    dhcpServers: parseOptionalList(value, 'dhcpServers', here, parseDhcpServerDesired),
    dhcpNetworks: parseOptionalList(value, 'dhcpNetworks', here, parseDhcpNetworkDesired),
  };
}

/** Subnet kanonik alamat pertama pada `bridge`; `null` bila tak ada alamat atau alamatnya tanpa prefix. */
function bridgeSubnet(routerDesired: ClRouterDesired, bridge: string): string | null {
  const address = routerDesired.addresses.find((item) => item.bridge === bridge);
  return address === undefined ? null : networkAddressOf(address.address);
}

/**
 * Rentang pool satu DHCP Server, dipakai pratinjau IP Pool read-only (Task 4). `poolLabel === 'mikrotik-only'`: pool
 * terkunci ke `lockedAddress` APA ADANYA, alamat TELANJANG tanpa notasi CIDR (BUKAN hasil hitungan — spek induk
 * §5.6, "mengunci Mikrotik ke 192.168.88.1 (terkunci)"; RouterOS `ranges=` tidak pernah memakai `/N`, selalu satu
 * alamat atau rentang bergaris-hubung, sama seperti pool `ALL`); `null` bila `lockedAddress` tak ada atau tak sah.
 * `poolLabel === 'all'`: subnet = `address` pertama di `routerDesired.addresses` yang `bridge`-nya = `server.bridge`, lalu
 * `computeIpPool` dengan `exclude` = semua `routerDesired.addresses[].address` (tanpa prefix) + `computerIp`. `null` bila
 * tak ada address yang cocok atau alamatnya tanpa prefix. DHCP Network TIDAK disyaratkan (K5 spek keadaan router):
 * ketiadaannya dilaporkan `validateDraft`, bukan mengosongkan pool.
 */
export function dhcpServerPoolRanges(
  settings: Pick<ClSettings, 'routerDesired' | 'network'>,
  server: ClDhcpServerDesired,
): string | null {
  if (server.poolLabel === 'mikrotik-only') {
    const locked = server.lockedAddress;
    return locked !== undefined && isIpv4(locked) ? locked : null;
  }
  const { routerDesired, network } = settings;
  const subnet = bridgeSubnet(routerDesired, server.bridge);
  if (subnet === null) return null;
  const exclude = [
    ...routerDesired.addresses.map((item) => bareAddress(item.address)),
    network.computerIp,
  ];
  return computeIpPool(subnet, exclude);
}

/** `srcNat` opsional di dalam `nat`: `null` bila key tak ada atau `null`; bila ada, semua field wajib. */
function parseSrcNat(node: Json, where: string): ClNat['srcNat'] {
  const value = node.srcNat;
  if (value === undefined || value === null) return null;
  if (!isObject(value)) throw new SettingsError(`${where}.srcNat harus berupa objek atau null`);
  return {
    dstAddress: nonEmptyText(value, 'dstAddress', `${where}.srcNat`),
    outInterface: nonEmptyText(value, 'outInterface', `${where}.srcNat`),
    toAddresses: nonEmptyText(value, 'toAddresses', `${where}.srcNat`),
  };
}

/** `dstNat` opsional di dalam `nat`: `null` bila key tak ada atau `null`; bila ada, semua field wajib. */
function parseDstNat(node: Json, where: string): ClNat['dstNat'] {
  const value = node.dstNat;
  if (value === undefined || value === null) return null;
  if (!isObject(value)) throw new SettingsError(`${where}.dstNat harus berupa objek atau null`);
  return {
    dstAddress: nonEmptyText(value, 'dstAddress', `${where}.dstNat`),
    toAddresses: nonEmptyText(value, 'toAddresses', `${where}.dstNat`),
  };
}

/** `nat` profil (berisi `srcNat`/`dstNat`); bawaan `{srcNat:null,dstNat:null}` bila key `nat` tak ada atau `null`. */
function parseNat(node: Json, where: string): ClNat {
  const natValue = node.nat;
  if (natValue === undefined || natValue === null) return defaultNat();
  if (!isObject(natValue)) throw new SettingsError(`${where}.nat harus berupa objek`);
  const here = `${where}.nat`;
  return { srcNat: parseSrcNat(natValue, here), dstNat: parseDstNat(natValue, here) };
}

function parseProfile(node: Json, where: string): ClProfile {
  const brandId = text(node, 'brandId', where);
  if (brandId === '') throw new SettingsError(`${where}.brandId wajib diisi`);
  if (brandId.length > BRAND_ID_MAX) {
    throw new SettingsError(`${where}.brandId maksimal ${BRAND_ID_MAX} karakter`);
  }
  const driver = node.driver;
  if (driver !== 'mikrotik' && driver !== 'ubiquiti') {
    throw new SettingsError(`${where}.driver harus mikrotik atau ubiquiti`);
  }
  return {
    brandId,
    driver,
    username: text(node, 'username', where),
    password: text(node, 'password', where),
    web: parseWeb(node, where),
    modes: { single: parseMode(node, 'single', where), multi: parseMode(node, 'multi', where) },
    nat: parseNat(node, where),
  };
}

function parseJsonObject(source: string): { ok: true; root: Json } | { ok: false; error: string } {
  let root: unknown;
  try {
    root = JSON.parse(source);
  } catch {
    return { ok: false, error: 'settings.json bukan JSON yang valid' };
  }
  if (!isObject(root)) return { ok: false, error: 'settings.json harus berupa objek JSON' };
  return { ok: true, root };
}

/**
 * Pengurai skema 2 ATAU 3 tanpa menolak `brandId` kembar (dipakai `validateDraft` agar kembar menjadi
 * `PROFILE_DUPLICATE`, bukan `SETTINGS_INVALID`); `parseSettingsFile` menolaknya. Skema 2 lama (tanpa `routerDesired`
 * di root atau `nat` per profil) terbaca dengan default kosong lewat `parseRouterDesired`/`parseNat` (tanpa fungsi
 * upgrade terpisah, berbeda dari skema 1 -> 2 yang butuh data Merk eksternal). Hasil SELALU `schema: 3`.
 */
function parseSettingsLenient(
  source: string,
): { ok: true; settings: ClSettings } | { ok: false; error: string } {
  const parsed = parseJsonObject(source);
  if (!parsed.ok) return parsed;
  const root = parsed.root;
  try {
    if (root.schema === 1) throw new SettingsError(SETTINGS_V1_MESSAGE);
    if (root.schema !== 2 && root.schema !== 3) throw new SettingsError('schema harus 2 atau 3');
    const { router, network } = parseRouterNetwork(root);
    const routerDesired = parseRouterDesired(root, '');
    const list = root.profiles;
    if (!Array.isArray(list)) throw new SettingsError('profiles harus berupa daftar');
    const profiles = list.map((item, index) => {
      const where = `profiles[${index}]`;
      if (!isObject(item)) throw new SettingsError(`${where} harus berupa objek`);
      return parseProfile(item, where);
    });
    return { ok: true, settings: { schema: 3, router, routerDesired, network, profiles } };
  } catch (error) {
    if (error instanceof SettingsError) return { ok: false, error: error.message };
    throw error;
  }
}

function duplicateBrandIds(profiles: ClProfile[]): string[] {
  const seen = new Set<string>();
  const duplicates: string[] = [];
  for (const profile of profiles) {
    if (seen.has(profile.brandId) && !duplicates.includes(profile.brandId)) {
      duplicates.push(profile.brandId);
    }
    seen.add(profile.brandId);
  }
  return duplicates;
}

/** Mengurai dan memvalidasi isi `settings.json` (skema 2 atau 3; hasil selalu skema 3). Kunci tak dikenal diabaikan. */
export function parseSettingsFile(
  source: string,
): { ok: true; settings: ClSettings } | { ok: false; error: string } {
  const parsed = parseSettingsLenient(source);
  if (!parsed.ok) return parsed;
  const index = parsed.settings.profiles.findIndex(
    (profile, at, all) => all.findIndex((other) => other.brandId === profile.brandId) !== at,
  );
  if (index >= 0)
    return { ok: false, error: `profiles[${index}].brandId kembar dengan profil lain` };
  return parsed;
}

/** Router jump dan jaringan dari `settings.json` skema 1 atau 2 (pembanding `ADDRESS_CHANGED`); `null` bila tak terbaca. */
export function readRouterNetwork(
  source: string,
): { router: ClSettings['router']; network: ClSettings['network'] } | null {
  const parsed = parseJsonObject(source);
  if (!parsed.ok) return null;
  try {
    return parseRouterNetwork(parsed.root);
  } catch (error) {
    if (error instanceof SettingsError) return null;
    throw error;
  }
}

function parseLegacyBrand(root: Json, driver: ClDriver): Omit<ClProfile, 'brandId'> {
  const where = `brands.${driver}`;
  const node = object(object(root, 'brands', ''), driver, 'brands');
  const label = text(node, 'label', where).trim();
  if (label === '') throw new SettingsError(`${where}.label wajib diisi`);
  return {
    driver,
    username: text(node, 'username', where),
    password: text(node, 'password', where),
    web: parseWeb(node, where),
    modes: { single: parseMode(node, 'single', where), multi: parseMode(node, 'multi', where) },
    nat: defaultNat(),
  };
}

/**
 * Mengubah `settings.json` skema 1 menjadi skema 3: satu profil untuk tiap driver yang punya id Merk di
 * `brandIdByDriver` (driver tanpa id dilewati); `label` dibuang, nilai lain disalin. Skema 1 tak punya `routerDesired`
 * atau `nat`, jadi keduanya default kosong (sama seperti skema 2 lama lewat `parseSettingsLenient`).
 */
export function upgradeSettingsV1(
  source: string,
  brandIdByDriver: Partial<Record<ClDriver, string>>,
): { ok: true; settings: ClSettings } | { ok: false; error: string } {
  const parsed = parseJsonObject(source);
  if (!parsed.ok) return parsed;
  const root = parsed.root;
  try {
    if (root.schema !== 1) throw new SettingsError('schema harus 1');
    const { router, network } = parseRouterNetwork(root);
    const profiles: ClProfile[] = [];
    for (const driver of DRIVERS) {
      const legacy = parseLegacyBrand(root, driver);
      const brandId = brandIdByDriver[driver];
      if (brandId === undefined) continue;
      if (brandId === '' || brandId.length > BRAND_ID_MAX) {
        throw new SettingsError(`Id Merk untuk ${driver} tidak sah`);
      }
      profiles.push({ brandId, ...legacy });
    }
    if (duplicateBrandIds(profiles).length > 0) {
      throw new SettingsError('Dua driver tidak boleh memakai Merk yang sama');
    }
    return {
      ok: true,
      settings: { schema: 3, router, routerDesired: emptyRouterDesired(), network, profiles },
    };
  } catch (error) {
    if (error instanceof SettingsError) return { ok: false, error: error.message };
    throw error;
  }
}

/** Driver profil Merk itu; `null` bila Merk belum punya profil. */
export function driverOf(settings: ClSettings, brandId: string): ClDriver | null {
  return settings.profiles.find((profile) => profile.brandId === brandId)?.driver ?? null;
}

// --- Validasi draf -------------------------------------------------------------------------------------------------

export interface ClDraftFile {
  path: string;
  role: ClFileRole;
  sha256: string;
  size: number;
  /** Isi berkas teks (settings, skrip); kosong untuk biner. */
  text?: string;
}

export interface ClFirmwareRef {
  /** Id Merk pemilik firmware (harus punya profil di settings.json). */
  brandId: string;
  code: string;
  scriptPath: string | null;
}

export interface ClIssue {
  severity: 'error' | 'warning';
  code: string;
  path?: string;
  message: string;
  /** Hanya `TEMP_REF_MISSING`: jalur rujukan `/temp/<ref>` yang tidak ada berkasnya. */
  ref?: string;
}

// Awal `/ip arp remove [find ...]`; isinya (sampai `]` pertama) diperiksa apakah memfilter menurut alamat.
const ARP_REMOVE_OPENING = /\/ip\s+arp\s+remove\s+\[\s*find\b/gi;

function flushesArpGlobally(script: string): boolean {
  let consumed = 0;
  for (const match of script.matchAll(ARP_REMOVE_OPENING)) {
    // Perintah yang berada di dalam kurung sebelumnya adalah bagian isi kurung itu.
    if (match.index < consumed) continue;
    const from = match.index + match[0].length;
    // Bukan `[^\]]*\]` di regex: tanpa `]`, teks dibaca sampai habis dari tiap perintah (waktu kuadratik).
    const close = script.indexOf(']', from);
    if (close === -1) return false;
    if (!/\baddress\s*=/i.test(script.slice(from, close))) return true;
    consumed = close + 1;
  }
  return false;
}

/** Hasil analisis isi satu skrip (murni; dipakai server saat terbit dan editor web untuk peringatan langsung). */
export interface ScriptAnalysis {
  /** `{nama}` unik urut kemunculan; `known` = termasuk `PLACEHOLDER_NAMES`. */
  placeholders: { name: string; known: boolean }[];
  /** Jalur berkas router dari rujukan `/temp/<jalur>`. */
  tempRefs: string[];
  /** Ada `/ip arp remove [find]` tanpa filter alamat. */
  arpFlushGlobal: boolean;
  /** Baris pertama yang memuat karakter tersembunyi (spek 2026-12-04 §7.10), atau `null`. */
  hiddenLine: number | null;
}

export function analyzeScript(text: string): ScriptAnalysis {
  const known = new Set(PLACEHOLDER_NAMES);
  return {
    placeholders: extractPlaceholders(text).map((name) => ({ name, known: known.has(name) })),
    tempRefs: extractTempRefs(text),
    arpFlushGlobal: flushesArpGlobally(text),
    hiddenLine: hiddenCharLine(text),
  };
}

/**
 * Temuan satu skrip dari hasil `analyzeScript`: `SCRIPT_HIDDEN_CHAR` (error; karakter tersembunyi), `PLACEHOLDER_UNKNOWN`
 * (error), `TEMP_REF_MISSING` (error; rujukan
 * `/temp/<jalur>` bukan jalur LENGKAP berkas router mana pun di `routerPaths`, peka huruf besar/kecil), dan
 * `ARP_FLUSH_GLOBAL` (warning).
 */
export function scriptIssues(
  path: string,
  analysis: ScriptAnalysis,
  routerPaths: ReadonlySet<string>,
): ClIssue[] {
  const issues: ClIssue[] = [];
  if (analysis.hiddenLine !== null) {
    issues.push({
      severity: 'error',
      code: 'SCRIPT_HIDDEN_CHAR',
      path,
      message: hiddenCharMessage(analysis.hiddenLine),
    });
  }
  for (const placeholder of analysis.placeholders) {
    if (placeholder.known) continue;
    issues.push({
      severity: 'error',
      code: 'PLACEHOLDER_UNKNOWN',
      path,
      message: `Placeholder {${placeholder.name}} tidak dikenal`,
    });
  }
  for (const name of analysis.tempRefs) {
    if (routerPaths.has(name)) continue;
    issues.push({
      severity: 'error',
      code: 'TEMP_REF_MISSING',
      path,
      ref: name,
      message: `Skrip merujuk /temp/${name} tetapi berkas router itu tidak ada di bundel`,
    });
  }
  if (analysis.arpFlushGlobal) {
    issues.push({
      severity: 'warning',
      code: 'ARP_FLUSH_GLOBAL',
      path,
      message:
        'Skrip menghapus semua entri ARP (/ip arp remove [find]) tanpa filter alamat; inject paralel bisa saling mengganggu',
    });
  }
  return issues;
}

/**
 * Cara inject tiap skrip yang dipakai firmware, menurut profil Merk di `settings.json`: kunci = `pathKey(scriptPath)`,
 * nilai = driver unik berurutan tetap. Firmware tanpa skrip atau profil dilewati; pengaturan tak terbaca = kosong.
 */
export function scriptDriversOf(
  files: readonly ClDraftFile[],
  firmwares: readonly ClFirmwareRef[],
): Record<string, ClDriver[]> {
  const document = files.find((file) => pathKey(file.path) === pathKey(SETTINGS_PATH));
  if (document?.role !== 'settings' || document.text === undefined) return {};
  const parsed = parseSettingsLenient(document.text);
  if (!parsed.ok) return {};
  const used = new Map<string, Set<ClDriver>>();
  for (const firmware of firmwares) {
    const driver = driverOf(parsed.settings, firmware.brandId);
    if (firmware.scriptPath === null || driver === null) continue;
    const key = pathKey(firmware.scriptPath);
    used.set(key, (used.get(key) ?? new Set()).add(driver));
  }
  return Object.fromEntries(
    [...used].map(([key, drivers]) => [key, DRIVERS.filter((driver) => drivers.has(driver))]),
  );
}

/** Cara inject skrip di `path` menurut hasil `scriptDriversOf`; kosong bila skrip itu tak dipakai firmware. */
export function driversOfScript(
  scriptDrivers: Readonly<Record<string, readonly ClDriver[]>> | undefined,
  path: string,
): readonly ClDriver[] {
  const key = pathKey(path);
  // Kunci berasal dari nama berkas: nama seperti `constructor` tak boleh membaca properti bawaan objek.
  return scriptDrivers !== undefined && Object.hasOwn(scriptDrivers, key)
    ? (scriptDrivers[key] ?? [])
    : [];
}

const DRIVER_LABELS: Record<ClDriver, string> = { mikrotik: 'Mikrotik', ubiquiti: 'Ubiquiti' };

/**
 * Temuan `SCRIPT_NOT_SENDABLE` (error): baris yang tak dapat dikirim satu per satu (`prepareInjectScript`, spek
 * 2026-12-05 §5.6), satu per baris per cara inject. Satu-satunya pembentuknya, dipakai Terbitkan dan editor web.
 */
export function sendableIssues(
  path: string,
  text: string,
  drivers: readonly ClDriver[],
): ClIssue[] {
  return drivers.flatMap((driver) => {
    const result = prepareInjectScript(text, driver);
    if (result.ok) return [];
    return result.issues.map(
      (issue): ClIssue => ({
        severity: 'error',
        code: 'SCRIPT_NOT_SENDABLE',
        path,
        message: `${isWholeScriptIssue(issue) ? '' : `Baris ${issue.line}: `}${issue.message} (cara inject ${DRIVER_LABELS[driver]})`,
      }),
    );
  });
}

/** Router jump dan jaringan bundel terbit sebelumnya, pembanding peringatan `ADDRESS_CHANGED` (lihat `readRouterNetwork`). */
export interface ClPreviousBundle {
  router: ClSettings['router'];
  network: ClSettings['network'];
}

function addressChanges(
  path: string,
  before: ClPreviousBundle,
  after: ClPreviousBundle,
): ClIssue[] {
  const issues: ClIssue[] = [];
  if (before.router.ip !== after.router.ip) {
    issues.push({
      severity: 'warning',
      code: 'ADDRESS_CHANGED',
      path,
      message: `Alamat router berubah dari ${before.router.ip} ke ${after.router.ip}. Router yang sudah terpasang masih memakai alamat lama (${before.router.ip}), jadi komputer tidak akan menjangkaunya sampai router diatur ulang; skrip yang memakai {ipServer} perlu diperiksa`,
    });
  }
  if (before.network.computerIp !== after.network.computerIp) {
    issues.push({
      severity: 'warning',
      code: 'ADDRESS_CHANGED',
      path,
      message: `IP komputer berubah dari ${before.network.computerIp} ke ${after.network.computerIp}. Komputer operator harus pindah segmen/alamat ini, dan router yang terpasang masih mengenal alamat lama`,
    });
  }
  if (before.router.interfaceBridge !== after.router.interfaceBridge) {
    issues.push({
      severity: 'warning',
      code: 'ADDRESS_CHANGED',
      path,
      message: `Nama bridge router berubah dari ${before.router.interfaceBridge} ke ${after.router.interfaceBridge}. Router yang sudah terpasang masih memakai nama lama, sehingga skrip bisa gagal mencari bridge`,
    });
  }
  return issues;
}

export const NOT_IN_BUNDLE_CODE = 'NOT_IN_BUNDLE';

const UNUSED_SCRIPT_REASON = 'belum dipasang ke firmware mana pun';
const UNUSED_ROUTER_REASON = 'tidak dirujuk skrip atau berkas router yang ikut bundel';

export interface ClBundleMembership {
  /** Jalur persis berkas draf yang ikut bundel. */
  included: ReadonlySet<string>;
  /** Berkas draf yang tidak ikut, urut jalur. */
  excluded: { path: string; role: ClFileRole; reason: string }[];
}

/**
 * Jalur berkas router yang terjangkau dari rujukan `/temp/<jalur>` di `texts`, berantai lewat berkas teks router yang
 * terjangkau. Tiap berkas dikunjungi sekali, jadi rujukan melingkar berhenti sendiri.
 */
function reachableRouterPaths(
  texts: readonly string[],
  files: readonly ClDraftFile[],
  refsOf: (text: string) => readonly string[] = extractTempRefs,
): Set<string> {
  const routerText = new Map<string, string | undefined>();
  for (const file of files) if (file.role === 'router') routerText.set(file.path, file.text);
  const reached = new Set<string>();
  const queue = [...texts];
  // Antrean bertambah selagi dibaca.
  for (let at = 0; at < queue.length; at++) {
    for (const name of refsOf(queue[at] ?? '')) {
      if (!routerText.has(name) || reached.has(name)) continue;
      reached.add(name);
      const text = routerText.get(name);
      if (text !== undefined) queue.push(text);
    }
  }
  return reached;
}

/**
 * Berkas draf yang ikut bundel (spek 2026-12-05 §5.8): `settings.json`, skrip yang ditunjuk firmware (tak peka huruf
 * besar/kecil), dan berkas router yang jalur persisnya dirujuk skrip itu atau berkas teks router yang ikut, berantai.
 * Satu-satunya definisinya: dipakai `validateDraft` dan penerbitan bundel.
 */
export function bundleMembership(
  files: readonly ClDraftFile[],
  firmwares: readonly ClFirmwareRef[],
): ClBundleMembership {
  const used = new Set(
    firmwares.flatMap((f) => (f.scriptPath === null ? [] : [pathKey(f.scriptPath)])),
  );
  const isUsedScript = (file: ClDraftFile): boolean =>
    file.role === 'script' && used.has(pathKey(file.path));
  const router = reachableRouterPaths(
    files.filter(isUsedScript).map((file) => file.text ?? ''),
    files,
  );
  const included = new Set<string>();
  const excluded: ClBundleMembership['excluded'] = [];
  for (const file of files) {
    if (
      pathKey(file.path) === pathKey(SETTINGS_PATH) ||
      isUsedScript(file) ||
      (file.role === 'router' && router.has(file.path))
    ) {
      included.add(file.path);
    } else {
      const reason = file.role === 'script' ? UNUSED_SCRIPT_REASON : UNUSED_ROUTER_REASON;
      excluded.push({ path: file.path, role: file.role, reason });
    }
  }
  excluded.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { included, excluded };
}

/**
 * Memeriksa draf bundel sebelum terbit. Kode `error` menolak penerbitan: `SETTINGS_MISSING`, `SETTINGS_INVALID`,
 * `SCRIPT_MISSING`, `SCRIPT_HIDDEN_CHAR`, `SCRIPT_NOT_SENDABLE` (skrip firmware, menurut cara inject profil Merk-nya),
 * `TEMP_REF_MISSING`, `PLACEHOLDER_UNKNOWN`, `DUPLICATE_PATH_CASE`. Kode `warning` hanya peringatan:
 * `NOT_IN_BUNDLE`, `ARP_FLUSH_GLOBAL`, `ADDRESS_CHANGED`. Temuan nama dan isi pada berkas yang tidak ikut bundel
 * (`bundleMembership`) turun menjadi peringatan, dan bentrok jalur hanya error bila kedua pihaknya ikut. Rujukan hilang
 * di berkas teks router yang ikut hanya peringatan. Susunan di router jump = susunan di bundel
 * (`<jalur>` menjadi `/temp/<jalur>`), jadi nama dasar yang sama di folder berbeda sah. `previous` (opsional) = pengaturan bundel terbit sebelumnya;
 * bila alamat router, IP komputer, atau nama bridge router berbeda, tiap perbedaan jadi peringatan `ADDRESS_CHANGED`
 * (spek §5.2 f; hanya peringatan, tidak menghalangi terbit). Kode error Fase 1b: `FILE_FOLDER_CLASH` (satu jalur adalah
 * folder bagi jalur lain), `PROFILE_DUPLICATE` (id Merk kembar di settings.json), `FIRMWARE_PROFILE_MISSING` (firmware
 * ber-Merk tanpa profil), dan `PROFILE_BRAND_UNKNOWN` (profil menunjuk id Merk yang tak ada; hanya bila `brands`, peta id
 * Merk ke nama, diberikan; nama itu juga dipakai pada pesan firmware). Kode error langkah 1 Task 2 (keadaan router
 * diinginkan, skema 3): `ROUTER_DESIRED_DISCARDED_NAME` (`routerDesired.bridges` memakai nama di `DISCARD_NAMES`;
 * HANYA bridge -- tak ada DHCP Server yang masuk daftar dibuang, lihat komentar di pemanggilnya),
 * `ROUTER_IP_NOT_IN_ADDRESSES` (`router.ip` tak cocok satu pun `routerDesired.addresses`),
 * `ROUTER_DESIRED_BRIDGE_UNKNOWN` (`addresses[].bridge`/`dhcpServers[].bridge` merujuk nama yang tak ada di
 * `routerDesired.bridges`), dan `NAT_DST_ADDRESS_DUPLICATE` (`nat.srcNat.dstAddress`/`nat.dstNat.dstAddress` dipakai
 * lebih dari satu profil; dua alamat sama di SATU profil bukan duplikat). `DHCP_POOL_EMPTY` (error: IP Pool sebuah DHCP
 * Server tak terhitung atau habis, jadi penerapannya pasti gagal) dan `DHCP_NETWORK_MISSING` (peringatan: subnet bridge
 * DHCP Server belum punya DHCP Network, jadi perangkat tak menerima gateway). `ROUTER_FILES_TOO_MANY` (error): catatan
 * berkas router yang ikut bundel melewati `CL_ROUTER_RECORD_MAX`, sehingga router tak akan pernah bisa sinkron.
 */
export function validateDraft(
  files: ClDraftFile[],
  firmwares: ClFirmwareRef[],
  previous?: ClPreviousBundle,
  brands?: ReadonlyMap<string, string>,
): ClIssue[] {
  const issues: ClIssue[] = [];
  const brandName = (brandId: string): string => brands?.get(brandId) ?? brandId;
  const membership = bundleMembership(files, firmwares);
  const inBundle = (path: string): boolean => membership.included.has(path);
  /** Temuan sebuah berkas: yang tidak ikut bundel tak pernah menahan penerbitan. */
  const forFile = (path: string, found: ClIssue[]): ClIssue[] =>
    inBundle(path) ? found : found.map((issue): ClIssue => ({ ...issue, severity: 'warning' }));

  // Berkas lama dengan nama yang kini ditolak (tetap terbaca, tetapi tak boleh masuk bundel).
  for (const file of files) {
    const problem = validateNewClPath(file.path);
    if (problem !== null) {
      issues.push({
        severity: inBundle(file.path) ? 'error' : 'warning',
        code: 'INVALID_PATH',
        path: file.path,
        message: `Nama berkas "${file.path}" tidak sah: ${problem}. Gunakan aksi Ganti nama.`,
      });
    }
  }

  // Bentrok huruf besar/kecil (atau jalur kembar). Error bila berkas yang ikut bentrok dengan berkas ikut sebelumnya.
  const seen = new Map<string, { first: string; included: string | null }>();
  for (const file of files) {
    const key = pathKey(file.path);
    const group = seen.get(key);
    if (group === undefined) {
      seen.set(key, { first: file.path, included: inBundle(file.path) ? file.path : null });
      continue;
    }
    const other = inBundle(file.path) ? group.included : null;
    issues.push({
      severity: other === null ? 'warning' : 'error',
      code: 'DUPLICATE_PATH_CASE',
      path: file.path,
      message: `Nama berkas bentrok dengan "${other ?? group.first}" (beda huruf besar/kecil tidak dianggap berbeda)`,
    });
    if (group.included === null && inBundle(file.path)) group.included = file.path;
  }

  // Satu jalur tak boleh sekaligus berkas dan folder bagi jalur lain (`a` dan `a/b`), tak peka huruf besar/kecil.
  const pathByKey = new Map<string, string>();
  for (const file of files)
    if (!pathByKey.has(pathKey(file.path))) pathByKey.set(pathKey(file.path), file.path);
  const clashing = new Set<string>();
  for (const key of pathByKey.keys()) {
    for (let at = key.indexOf('/'); at >= 0; at = key.indexOf('/', at + 1)) {
      const folderKey = key.slice(0, at);
      if (pathByKey.has(folderKey)) clashing.add(folderKey);
    }
  }
  for (const folderKey of clashing) {
    const folder = pathByKey.get(folderKey) ?? folderKey;
    const blocks =
      files.some((file) => pathKey(file.path) === folderKey && inBundle(file.path)) &&
      files.some((file) => pathKey(file.path).startsWith(`${folderKey}/`) && inBundle(file.path));
    issues.push({
      severity: blocks ? 'error' : 'warning',
      code: 'FILE_FOLDER_CLASH',
      path: folder,
      message: `"${folder}" adalah berkas sekaligus folder bagi berkas lain; ganti nama salah satunya`,
    });
  }

  // Dokumen pengaturan.
  let profileBrandIds: Set<string> | null = null;
  const settings = files.find((file) => pathKey(file.path) === pathKey(SETTINGS_PATH));
  if (!settings) {
    issues.push({
      severity: 'error',
      code: 'SETTINGS_MISSING',
      path: SETTINGS_PATH,
      message: 'Dokumen pengaturan (settings.json) belum ada',
    });
  } else if (settings.role !== 'settings' || settings.text === undefined) {
    issues.push({
      severity: 'error',
      code: 'SETTINGS_INVALID',
      path: settings.path,
      message: 'settings.json harus berupa berkas teks berperan pengaturan',
    });
  } else {
    const parsed = parseSettingsLenient(settings.text);
    if (!parsed.ok) {
      issues.push({
        severity: 'error',
        code: 'SETTINGS_INVALID',
        path: settings.path,
        message: parsed.error,
      });
    } else {
      profileBrandIds = new Set(parsed.settings.profiles.map((profile) => profile.brandId));
      for (const brandId of duplicateBrandIds(parsed.settings.profiles)) {
        issues.push({
          severity: 'error',
          code: 'PROFILE_DUPLICATE',
          path: settings.path,
          message: `Merk ${brandName(brandId)} punya lebih dari satu profil di settings.json`,
        });
      }
      if (brands !== undefined) {
        for (const profile of parsed.settings.profiles) {
          if (brands.has(profile.brandId)) continue;
          issues.push({
            severity: 'error',
            code: 'PROFILE_BRAND_UNKNOWN',
            path: settings.path,
            message: `Profil menunjuk Merk "${profile.brandId}" yang tidak ditemukan; hapus profil itu atau pilih Merk yang ada`,
          });
        }
      }

      // Nama bridge yang sudah diputuskan dibuang dari router nyata tak boleh dipakai lagi di draf baru
      // (`DISCARD_NAMES`, langkah 1 §3). HANYA bridge: spek induk §5.6 cuma membuang 2 bridge (`BridgeMikrotik`,
      // `BridgeNet`) dan 2 pool (`pool1`, `dhcp_pool3`) -- tidak ada satu pun DHCP Server yang dibuang, jadi
      // mencocokkan nama DHCP Server ke daftar ini tak pernah bisa menyala untuk kasus nyata; dihapus 2026-12-11
      // (ditemukan saat brainstorming langkah 2/3, lihat K4 `2026-12-10-country-lock-router-terapkan-design.md`).
      // Nama pool TIDAK dicek di sini karena `routerDesired` tak menyimpan nama objek pool sama sekali (G3) --
      // pengecekan `pool1`/`dhcp_pool3` berlaku di sisi BACA router (langkah 2), bukan di validasi draf ini.
      const discardedNames = parsed.settings.routerDesired.bridges
        .map((item) => item.name)
        .filter((name) => DISCARD_NAMES.includes(name));
      for (const name of discardedNames) {
        issues.push({
          severity: 'error',
          code: 'ROUTER_DESIRED_DISCARDED_NAME',
          path: settings.path,
          message: `Nama "${name}" sudah diputuskan dibuang dan tidak boleh dipakai lagi`,
        });
      }

      // `router.ip` harus cocok (tanpa prefix) dengan salah satu `routerDesired.addresses`, kalau tidak router jump
      // tak akan terjangkau pada alamat itu; paling sering terjadi saat `addresses` masih kosong (baru naik dari
      // skema 2 dan belum diisi).
      const routerBareIp = bareAddress(parsed.settings.router.ip);
      const hasMatchingAddress = parsed.settings.routerDesired.addresses.some(
        (item) => bareAddress(item.address) === routerBareIp,
      );
      if (!hasMatchingAddress) {
        issues.push({
          severity: 'error',
          code: 'ROUTER_IP_NOT_IN_ADDRESSES',
          path: settings.path,
          message: `Alamat router ${parsed.settings.router.ip} tidak ada di routerDesired.addresses; router jump tidak akan terjangkau pada alamat itu`,
        });
      }

      // `addresses[].bridge`/`dhcpServers[].bridge` wajib merujuk nama yang ada di `routerDesired.bridges`: relasi
      // di dalam satu dokumen ini sama-sama berupa `string`, jadi salah ketik tak tertangkap tipe.
      const desiredBridgeNames = new Set(
        parsed.settings.routerDesired.bridges.map((item) => item.name),
      );
      for (const item of parsed.settings.routerDesired.addresses) {
        if (desiredBridgeNames.has(item.bridge)) continue;
        issues.push({
          severity: 'error',
          code: 'ROUTER_DESIRED_BRIDGE_UNKNOWN',
          path: settings.path,
          message: `Alamat ${item.address} merujuk bridge "${item.bridge}" yang tidak ada di routerDesired.bridges`,
        });
      }
      for (const item of parsed.settings.routerDesired.dhcpServers) {
        if (desiredBridgeNames.has(item.bridge)) continue;
        issues.push({
          severity: 'error',
          code: 'ROUTER_DESIRED_BRIDGE_UNKNOWN',
          path: settings.path,
          message: `DHCP Server "${item.name}" merujuk bridge "${item.bridge}" yang tidak ada di routerDesired.bridges`,
        });
      }

      const { routerDesired } = parsed.settings;
      for (const item of routerDesired.dhcpServers) {
        if (!desiredBridgeNames.has(item.bridge)) continue; // sudah dilaporkan di atas
        const ranges = dhcpServerPoolRanges(parsed.settings, item);
        if (!ranges) {
          issues.push({
            severity: 'error',
            code: 'DHCP_POOL_EMPTY',
            path: settings.path,
            message:
              ranges === ''
                ? `IP Pool DHCP Server "${item.name}" kosong; subnet bridge "${item.bridge}" terlalu kecil, tidak ada alamat tersisa untuk perangkat`
                : `IP Pool DHCP Server "${item.name}" kosong; isi alamat IP bridge "${item.bridge}" lengkap dengan prefix, mis. 192.168.88.2/24`,
          });
          continue;
        }
        const subnet = bridgeSubnet(routerDesired, item.bridge);
        if (
          subnet !== null &&
          !routerDesired.dhcpNetworks.some((row) => networkAddressOf(row.network) === subnet)
        ) {
          issues.push({
            severity: 'warning',
            code: 'DHCP_NETWORK_MISSING',
            path: settings.path,
            message: `DHCP Server "${item.name}" belum punya DHCP Network untuk subnet ${subnet}; perangkat tidak akan menerima gateway`,
          });
        }
      }

      // `dstNat.dstAddress`/`srcNat.dstAddress` tak boleh dipakai lebih dari satu profil: akan jadi konflik nyata di
      // router saat diterapkan. Dua alamat sama di SATU profil (src dan dst sama) bukan duplikat.
      const natDstOwners = new Map<string, string[]>();
      for (const profile of parsed.settings.profiles) {
        const dstAddressesInProfile = new Set<string>();
        if (profile.nat.srcNat !== null) dstAddressesInProfile.add(profile.nat.srcNat.dstAddress);
        if (profile.nat.dstNat !== null) dstAddressesInProfile.add(profile.nat.dstNat.dstAddress);
        for (const dstAddress of dstAddressesInProfile) {
          const owners = natDstOwners.get(dstAddress) ?? [];
          if (owners.length > 0) {
            const names = [...owners, profile.brandId].map(brandName).join(', ');
            issues.push({
              severity: 'error',
              code: 'NAT_DST_ADDRESS_DUPLICATE',
              path: settings.path,
              message: `Alamat NAT ${dstAddress} dipakai lebih dari satu profil (${names})`,
            });
          }
          owners.push(profile.brandId);
          natDstOwners.set(dstAddress, owners);
        }
      }

      if (previous !== undefined) {
        issues.push(...addressChanges(settings.path, previous, parsed.settings));
      }
    }
  }

  // Firmware ber-Merk wajib punya profil (hanya bila settings.json terbaca).
  if (profileBrandIds !== null) {
    for (const firmware of firmwares) {
      if (profileBrandIds.has(firmware.brandId)) continue;
      issues.push({
        severity: 'error',
        code: 'FIRMWARE_PROFILE_MISSING',
        path: SETTINGS_PATH,
        message: `Firmware ${brandName(firmware.brandId)} ${firmware.code} belum punya profil Merk di settings.json`,
      });
    }
  }

  // Skrip tiap firmware harus ada.
  const scriptKeys = new Set(
    files.filter((file) => file.role === 'script').map((file) => pathKey(file.path)),
  );
  for (const firmware of firmwares) {
    if (firmware.scriptPath === null) {
      issues.push({
        severity: 'error',
        code: 'SCRIPT_MISSING',
        message: `Firmware ${brandName(firmware.brandId)} ${firmware.code} belum punya skrip`,
      });
    } else if (!scriptKeys.has(pathKey(firmware.scriptPath))) {
      issues.push({
        severity: 'error',
        code: 'SCRIPT_MISSING',
        path: firmware.scriptPath,
        message: `Skrip "${firmware.scriptPath}" untuk firmware ${brandName(firmware.brandId)} ${firmware.code} tidak ada`,
      });
    }
  }

  // Isi skrip: placeholder, rujukan /temp, dan ARP flush global (lewat `scriptIssues`), lalu dapat tidaknya dikirim.
  const routerPaths = new Set(
    files.filter((file) => file.role === 'router').map((file) => file.path),
  );
  const scriptDrivers = scriptDriversOf(files, firmwares);
  for (const file of files) {
    if (file.role !== 'script' || file.text === undefined) continue;
    issues.push(
      ...forFile(file.path, [
        ...scriptIssues(file.path, analyzeScript(file.text), routerPaths),
        ...sendableIssues(file.path, file.text, driversOfScript(scriptDrivers, file.path)),
      ]),
    );
  }

  // Berkas teks router yang ikut: rujukannya menentukan isi bundel, tetapi yang hilang hanya diperingatkan.
  for (const file of files) {
    if (file.role !== 'router' || file.text === undefined || !inBundle(file.path)) continue;
    for (const name of extractTempRefs(file.text)) {
      if (routerPaths.has(name)) continue;
      issues.push({
        severity: 'warning',
        code: 'TEMP_REF_MISSING',
        path: file.path,
        ref: name,
        message: `Berkas router merujuk /temp/${name} tetapi berkas router itu tidak ada`,
      });
    }
  }

  const recordProblem = routerRecordProblem(files.filter((file) => inBundle(file.path)));
  if (recordProblem !== null) {
    issues.push({ severity: 'error', code: 'ROUTER_FILES_TOO_MANY', message: recordProblem });
  }

  for (const file of membership.excluded) {
    issues.push({
      severity: 'warning',
      code: NOT_IN_BUNDLE_CODE,
      path: file.path,
      message: `Tidak ikut bundel: ${file.reason}`,
    });
  }

  return issues;
}

/** Panjang catatan `qc-files` untuk berkas router ini (bentuk `serializeFilesRecord` di `countrylock/src/router/files.ts`). */
export function routerRecordLength(paths: readonly string[]): number {
  const record = JSON.stringify({
    v: 1,
    files: Object.fromEntries(paths.map((path) => [path, '0'.repeat(64)])),
  });
  // Di router karakter non-ASCII ditulis `\uXXXX` (6 karakter).
  return record.length + 5 * (record.match(/[\u0080-\uffff]/g)?.length ?? 0);
}

/** Pesan penolakan bila berkas router satu bundel terlalu banyak untuk dicatat di router; `null` = muat. */
export function routerRecordProblem(
  files: readonly { path: string; role: ClFileRole }[],
): string | null {
  const paths = files.filter((file) => file.role === 'router').map((file) => file.path);
  if (routerRecordLength(paths) <= CL_ROUTER_RECORD_MAX) return null;
  return `Berkas router terlalu banyak (${paths.length} berkas) untuk dicatat di router jump. Kurangi berkasnya atau pendekkan nama foldernya.`;
}

/**
 * String kanonik untuk hash bundel: entri diurut menurut `pathKey`, tiap entri satu baris `path\0sha256\n`, lalu `extra`
 * (mis. bagian pengaturan yang relevan) di akhir. sha256 atas string ini dihitung pemanggil.
 */
export function canonicalHashInput(
  entries: { path: string; sha256: string }[],
  extra?: string,
): string {
  const sorted = [...entries].sort((a, b) => {
    const left = pathKey(a.path);
    const right = pathKey(b.path);
    if (left !== right) return left < right ? -1 : 1;
    return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
  });
  let result = '';
  for (const entry of sorted) result += `${entry.path}\u0000${entry.sha256}\n`;
  return result + (extra ?? '');
}

/** Manifest bundel terbit yang diunduh desktop. */
export interface ClManifest {
  schema: 2;
  minApp: string;
  number: number;
  computerHash: string;
  routerHash: string;
  files: { path: string; role: ClFileRole; sha256: string; size: number }[];
  firmwares: { brandId: string; code: string; label: string; scriptPath: string | null }[];
}

/** Berkas router sebuah draf atau bundel, untuk dibandingkan. `fileId` kosong = identitasnya tak diketahui. */
export interface ClRouterFileRef {
  fileId: string;
  path: string;
  sha256: string;
}

/** Satu pekerjaan di router jump; `path` = tempat sesudah perubahan (untuk `removed`: tempat yang dihapus). */
export type ClRouterChange =
  | { kind: 'added' | 'replaced' | 'removed'; path: string }
  | { kind: 'moved'; path: string; from: string };

/**
 * Perubahan berkas router dari `previous` (bundel terbit terakhir; `null` = belum ada) ke `next` (spek 2026-12-04 §6.1).
 * Berkas dicocokkan menurut `fileId`; yang tak berpasangan dicocokkan menurut jalur (peka huruf besar/kecil, seperti di
 * router). Berkas lama yang hilang tetapi jalurnya kini ditempati berkas lain tidak dilaporkan `removed`, agar operator
 * tidak menghapus berkas yang baru disalin: jalur itu `replaced` bila isinya berbeda, dan tanpa butir bila sama (dari
 * sisi router tak ada yang berubah). Pindah sekaligus isi berubah = dua butir. Hasil urut menurut `path`.
 */
export function routerChanges(
  previous: readonly ClRouterFileRef[] | null,
  next: readonly ClRouterFileRef[],
): ClRouterChange[] {
  const moved: ClRouterChange[] = [];
  const replaced = new Set<string>();
  const removed: string[] = [];
  const covered = new Set<ClRouterFileRef>();
  const byId = new Map(
    next.filter((file) => file.fileId !== '').map((file) => [file.fileId, file]),
  );
  const unmatched: ClRouterFileRef[] = [];
  for (const old of previous ?? []) {
    const same = old.fileId === '' ? undefined : byId.get(old.fileId);
    if (same === undefined) {
      unmatched.push(old);
      continue;
    }
    covered.add(same);
    if (old.path !== same.path) moved.push({ kind: 'moved', from: old.path, path: same.path });
    if (old.sha256 !== same.sha256) replaced.add(same.path);
  }
  // Sesudah semua pasangan menurut identitas diketahui: siapa yang kini menempati jalur berkas lama yang hilang.
  const byPath = new Map(next.map((file) => [file.path, file]));
  for (const old of unmatched) {
    const here = byPath.get(old.path);
    if (here === undefined) {
      removed.push(old.path);
      continue;
    }
    if (old.sha256 !== here.sha256) replaced.add(here.path);
    covered.add(here);
  }
  const changes: ClRouterChange[] = [
    ...moved,
    ...[...replaced].map((path): ClRouterChange => ({ kind: 'replaced', path })),
    ...removed.map((path): ClRouterChange => ({ kind: 'removed', path })),
    ...next
      .filter((file) => !covered.has(file))
      .map((file): ClRouterChange => ({ kind: 'added', path: file.path })),
  ];
  // Urutan stabil: pada jalur yang sama, "pindah" tetap mendahului "isi diganti".
  return changes.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/**
 * "Dipakai oleh" tiap berkas router (spek §5.2): kode firmware yang skripnya merujuk `/temp/<jalur berkas>`, langsung atau
 * berantai lewat berkas teks router (spek 2026-12-05 §5.8), sehingga berkas router yang ikut bundel selalu punya pemakai.
 * Kunci peta = jalur berkas router (semua berkas router ada, daftar kosong bila tak dirujuk); kode urut abjad tanpa
 * duplikat. Skrip dicari lewat `scriptPath` tak peka huruf besar/kecil. Bila `brandNames` (id Merk -> nama) diberikan,
 * tiap entri berbentuk `<Merk> / <kode>` agar kode yang sama di dua Merk tak ambigu (Merk tak dikenal = id Merk); tanpa
 * itu hanya kode.
 */
export function routerUsedBy(
  files: ClDraftFile[],
  firmwares: ClFirmwareRef[],
  brandNames?: ReadonlyMap<string, string>,
): Map<string, string[]> {
  const label = (firmware: ClFirmwareRef): string =>
    brandNames === undefined
      ? firmware.code
      : `${brandNames.get(firmware.brandId) ?? firmware.brandId} / ${firmware.code}`;
  const used = new Map<string, Set<string>>();
  for (const file of files) if (file.role === 'router') used.set(file.path, new Set());
  // Banyak firmware berbagi skrip dan berkas router: tiap teks diurai sekali dan tiap skrip ditelusuri sekali.
  const parsed = new Map<string, readonly string[]>();
  const refsOf = (text: string): readonly string[] => {
    const known = parsed.get(text) ?? extractTempRefs(text);
    parsed.set(text, known);
    return known;
  };
  const walked = new Map<string, ReadonlySet<string>>();
  const reachedBy = (key: string): ReadonlySet<string> => {
    const known = walked.get(key);
    if (known !== undefined) return known;
    const texts = files
      .filter((file) => file.role === 'script' && pathKey(file.path) === key)
      .map((file) => file.text ?? '');
    const reached = reachableRouterPaths(texts, files, refsOf);
    walked.set(key, reached);
    return reached;
  };
  for (const firmware of firmwares) {
    if (firmware.scriptPath === null) continue;
    for (const path of reachedBy(pathKey(firmware.scriptPath)))
      used.get(path)?.add(label(firmware));
  }
  return new Map([...used].map(([path, codes]) => [path, [...codes].sort()]));
}

export const CL_SETTINGS_FOLDER_MESSAGE = `Nama ${SETTINGS_PATH} hanya untuk berkas pengaturan`;

/** Folder tak boleh berjalur `settings.json` (juga sebagai induk): nama itu milik berkas pengaturan (spek §7.1). */
export function isReservedFolderPath(path: string): boolean {
  return pathKey(path.split('/')[0] ?? '') === pathKey(SETTINGS_PATH);
}
