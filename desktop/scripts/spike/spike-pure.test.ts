import { describe, expect, test } from 'vitest';
import { ArgsError, isPrivateIpv4, isSafeAdapterName, parseArgs, parseStages } from './args';
import { Cleanup, installSignalCleanup } from './cleanup';
import { cidrOverlaps, sweepLeftovers } from './common';
import { detectComputerPort, normalizeMac } from './mac';
import { parseMndp } from './mndp';
import { MASKED, redactText, redactValue, shrinkSample } from './redact';
import { isRestId } from './rest';
import { hostKeyInfo } from './ssh';
import { project } from './stage-a';

describe('penyamaran', () => {
  test('field rahasia bersarang dalam objek dan larik', () => {
    const input = {
      name: 'admin',
      password: 'abc',
      nested: {
        'private-key': 'x',
        ok: 1,
        deeper: [{ Secret: 's', fine: 'baik' }, { apiToken: 't' }],
      },
      list: [{ passphrase: 'p' }, 'teks biasa'],
    };
    expect(redactValue(input)).toEqual({
      name: 'admin',
      password: MASKED,
      nested: {
        'private-key': MASKED,
        ok: 1,
        deeper: [{ Secret: MASKED, fine: 'baik' }, { apiToken: MASKED }],
      },
      list: [{ passphrase: MASKED }, 'teks biasa'],
    });
  });

  test('base64 panjang disamarkan, nilai pendek dan sidik jari berpemisah titik dua tidak', () => {
    const base64 = `AAAAB3NzaC1yc2EAAAADAQABAAABgQC${'x'.repeat(40)}==`;
    expect(redactText(`kunci ${base64} selesai`)).toBe(`kunci ${MASKED} selesai`);
    const info = hostKeyInfo(
      Buffer.concat([Buffer.from([0, 0, 0, 7]), Buffer.from('ssh-rsa'), Buffer.from('payload')]),
    );
    expect(info.algoritma).toBe('ssh-rsa');
    expect(info.sidikJari).toMatch(/^([0-9a-f]{2}:){31}[0-9a-f]{2}$/);
    expect(redactValue(info)).toEqual(info);
    expect(redactValue({ algoritma: 'ssh-rsa' })).toEqual({ algoritma: 'ssh-rsa' });
  });

  test('jalur berkas panjang tidak dianggap base64', () => {
    const path =
      'C:/Users/RAHMAD~1/AppData/Local/Temp/claude/6bb9ef6f3dc8209b/3c485954-35b5/scratchpad/out';
    expect(redactText(path)).toBe(path);
    expect(redactText('hasil di /Users/a/b/c/d/e/f/g/h/i/j/k/l/m/n/o/p/q/r/s')).toContain(
      '/Users/a/b/c',
    );
  });

  test('pola password= di teks bebas dan nilai rahasia persis', () => {
    expect(redactText('/user add name=a password=hunter2 group=full')).toBe(
      `/user add name=a password=${MASKED} group=full`,
    );
    expect(redactText('login dengan "sandi-ku" ok', { secrets: ['sandi-ku'] })).toBe(
      `login dengan "${MASKED}" ok`,
    );
    expect(redactText('tanpa rahasia', { secrets: [''] })).toBe('tanpa rahasia');
  });

  test('string panjang dipotong dan contoh respons diperkecil', () => {
    expect(redactText('a'.repeat(50), { maxString: 10 })).toContain('dipotong');
    const sample = shrinkSample(
      Array.from({ length: 30 }, (_, i) => ({ i })),
      3,
    ) as unknown[];
    expect(sample).toHaveLength(4);
    expect(String(sample[3])).toContain('27 butir lagi');
  });

  test('M6: hex paket MNDP tidak ikut tersamar; teks hex di field lain tetap kena aturan', () => {
    const hex = 'ab'.repeat(120);
    expect(redactValue({ hex, from: '1.2.3.4' })).toEqual({ hex, from: '1.2.3.4' });
    expect(redactValue({ catatan: hex })).toEqual({ catatan: MASKED });
  });

  test('CIDR yang saling menumpang', () => {
    expect(cidrOverlaps('10.255.254.1/30', '10.255.254.0/30')).toBe(true);
    expect(cidrOverlaps('10.0.0.5/8', '10.255.254.0/30')).toBe(true);
    expect(cidrOverlaps('10.255.254.0/24', '10.255.254.0/30')).toBe(true);
    expect(cidrOverlaps('10.255.254.4/30', '10.255.254.0/30')).toBe(false);
    expect(cidrOverlaps('192.168.88.2/24', '10.255.254.0/30')).toBe(false);
    expect(cidrOverlaps('rusak', '10.255.254.0/30')).toBe(false);
  });

  test('proyeksi /user hanya nama dan grup, skrip dipotong', () => {
    const users = project('/rest/user', [
      { name: 'admin', group: 'full', password: 'x', 'last-logged-in': 'y' },
    ]);
    expect(users).toEqual([{ name: 'admin', group: 'full' }]);
    const scripts = project('/rest/system/script', [
      { name: 's', source: ':local pw "12:abcRAHASIA"', comment: 'c' },
    ]);
    expect(scripts).toEqual([
      { name: 's', comment: 'c', 'source-length': ':local pw "12:abcRAHASIA"'.length },
    ]);
    expect(JSON.stringify(scripts)).not.toContain('RAHASIA');
  });
});

