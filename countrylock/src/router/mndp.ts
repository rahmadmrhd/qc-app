// MNDP (MikroTik Neighbor Discovery): pengurai paket murni dan pengelompok perangkat.
// Format: header 4 byte, lalu TLV `type(uint16 BE) len(uint16 BE) value`. Tanpa I/O; soket ada di desktop.

import type { MndpDevice } from './types';

export interface MndpPacket {
  mac?: string;
  identity?: string;
  version?: string;
  platform?: string;
  uptimeSeconds?: number;
  softwareId?: string;
  board?: string;
  interfaceName?: string;
  ipv4?: string;
  /** Hanya link-local (`fe80::/10`). */
  ipv6?: string;
  truncated: boolean;
  unknownTypes: number[];
}

const decoder = new TextDecoder();

/** Batas panjang teks TLV (karakter/code point); isi paket tak dipercaya (datang dari jaringan, bisa sampai 64 KB). */
const TEXT_LIMIT = 100;

/** Byte yang dibaca per bidang teks (4 byte per code point UTF-8): sisanya tak pernah didekode atau dipindai. */
const TEXT_BYTES_MAX = TEXT_LIMIT * 4;

/**
 * Code point yang tak boleh sampai ke tampilan: kontrol C0/DEL/C1, pengatur arah teks (bidi) dan penanda arah (U+061C,
 * U+200E/200F, U+202A-202E, U+2066-2069), karakter lebar nol (U+200B-200D), pemisah baris/paragraf (U+2028/2029), BOM
 * (U+FEFF), dan surrogate tunggal. Ditulis sebagai angka agar tak ada karakter tak terlihat di sumber.
 */
const UNSAFE_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x0000, 0x001f],
  [0x007f, 0x009f],
  [0x061c, 0x061c],
  [0x200b, 0x200f],
  [0x2028, 0x202e],
  [0x2066, 0x2069],
  [0xd800, 0xdfff],
  [0xfeff, 0xfeff],
];

const isUnsafe = (codePoint: number): boolean =>
  UNSAFE_RANGES.some(([from, to]) => codePoint >= from && codePoint <= to);

/** Membuang code point tak aman lalu memotong menjadi paling banyak 100 CODE POINT (pasangan surrogate tak pernah terbelah). */
export function sanitizeMndpText(value: string): string {
  let out = '';
  let count = 0;
  for (const char of value) {
    if (isUnsafe(char.codePointAt(0) ?? 0)) continue;
    out += char;
    count += 1;
    if (count >= TEXT_LIMIT) break;
  }
  return out;
}

/** Teks TLV: hanya awal bidang yang didekode (batas byte), lalu dibersihkan dan dipotong. */
const text = (bytes: Uint8Array): string =>
  sanitizeMndpText(decoder.decode(bytes.subarray(0, TEXT_BYTES_MAX)));

/** Tipe TLV yang dikenali tetapi sengaja tidak dipakai (tidak masuk `unknownTypes`). */
const IGNORED_TYPE_UNPACK = 14;

/** 16 byte menjadi bentuk ringkas baku (`URL` yang meringkasnya). */
function formatIpv6(bytes: Uint8Array): string {
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  return new URL(`http://[${hex.match(/.{4}/g)?.join(':')}]`).hostname.slice(1, -1);
}

/** Mengurai satu paket MNDP. Tidak pernah melempar; paket rusak = `truncated`. */
export function parseMndp(packet: Uint8Array): MndpPacket {
  const result: MndpPacket = { truncated: false, unknownTypes: [] };
  if (packet.length < 4) {
    result.truncated = true;
    return result;
  }
  const view = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);
  let offset = 4;
  while (offset < packet.length) {
    if (offset + 4 > packet.length) {
      result.truncated = true;
      break;
    }
    const type = view.getUint16(offset);
    const length = view.getUint16(offset + 2);
    const start = offset + 4;
    if (start + length > packet.length) {
      result.truncated = true;
      break;
    }
    const value = packet.subarray(start, start + length);
    switch (type) {
      case 1:
        if (length === 6) {
          result.mac = [...value].map((b) => b.toString(16).padStart(2, '0')).join(':');
        }
        break;
      case 5:
        result.identity = text(value);
        break;
      case 7:
        result.version = text(value);
        break;
      case 8:
        result.platform = text(value);
        break;
      case 10:
        if (length === 4) result.uptimeSeconds = view.getUint32(start, true);
        break;
      case 11:
        result.softwareId = text(value);
        break;
      case 12:
        result.board = text(value);
        break;
      case IGNORED_TYPE_UNPACK:
        break;
      case 15:
        if (length === 16 && value[0] === 0xfe && ((value[1] ?? 0) & 0xc0) === 0x80) {
          result.ipv6 = formatIpv6(value);
        }
        break;
      case 16:
        result.interfaceName = text(value);
        break;
      case 17:
        if (length === 4) result.ipv4 = [...value].join('.');
        break;
      default:
        result.unknownTypes.push(type);
    }
    offset = start + length;
  }
  return result;
}

