/** Format kawat MAC-Telnet (spek router kosong §5.6). Murni, tanpa I/O. */

// biome-ignore lint/suspicious/noConstEnum: bentuk antarmuka dari rencana task; impor sumber .ts langsung.
export const enum PacketType {
  Start = 0,
  Data = 1,
  Ack = 2,
  End = 255,
}

// biome-ignore lint/suspicious/noConstEnum: sama dengan PacketType.
export const enum ControlType {
  BeginAuth = 0,
  Salt = 1,
  Password = 2,
  Username = 3,
  TermType = 4,
  Width = 5,
  Height = 6,
  EndAuth = 9,
}

const HEADER = 22;
/** Di bawah ini kunci sesi belum lengkap. */
const HEADER_MIN = 18;
const CLIENT_TYPE = 0x0015;
const MAGIC = [0x56, 0x34, 0x12, 0xff] as const;
const CONTROL_HEADER = 9;

const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/** Arah klien ke server: kunci sesi di offset 14, jenis klien di offset 16. */
export function encodePacket(p: {
  type: PacketType;
  srcMac: Uint8Array;
  dstMac: Uint8Array;
  sessionKey: number;
  counter: number;
  payload?: Uint8Array;
}): Uint8Array {
  const out = new Uint8Array(HEADER + (p.payload?.length ?? 0));
  out[0] = 1;
  out[1] = p.type;
  out.set(p.srcMac, 2);
  out.set(p.dstMac, 8);
  view(out).setUint16(14, p.sessionKey);
  view(out).setUint16(16, CLIENT_TYPE);
  view(out).setUint32(18, p.counter);
  if (p.payload) out.set(p.payload, HEADER);
  return out;
}

const sameMac = (bytes: Uint8Array, offset: number, mac: Uint8Array) =>
  mac.length === 6 && mac.every((byte, i) => bytes[offset + i] === byte);

/**
 * Arah server ke klien: jenis klien di offset 14, kunci sesi di offset 16.
 * `expect` = isi kawat paket masuk: `srcMac` MAC router, `dstMac` MAC komputer ini.
 * Paket 18 sampai 21 byte tak punya penghitung lengkap: `counter` 0, `payload` kosong.
 */
export function decodePacket(
  bytes: Uint8Array,
  expect: { srcMac: Uint8Array; dstMac: Uint8Array; sessionKey: number },
): { type: PacketType; counter: number; payload: Uint8Array } | null {
  if (bytes.length < HEADER_MIN || bytes[0] !== 1) return null;
  const type = bytes[1];
  if (
    type !== PacketType.Start &&
    type !== PacketType.Data &&
    type !== PacketType.Ack &&
    type !== PacketType.End
  ) {
    return null;
  }
  if (!sameMac(bytes, 2, expect.srcMac) || !sameMac(bytes, 8, expect.dstMac)) return null;
  if (view(bytes).getUint16(16) !== expect.sessionKey) return null;
  return {
    type,
    counter: bytes.length >= HEADER ? view(bytes).getUint32(18) : 0,
    payload: new Uint8Array(bytes.subarray(HEADER)),
  };
}

export function control(type: ControlType, data: Uint8Array = new Uint8Array(0)): Uint8Array {
  const out = new Uint8Array(CONTROL_HEADER + data.length);
  out.set(MAGIC);
  out[4] = type;
  view(out).setUint32(5, data.length);
  out.set(data, CONTROL_HEADER);
  return out;
}

/** Kontrol di depan, sisanya teks terminal. Kontrol yang terpotong dibuang, bukan dijadikan teks. */
export function splitPayload(payload: Uint8Array): {
  controls: { type: number; data: Uint8Array }[];
  text: Uint8Array;
} {
  const controls: { type: number; data: Uint8Array }[] = [];
  let at = 0;
  while (MAGIC.every((byte, i) => payload[at + i] === byte)) {
    const start = at + CONTROL_HEADER;
    const end = start <= payload.length ? start + view(payload).getUint32(at + 5) : Infinity;
    if (end > payload.length) return { controls, text: new Uint8Array(0) };
    controls.push({
      type: payload[at + 4] ?? 0,
      data: new Uint8Array(payload.subarray(start, end)),
    });
    at = end;
  }
  return { controls, text: new Uint8Array(payload.subarray(at)) };
}