describe('MNDP', () => {
  function tlv(type: number, value: Buffer): Buffer {
    const head = Buffer.alloc(4);
    head.writeUInt16BE(type, 0);
    head.writeUInt16BE(value.length, 2);
    return Buffer.concat([head, value]);
  }

  test('mengurai TLV paket sintetis', () => {
    const uptime = Buffer.alloc(4);
    uptime.writeUInt32LE(3600, 0);
    const packet = Buffer.concat([
      Buffer.from([0, 0, 0, 1]),
      tlv(1, Buffer.from([0x00, 0x0c, 0x42, 0xaa, 0xbb, 0xcc])),
      tlv(5, Buffer.from('Country Lock - 03')),
      tlv(7, Buffer.from('7.22.2 (stable)')),
      tlv(8, Buffer.from('MikroTik')),
      tlv(10, uptime),
      tlv(11, Buffer.from('ABCD-1234')),
      tlv(12, Buffer.from('RB850Gx2')),
      tlv(14, Buffer.from([1])),
      tlv(16, Buffer.from('ether1')),
      tlv(17, Buffer.from([192, 168, 88, 2])),
      tlv(99, Buffer.from('?')),
    ]);
    expect(parseMndp(packet)).toEqual({
      mac: '00:0c:42:aa:bb:cc',
      identity: 'Country Lock - 03',
      version: '7.22.2 (stable)',
      platform: 'MikroTik',
      uptimeSeconds: 3600,
      softwareId: 'ABCD-1234',
      board: 'RB850Gx2',
      unpack: '\u0001',
      interfaceName: 'ether1',
      ipv4: '192.168.88.2',
      truncated: false,
      unknownTypes: [99],
    });
  });

  test('paket terpotong ditandai, tidak melempar', () => {
    const packet = Buffer.concat([
      Buffer.from([0, 0, 0, 1]),
      tlv(5, Buffer.from('abcdef')),
    ]).subarray(0, 9);
    const parsed = parseMndp(packet);
    expect(parsed.truncated).toBe(true);
    expect(parseMndp(Buffer.from([1, 2])).truncated).toBe(true);
  });
});

describe('MAC dan port komputer', () => {
  test('normalisasi menerima berbagai pemisah dan huruf', () => {
    expect(normalizeMac('aa-bb-cc-dd-ee-ff')).toBe('AABBCCDDEEFF');
    expect(normalizeMac('AA:BB:CC:DD:EE:FF')).toBe('AABBCCDDEEFF');
    expect(normalizeMac('aabb.ccdd.eeff')).toBe('AABBCCDDEEFF');
    expect(normalizeMac('aabbccddeeff')).toBe('AABBCCDDEEFF');
    expect(normalizeMac('zz-bb')).toBeUndefined();
    expect(normalizeMac(undefined)).toBeUndefined();
  });

  test('cocok dengan tabel host walau beda format; tak ditemukan memberi daftar host', () => {
    const rows = [
      { 'mac-address': '11:22:33:44:55:66', 'on-interface': 'ether1', bridge: 'B1' },
      { 'mac-address': 'AA:BB:CC:DD:EE:FF', 'on-interface': 'ether4', bridge: 'B2' },
    ];
    expect(detectComputerPort(rows, 'aa-bb-cc-dd-ee-ff')).toEqual({
      found: true,
      onInterface: 'ether4',
      bridge: 'B2',
    });
    const miss = detectComputerPort(rows, '00-00-00-00-00-01');
    expect(miss.found).toBe(false);
    expect(miss.hosts).toHaveLength(2);
    expect(detectComputerPort('bukan larik', 'aa-bb-cc-dd-ee-ff').found).toBe(false);
  });
});