/**
 * Mengelompokkan paket menjadi perangkat. Hanya `platform === "MikroTik"` dan yang punya `ipv4`.
 * Kunci = `softwareId`, cadangan `identity|board`.
 */
export function groupMndpDevices(packets: MndpPacket[]): MndpDevice[] {
  const groups = new Map<
    string,
    { first: MndpPacket; addresses: Set<string>; port: string | null }
  >();
  for (const packet of packets) {
    if (packet.platform !== 'MikroTik') continue;
    // Tanpa penanda apa pun (softwareId, identity, board) tak ada dasar menyatakan itu satu perangkat.
    if (!packet.softwareId && !packet.identity && !packet.board) continue;
    const key = packet.softwareId
      ? packet.softwareId
      : `${packet.identity ?? ''}|${packet.board ?? ''}`;
    let group = groups.get(key);
    if (group === undefined) {
      group = { first: packet, addresses: new Set(), port: null };
      groups.set(key, group);
    }
    if (packet.ipv4 !== undefined) group.addresses.add(packet.ipv4);
    // Port yang sudah masuk bridge dilaporkan sebagai `bridge/port`.
    else group.port ??= packet.interfaceName?.split('/').pop() || null;
  }
  return [...groups].map(([key, group]) => ({
    key,
    identity: group.first.identity ?? '',
    board: group.first.board ?? '',
    version: group.first.version ?? '',
    addresses: [...group.addresses].sort(),
    ...(group.port === null ? {} : { port: group.port }),
  }));
}

export interface BlankCandidate {
  key: string;
  mac: string;
  board: string;
  version: string;
  port: string | null;
  ipv6: string | null;
}

/**
 * Perangkat MikroTik yang mungkin kosong: tanpa IPv4, atau hanya ber-`routerIp` (setup setengah jadi). Satu paket ber-IPv4
 * lain mengeluarkan perangkatnya. Satu perangkat per `softwareId`, cadangan MAC. Dua IPv6 berbeda pada satu kunci dihitung
 * dua perangkat (`softwareId` dapat ditiru, dan sandi label dikirim ke IPv6 itu). `ipv6` sudah baku dari `parseMndp`
 * (huruf kecil, ringkas, tanpa zone), jadi teksnya dapat dibandingkan langsung.
 */
export function blankCandidates(packets: MndpPacket[], routerIp: string): BlankCandidate[] {
  const found = new Map<string, BlankCandidate>();
  const configured = new Set<string>();
  for (const packet of packets) {
    if (packet.platform !== 'MikroTik' || !packet.mac) continue;
    const key = packet.softwareId || packet.mac;
    if (packet.ipv4 !== undefined && packet.ipv4 !== routerIp) {
      configured.add(key);
      continue;
    }
    let id = key;
    const first = found.get(key)?.ipv6;
    if (first && packet.ipv6 && packet.ipv6 !== first) id = `${key} ${packet.ipv6}`;
    const seen = found.get(id);
    // MAC, port, dan IPv6 milik satu interface, jadi diganti utuh.
    if (seen && (seen.ipv6 !== null || packet.ipv6 === undefined)) continue;
    found.set(id, {
      key,
      mac: packet.mac,
      board: packet.board ?? '',
      version: packet.version ?? '',
      // Port yang sudah masuk bridge dilaporkan sebagai `bridge/port`.
      port: packet.interfaceName?.split('/').pop() || null,
      ipv6: packet.ipv6 ?? null,
    });
  }
  return [...found.values()].filter(({ key }) => !configured.has(key));
}
