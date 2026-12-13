// MNDP (MikroTik Neighbor Discovery, UDP 5678): hanya mendengarkan, tidak pernah mengirim apa pun.
// Format: header 4 byte, lalu TLV `type(uint16 BE) len(uint16 BE) value`.

import { createSocket } from 'node:dgram';

export interface MndpParsed {
  mac?: string;
  identity?: string;
  version?: string;
  platform?: string;
  uptimeSeconds?: number;
  softwareId?: string;
  board?: string;
  unpack?: string;
  interfaceName?: string;
  ipv4?: string;
  truncated: boolean;
  unknownTypes: number[];
}

const text = (b: Buffer): string => b.toString('utf8').replace(/\0+$/, '');

export function parseMndp(packet: Buffer): MndpParsed {
  const result: MndpParsed = { truncated: false, unknownTypes: [] };
  if (packet.length < 4) {
    result.truncated = true;
    return result;
  }
  let offset = 4;
  while (offset < packet.length) {
    if (offset + 4 > packet.length) {
      result.truncated = true;
      break;
    }
    const type = packet.readUInt16BE(offset);
    const length = packet.readUInt16BE(offset + 2);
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
        if (length === 4) result.uptimeSeconds = value.readUInt32LE(0);
        break;
      case 11:
        result.softwareId = text(value);
        break;
      case 12:
        result.board = text(value);
        break;
      case 14:
        result.unpack = text(value);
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

export interface MndpCapture {
  from: string;
  hex: string;
  parsed: MndpParsed;
}

export interface MndpResult {
  listening: boolean;
  /** Galat bind (mis. diblokir Windows Firewall atau portnya sedang dipakai); bukan galat fatal. */
  bindError?: string;
  packets: MndpCapture[];
}

export interface MndpOptions {
  port: number;
  bind: string;
  seconds: number;
}

export function listenMndp(options: MndpOptions): Promise<MndpResult> {
  return new Promise((resolve) => {
    const packets: MndpCapture[] = [];
    const socket = createSocket({ type: 'udp4', reuseAddr: true });
    let settled = false;
    const finish = (result: MndpResult): void => {
      if (settled) return;
      settled = true;
      try {
        socket.close();
      } catch {
        // sudah tertutup
      }
      resolve(result);
    };
    socket.on('error', (error) => {
      finish({ listening: false, bindError: error.message, packets });
    });
    socket.on('message', (message, remote) => {
      if (packets.length >= 200) return;
      packets.push({
        from: remote.address,
        hex: message.toString('hex'),
        parsed: parseMndp(message),
      });
    });
    socket.bind(options.port, options.bind, () => {
      setTimeout(() => finish({ listening: true, packets }), options.seconds * 1000);
    });
  });
}