describe('argumen', () => {
  const base = ['--router', '192.168.88.2'];

  test('alamat privat RFC1918 diterima, publik dan aneh ditolak', () => {
    for (const ip of ['10.0.0.1', '172.16.0.1', '172.31.255.254', '192.168.88.2'])
      expect(isPrivateIpv4(ip)).toBe(true);
    for (const ip of [
      '8.8.8.8',
      '172.32.0.1',
      '192.169.0.1',
      '11.0.0.1',
      '300.1.1.1',
      'abc',
      '127.0.0.1',
    ]) {
      expect(isPrivateIpv4(ip)).toBe(false);
    }
    expect(() => parseArgs(['--router', '8.8.8.8'])).toThrow(ArgsError);
    expect(() => parseArgs([])).toThrow(/--router wajib/);
  });

  test('loopback hanya dengan bendera tes', () => {
    expect(() => parseArgs(['--router', '127.0.0.1'])).toThrow(ArgsError);
    expect(parseArgs(['--router', '127.0.0.1', '--allow-loopback-for-test']).router).toBe(
      '127.0.0.1',
    );
    expect(() => parseArgs(['--router', '8.8.8.8', '--allow-loopback-for-test'])).toThrow(
      ArgsError,
    );
  });

  test('tahap, angka, bawaan, dan "--" dari bun', () => {
    expect(parseStages('c,a')).toEqual(['A', 'C']);
    expect(() => parseStages('A,D')).toThrow(/A, B, C/);
    const args = parseArgs([
      '--',
      ...base,
      '--stages=B,A',
      '--big-mb',
      '3',
      '--empty-password',
      '--yes',
    ]);
    expect(args).toMatchObject({
      stages: ['A', 'B'],
      bigMb: 3,
      emptyPassword: true,
      yes: true,
      user: 'admin',
      restPort: 80,
      sshPort: 22,
    });
    expect(() => parseArgs([...base, '--big-mb', 'x'])).toThrow(ArgsError);
    expect(() => parseArgs([...base, '--rest-port', '70000'])).toThrow(ArgsError);
    expect(() => parseArgs([...base, '--tak-dikenal'])).toThrow(/tak dikenal/);
    expect(parseArgs(['--help']).help).toBe(true);
  });

  test('sandi tidak boleh lewat argumen', () => {
    expect(() => parseArgs([...base, '--password', 'x'])).toThrow(
      /sandi tidak boleh lewat argumen/,
    );
    expect(() => parseArgs([...base, '--password=x'])).toThrow(/sandi tidak boleh/);
  });

  test('nama adapter berwildcard ditolak', () => {
    expect(isSafeAdapterName('Ethernet 2')).toBe(true);
    expect(isSafeAdapterName('Ethernet*')).toBe(false);
    expect(isSafeAdapterName('a"; calc')).toBe(false);
  });

  test('id REST divalidasi', () => {
    expect(isRestId('*1A')).toBe(true);
    expect(isRestId('1A')).toBe(false);
    expect(isRestId('*1a/../x')).toBe(false);
  });

  test('id berkas RouterOS 7 (`**...`, terukur di router nyata) diterima, bentuk berbahaya tidak', () => {
    expect(isRestId('**DnelqqLGKzo9qNqeDTYiCxFOij2EHPWmgfc3MUC3')).toBe(true);
    expect(isRestId('**2akN9OK1f4oJO90tIeblXTFtoYE34r6')).toBe(true);
    expect(isRestId('**short')).toBe(false);
    expect(isRestId('**abcdefgh/../x')).toBe(false);
    expect(isRestId('**abcdefgh.x')).toBe(false);
    expect(isRestId('***abcdefghijkl')).toBe(false);
  });
});

