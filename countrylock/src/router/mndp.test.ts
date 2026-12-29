// Tes pengurai dan pengelompok MNDP (murni).
import { describe, expect, test } from 'bun:test';
import {
  blankCandidates,
  groupMndpDevices,
  type MndpPacket,
  parseMndp,
  sanitizeMndpText,
} from './mndp';

const FIXTURE =
  '000000070001000664d15440099500050011436f756e747279204c6f636b202d20303300070023372e32322e322028737461626c652920323032362d30342d32322030383a30333a3537000800084d696b726f54696b000a0004fd3e0100000b00094a3646472d58525939000c00085242383530477832000e00010000100010427269646765416c6c2f65746865723500110004c0a858020012000100';

function hex(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = Number.parseInt(text.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function packet(overrides: Partial<MndpPacket>): MndpPacket {
  return { truncated: false, unknownTypes: [], ...overrides };
}

/** TLV mentah: tipe (uint16 BE), panjang (uint16 BE), isi. */
function tlv(type: number, value: Uint8Array): Uint8Array {
  const out = new Uint8Array(4 + value.length);
  const view = new DataView(out.buffer);
  view.setUint16(0, type);
  view.setUint16(2, value.length);
  out.set(value, 4);
  return out;
}
const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);
function packetOf(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(4 + parts.reduce((n, p) => n + p.length, 0));
  let offset = 4;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** Code point yang tak boleh lolos, ditulis sebagai angka. */
const FORBIDDEN = [
  ...Array.from({ length: 0x20 }, (_, i) => i),
  ...Array.from({ length: 0x21 }, (_, i) => 0x7f + i),
  0x061c,
  ...Array.from({ length: 5 }, (_, i) => 0x200b + i),
  ...Array.from({ length: 7 }, (_, i) => 0x2028 + i),
  ...Array.from({ length: 4 }, (_, i) => 0x2066 + i),
  0xfeff,
];
const hasForbidden = (value: string): boolean =>
  [...value].some(
    (char) =>
      FORBIDDEN.includes(char.codePointAt(0) ?? 0) ||
      ((char.codePointAt(0) ?? 0) >= 0xd800 && (char.codePointAt(0) ?? 0) <= 0xdfff),
  );
const cp = (...codePoints: number[]): string => String.fromCodePoint(...codePoints);

describe('parseMndp: teks tak dipercaya', () => {
  test('identity 65 KB berisi baris baru dan pengatur arah dipotong 100 karakter tanpa karakter kontrol', () => {
    const evil = `A${cp(10)}B${cp(13)}${cp(0x202e, 0x2066, 0x200f, 7, 0x7f, 0x85)}${'x'.repeat(65_000)}`;
    const parsed = parseMndp(packetOf(tlv(5, utf8(evil))));
    expect((parsed.identity ?? '').length).toBe(100);
    expect(parsed.identity?.startsWith('AB')).toBe(true);
    expect(hasForbidden(parsed.identity ?? '')).toBe(false);
  });

  test('semua bidang teks dipotong dan dibersihkan', () => {
    const dirty = `${'y'.repeat(300)}${cp(0x202e)}abc`;
    const parsed = parseMndp(
      packetOf(
        tlv(7, utf8(dirty)),
        tlv(8, utf8(dirty)),
        tlv(11, utf8(dirty)),
        tlv(12, utf8(dirty)),
        tlv(16, utf8(dirty)),
      ),
    );
    for (const key of ['version', 'platform', 'softwareId', 'board', 'interfaceName'] as const) {
      expect((parsed[key] ?? '').length).toBe(100);
      expect(hasForbidden(parsed[key] ?? '')).toBe(false);
    }
  });

  test('hanya 400 byte pertama bidang yang didekode: isi sesudahnya tak berpengaruh', () => {
    const head = 'a'.repeat(400);
    const parsed = parseMndp(packetOf(tlv(5, utf8(`${head}${cp(0x202e)}${'z'.repeat(60_000)}`))));
    expect(parsed.identity).toBe('a'.repeat(100));
  });
});

describe('sanitizeMndpText', () => {
  test('membuang pemisah baris/paragraf, penanda arah Arab, lebar nol, dan BOM', () => {
    const dirty = `a${cp(0x061c, 0x200b, 0x200c, 0x200d, 0x2028, 0x2029, 0xfeff)}b`;
    expect(sanitizeMndpText(dirty)).toBe('ab');
  });

  test('surrogate tunggal dibuang tetapi pasangan sah tetap', () => {
    const pair = cp(0x1f600);
    const lone = String.fromCharCode(0xd83d);
    expect(sanitizeMndpText(`x${lone}y${pair}z`)).toBe(`xy${pair}z`);
  });

  test('dipotong 100 CODE POINT, bukan unit UTF-16: pasangan surrogate tak terbelah', () => {
    const emoji = cp(0x1f600);
    const out = sanitizeMndpText(emoji.repeat(150));
    expect([...out]).toHaveLength(100);
    expect(out).toBe(emoji.repeat(100));
    expect(out.length).toBe(200);
    // tepat di batas: 99 huruf + emoji = 100 code point utuh
    expect(sanitizeMndpText(`${'a'.repeat(99)}${emoji}${emoji}`)).toBe(`${'a'.repeat(99)}${emoji}`);
  });
});

describe('parseMndp', () => {
  test('membaca paket nyata dari router uji', () => {
    const parsed = parseMndp(hex(FIXTURE));
    expect(parsed).toEqual({
      mac: '64:d1:54:40:09:95',
      identity: 'Country Lock - 03',
      version: '7.22.2 (stable) 2026-04-22 08:03:57',
      platform: 'MikroTik',
      uptimeSeconds: 81661,
      softwareId: 'J6FG-XRY9',
      board: 'RB850Gx2',
      interfaceName: 'BridgeAll/ether5',
      ipv4: '192.168.88.2',
      truncated: false,
      unknownTypes: [18],
    });
  });

  test('uptime dibaca sebagai little-endian', () => {
    const parsed = parseMndp(hex('00000000000a0004fd3e0100'));
    expect(parsed.uptimeSeconds).toBe(81661);
  });

  test('paket kosong atau 3 byte = truncated tanpa melempar', () => {
    expect(parseMndp(new Uint8Array(0)).truncated).toBe(true);
    expect(parseMndp(hex('000000')).truncated).toBe(true);
  });

  test('TLV yang melewati akhir paket = truncated, bidang sebelumnya tetap terbaca', () => {
    // identity "AB" lengkap, lalu TLV versi dengan panjang 10 tetapi isi hanya 2 byte
    const parsed = parseMndp(hex('00000000' + '0005' + '0002' + '4142' + '0007' + '000a' + '3132'));
    expect(parsed.identity).toBe('AB');
    expect(parsed.version).toBeUndefined();
    expect(parsed.truncated).toBe(true);
  });
});

describe('groupMndpDevices: paket tanpa identitas', () => {
  test('paket tanpa softwareId, identity, dan board dibuang (tidak ada grup berkunci "|")', () => {
    const devices = groupMndpDevices([
      packet({ platform: 'MikroTik', ipv4: '10.0.0.1' }),
      packet({ platform: 'MikroTik', ipv4: '10.0.0.2', softwareId: 'ID-1' }),
    ]);
    expect(devices).toHaveLength(1);
    expect(devices[0]?.key).toBe('ID-1');
  });
});

describe('groupMndpDevices', () => {
  test('tiga paket ber-softwareId sama dengan ipv4 berbeda menjadi satu perangkat', () => {
    const base = {
      platform: 'MikroTik',
      softwareId: 'AAAA-1111',
      identity: 'R1',
      board: 'RB',
      version: '7.1',
    };
    const devices = groupMndpDevices([
      packet({ ...base, ipv4: '10.0.0.3' }),
      packet({ ...base, ipv4: '10.0.0.1' }),
      packet({ ...base, ipv4: '10.0.0.3' }),
    ]);
    expect(devices).toHaveLength(1);
    expect(devices[0]?.key).toBe('AAAA-1111');
    expect(devices[0]?.addresses).toEqual(['10.0.0.1', '10.0.0.3']);
  });

  test('dua softwareId berbeda menjadi dua perangkat', () => {
    const devices = groupMndpDevices([
      packet({ platform: 'MikroTik', softwareId: 'AAAA-1111', ipv4: '10.0.0.1' }),
      packet({ platform: 'MikroTik', softwareId: 'BBBB-2222', ipv4: '10.0.0.2' }),
    ]);
    expect(devices.map((d) => d.key).sort()).toEqual(['AAAA-1111', 'BBBB-2222']);
  });

  test('tanpa softwareId dikelompokkan menurut identity|board', () => {
    const devices = groupMndpDevices([
      packet({ platform: 'MikroTik', identity: 'R1', board: 'RB', ipv4: '10.0.0.1' }),
      packet({ platform: 'MikroTik', identity: 'R1', board: 'RB', ipv4: '10.0.0.2' }),
    ]);
    expect(devices).toHaveLength(1);
    expect(devices[0]?.key).toBe('R1|RB');
    expect(devices[0]?.addresses).toEqual(['10.0.0.1', '10.0.0.2']);
  });

  test('tanpa ipv4 = perangkat tanpa alamat, dengan port asalnya', () => {
    const [device] = groupMndpDevices([
      packet({ platform: 'MikroTik', softwareId: 'Y', interfaceName: 'ether3' }),
    ]);
    expect(device).toMatchObject({ addresses: [], port: 'ether3' });
  });

  test('paket bukan MikroTik dibuang', () => {
    const devices = groupMndpDevices([
      packet({ platform: 'Lainnya', softwareId: 'X', ipv4: '10.0.0.1' }),
    ]);
    expect(devices).toEqual([]);
  });

  test('ipv4 router pada paket interface kedua tetap satu perangkat', () => {
    const base = {
      platform: 'MikroTik',
      softwareId: 'AAAA-1111',
      identity: 'R1',
      board: 'RB',
      version: '7.1',
    };
    const devices = groupMndpDevices([
      packet({ ...base, ipv4: '192.168.88.2', interfaceName: 'ether1' }),
      packet({ ...base, ipv4: '192.168.88.2', interfaceName: 'ether5' }),
    ]);
    expect(devices).toHaveLength(1);
    expect(devices[0]?.addresses).toEqual(['192.168.88.2']);
  });
});

describe('parseMndp: alamat IPv6', () => {
  const v6 = (first: number, second: number, last: number) =>
    Uint8Array.from([first, second, 0, 0, 0, 0, 0, 0, 0x02, 0x0c, 0x29, 0xff, 0xfe, 0xab, 0, last]);
  const ipv6Of = (value: Uint8Array) => parseMndp(packetOf(tlv(15, value))).ipv6;

  test('hanya link-local 16 byte, bentuk ringkas huruf kecil', () => {
    expect(ipv6Of(v6(0xfe, 0x80, 0x0f))).toBe('fe80::20c:29ff:feab:f');
    expect(ipv6Of(v6(0x20, 0x01, 1))).toBeUndefined();
    expect(ipv6Of(v6(0xfe, 0xc0, 1))).toBeUndefined();
    expect(ipv6Of(Uint8Array.from([0xfe, 0x80, 1]))).toBeUndefined();
    expect(parseMndp(packetOf(tlv(15, v6(0xfe, 0x80, 1)))).unknownTypes).toEqual([]);
  });
});

describe('blankCandidates', () => {
  const blank = (over: Partial<MndpPacket> = {}): MndpPacket =>
    packet({
      platform: 'MikroTik',
      mac: '02:00:00:00:00:01',
      softwareId: 'AAAA-0001',
      board: 'RB850Gx2',
      version: '7.22.2 (stable)',
      interfaceName: 'ether5',
      ...over,
    });

  test('tanpa IPv4 masuk, port = nama interface; platform lain dan tanpa MAC tidak', () => {
    const others = [
      blank({ platform: 'Lain', softwareId: 'B' }),
      blank({ mac: undefined, softwareId: 'C' }),
    ];
    expect(blankCandidates([blank(), ...others], '10.0.0.2')).toEqual([
      {
        key: 'AAAA-0001',
        mac: '02:00:00:00:00:01',
        board: 'RB850Gx2',
        version: '7.22.2 (stable)',
        port: 'ether5',
        ipv6: null,
      },
    ]);
  });

  test('IPv4 persis alamat router masuk (setengah jadi); alamat lain mengeluarkan perangkatnya', () => {
    const half = blank({ ipv4: '10.0.0.2', interfaceName: 'BridgeAll/ether5' });
    expect(blankCandidates([half], '10.0.0.2').map((c) => c.port)).toEqual(['ether5']);
    expect(blankCandidates([blank({ ipv4: '10.0.0.9' })], '10.0.0.2')).toEqual([]);
    expect(blankCandidates([blank(), blank({ ipv4: '10.0.0.9' })], '10.0.0.2')).toEqual([]);
  });

  test('satu softwareId dengan dua IPv6 berbeda = lebih dari satu router', () => {
    const real = blank({ ipv6: 'fe80::1' });
    const fake = blank({ ipv6: 'fe80::bad', mac: '02:00:00:00:00:09' });
    for (const packets of [
      [real, fake],
      [fake, blank(), real, fake],
    ]) {
      expect(
        blankCandidates(packets, '10.0.0.2')
          .map((c) => c.ipv6)
          .sort(),
      ).toEqual(['fe80::1', 'fe80::bad']);
    }
    expect(blankCandidates([real, fake, blank({ ipv4: '10.0.0.9' })], '10.0.0.2')).toEqual([]);
  });

  test('satu softwareId = satu kandidat; tanpa softwareId kunci = MAC; IPv6 diisi dari paket mana pun', () => {
    const second = blank({ mac: '02:00:00:00:00:02', ipv6: 'fe80::2', interfaceName: 'ether4' });
    expect(blankCandidates([blank(), second], '10.0.0.2')).toMatchObject([
      { mac: '02:00:00:00:00:02', ipv6: 'fe80::2', port: 'ether4' },
    ]);
    const plain = blank({ softwareId: undefined });
    // IPv6 sama ditulis berulang (juga dari MAC lain) tetap satu; paket tanpa IPv6 tetap digabung.
    expect(blankCandidates([second, blank(), second], '10.0.0.2')).toHaveLength(1);
    const other = blank({ softwareId: undefined, mac: '02:00:00:00:00:02' });
    expect(blankCandidates([plain, plain, other], '10.0.0.2').map((c) => c.key)).toEqual([
      '02:00:00:00:00:01',
      '02:00:00:00:00:02',
    ]);
  });
});
