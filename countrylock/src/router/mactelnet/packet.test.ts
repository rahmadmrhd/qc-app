import { describe, expect, test } from 'bun:test';
import {
  ControlType,
  control,
  decodePacket,
  encodePacket,
  PacketType,
  splitPayload,
} from './packet';

const bytes = (hex: string) => new Uint8Array(Buffer.from(hex.replaceAll(' ', ''), 'hex'));
const hex = (value: Uint8Array) => Buffer.from(value).toString('hex');

const pc = bytes('020000000001');
const router = bytes('020000000002');

test('encodePacket: header 22 byte arah klien', () => {
  const packet = encodePacket({
    type: PacketType.Data,
    srcMac: pc,
    dstMac: router,
    sessionKey: 0xbeef,
    counter: 0x01020304,
    payload: bytes('aabb'),
  });
  expect(hex(packet)).toBe('0101020000000001020000000002beef001501020304aabb');
  const empty = encodePacket({
    type: PacketType.Start,
    srcMac: pc,
    dstMac: router,
    sessionKey: 1,
    counter: 0,
  });
  expect(empty.length).toBe(22);
});

describe('decodePacket (server ke klien)', () => {
  const expected = { srcMac: router, dstMac: pc, sessionKey: 0xbeef };
  // Arah server: jenis klien di offset 14, kunci sesi di offset 16.
  const wire = bytes('0101 020000000002 020000000001 0015 beef 00000102 414243');

  test('paket yang cocok dibaca, juga dari subarray', () => {
    const pooled = new Uint8Array(wire.length + 5);
    pooled.set(wire, 3);
    for (const input of [wire, pooled.subarray(3, 3 + wire.length)]) {
      expect(decodePacket(input, expected)).toEqual({
        type: PacketType.Data,
        counter: 0x102,
        payload: bytes('414243'),
      });
    }
  });

  test('MAC atau kunci sesi beda = null', () => {
    expect(decodePacket(wire, { ...expected, srcMac: pc })).toBeNull();
    expect(decodePacket(wire, { ...expected, dstMac: router })).toBeNull();
    expect(decodePacket(wire, { ...expected, sessionKey: 0xbeee })).toBeNull();
  });

  test('panjang < 18, versi atau jenis tak dikenal = null', () => {
    expect(decodePacket(wire.subarray(0, 17), expected)).toBeNull();
    expect(decodePacket(new Uint8Array([2, ...wire.subarray(1)]), expected)).toBeNull();
    expect(decodePacket(new Uint8Array([1, 7, ...wire.subarray(2)]), expected)).toBeNull();
  });

  test('18 sampai 21 byte: tanpa penghitung, payload kosong', () => {
    expect(decodePacket(wire.subarray(0, 18), expected)).toEqual({
      type: PacketType.Data,
      counter: 0,
      payload: new Uint8Array(0),
    });
  });
});

test('control: magic, jenis, panjang BE, isi', () => {
  expect(hex(control(ControlType.Username, bytes('6162')))).toBe('563412ff03000000026162');
  expect(hex(control(ControlType.BeginAuth))).toBe('563412ff0000000000');
});

describe('splitPayload', () => {
  const salt = control(ControlType.Salt, bytes('010203'));
  const end = control(ControlType.EndAuth);
  const text = bytes('68616c6f');

  test('dua kontrol beruntun lalu teks', () => {
    expect(splitPayload(new Uint8Array([...salt, ...end, ...text]))).toEqual({
      controls: [
        { type: ControlType.Salt, data: bytes('010203') },
        { type: ControlType.EndAuth, data: new Uint8Array(0) },
      ],
      text,
    });
  });

  test('tanpa magic = seluruhnya teks', () => {
    expect(splitPayload(text)).toEqual({ controls: [], text });
  });

  test('kontrol terpotong = berhenti tanpa melempar dan tidak jadi teks', () => {
    for (const broken of [
      bytes('563412ff01ffffffff41'),
      bytes('563412ff0100'),
      salt.subarray(0, 10),
    ]) {
      expect(splitPayload(new Uint8Array([...end, ...broken]))).toEqual({
        controls: [{ type: ControlType.EndAuth, data: new Uint8Array(0) }],
        text: new Uint8Array(0),
      });
    }
  });
});