describe('pembersihan', () => {
  test('satu sisa yang idnya ditolak tidak menghentikan penghapusan sisa lain (regresi spike 2026-12-06)', async () => {
    const rows: Record<string, Record<string, unknown>[]> = {
      '/rest/ip/pool': [{ '.id': '*1A', name: 'qcspike-r1' }],
      '/rest/file': [{ '.id': 'bentuk-tak-dikenal', name: 'qcspike-r1.txt' }],
    };
    const deleted: string[] = [];
    const rest = {
      list: async (path: string) => ({
        rows: rows[path] ?? [],
        result: { ok: true, status: 200, ms: 0, json: rows[path] ?? [], text: '' },
      }),
      delete: async (path: string, id: string) => {
        if (!isRestId(id)) throw new Error(`id REST tidak sah: ${id}`);
        deleted.push(`${path}/${id}`);
        return { ok: true, status: 204, ms: 0, json: undefined, text: '' };
      },
    };
    const logs: string[] = [];
    // Pembaca kedua (pemindaian ulang) mengembalikan data yang sama; yang diuji hanya bahwa tak ada lemparan.
    await sweepLeftovers({ rest, log: (m: string) => logs.push(m) } as never);
    expect(deleted).toEqual(['/rest/ip/pool/*1A']);
    expect(logs.some((l) => l.includes('GAGAL') && l.includes('qcspike-r1.txt'))).toBe(true);
  });

  test('objek yang terdaftar setelah sinyal (permintaan masih terbang) dihapus seketika', async () => {
    const cleanup = new Cleanup();
    const removed: string[] = [];
    cleanup.close();
    cleanup.add('s', 'terlambat', async () => {
      removed.push('terlambat');
    });
    expect(await cleanup.drainLate()).toEqual([]);
    expect(removed).toEqual(['terlambat']);
    expect(cleanup.pending()).toEqual([]);
  });

  test('terbalik, lanjut walau satu gagal, dan tidak mengulang yang selesai', async () => {
    const order: string[] = [];
    const cleanup = new Cleanup();
    cleanup.add('s', 'satu', async () => {
      order.push('satu');
    });
    cleanup.add('s', 'dua', async () => {
      order.push('dua');
      throw new Error('gagal dua');
    });
    cleanup.add('t', 'tiga', async () => {
      order.push('tiga');
    });
    const failures = await cleanup.run();
    expect(order).toEqual(['tiga', 'dua', 'satu']);
    expect(failures).toEqual([{ label: 'dua', error: 'gagal dua' }]);
    expect(cleanup.pending()).toEqual(['dua']);
    order.length = 0;
    await cleanup.run();
    expect(order).toEqual(['dua']);
    await cleanup.run('t');
    expect(order).toEqual(['dua']);
  });

  test('sinyal: menjalankan pembersihan lalu keluar 130; sinyal kedua diabaikan selama berjalan', async () => {
    const handlers = new Map<string, () => void>();
    const target = {
      on: (name: string, fn: () => void) => {
        handlers.set(name, fn);
      },
      off: (name: string) => {
        handlers.delete(name);
      },
    };
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    let ran = 0;
    const cleanup = new Cleanup();
    cleanup.add('s', 'tahan', async () => {
      ran += 1;
      await gate;
    });
    const exits: number[] = [];
    const logs: string[] = [];
    const uninstall = installSignalCleanup(
      target,
      cleanup,
      (m) => logs.push(m),
      (code) => exits.push(code),
      { beforeExit: () => exits.push(-1) },
    );
    handlers.get('SIGINT')?.();
    handlers.get('SIGINT')?.();
    await new Promise((r) => setTimeout(r, 20));
    expect(exits).toEqual([]);
    expect(logs.some((l) => l.includes('mohon tunggu'))).toBe(true);
    release();
    await new Promise((r) => setTimeout(r, 100));
    expect(ran).toBe(1);
    expect(exits).toEqual([-1, 130]);
    uninstall.uninstall();
    expect(handlers.size).toBe(0);
  });
});
