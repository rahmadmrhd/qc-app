// Tes pengurai dan pengelompok MNDP (murni).
import { describe, expect, test } from 'bun:test';
import { groupMndpDevices, type MndpPacket, parseMndp } from './mndp';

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

// biome-ignore lint/suspicious/noControlCharactersInRegex: sengaja memeriksa karakter kontrol
const UNSAFE = /[\u0000-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩]/;

describe('parseMndp: teks tak dipercaya', () => {
  test('identity 65 KB berisi baris baru dan pengatur arah dipotong 100 karakter tanpa karakter kontrol', () => {
    const evil = `A\nB\r‮⁦‏\u0007\u007F\u0085${'x'.repeat(65_000)}`;
    const parsed = parseMndp(packetOf(tlv(5, utf8(evil))));
    expect((parsed.identity ?? '').length).toBe(100);
    expect(parsed.identity?.startsWith('AB')).toBe(true);
    expect(UNSAFE.test(parsed.identity ?? '')).toBe(false);
  });

  test('semua bidang teks dipotong dan dibersihkan', () => {
    const dirty = `${'y'.repeat(300)}‮abc`;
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
      expect(UNSAFE.test(parsed[key] ?? '')).toBe(false);
    }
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

  test('paket bukan MikroTik atau tanpa ipv4 dibuang', () => {
    const devices = groupMndpDevices([
      packet({ platform: 'Lainnya', softwareId: 'X', ipv4: '10.0.0.1' }),
      packet({ platform: 'MikroTik', softwareId: 'Y' }),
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
