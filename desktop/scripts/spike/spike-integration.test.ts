// Uji terpadu melawan router PALSU di 127.0.0.1 (tidak pernah menyambung ke perangkat nyata).

import { createSocket } from 'node:dgram';
import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { removeTempDir } from '../../test-support/safe-rm';
import { sweepRun } from './common';
import { type FakeRouter, type FakeRouterOptions, startFakeRouter } from './fake-router';
import { RestClient } from './rest';
import { type RunDeps, runSpike } from './router-jump-spike';
import { connectSsh } from './ssh';

const SECRET = 'rahasia-router-12345';
let router: FakeRouter | undefined;
let out = '';

beforeEach(() => {
  out = mkdtempSync(join(tmpdir(), 'spike-test-'));
});

afterEach(async () => {
  await router?.close();
  router = undefined;
  await removeTempDir(out);
});

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

interface Run {
  code: number;
  lines: string[];
  report: {
    temuan: { id: string; verdict: string; detail: string }[];
    langkah: { stage: string; name: string; ok: boolean }[];
    fakta: Record<string, Record<string, unknown>>;
  };
}

let mndpPortCounter = 47000 + Math.floor(Math.random() * 1000);

async function run(
  fake: FakeRouter,
  extra: string[],
  deps: Partial<RunDeps> & { confirm?: boolean; password?: string; sendMndp?: boolean } = {},
): Promise<Run> {
  const lines: string[] = [];
  mndpPortCounter += 1;
  const mndpPort = mndpPortCounter;
  const argv = [
    '--router',
    '127.0.0.1',
    '--allow-loopback-for-test',
    '--rest-port',
    String(fake.restPort),
    '--ssh-port',
    String(fake.sshPort),
    '--out',
    out,
    '--big-mb',
    '1',
    '--mndp-port',
    String(mndpPort),
    '--mndp-seconds',
    '1',
    '--mndp-bind',
    '127.0.0.1',
    ...extra,
  ];
  // Kirim paket MNDP berulang selama run berjalan (waktu mulai dengar tak pasti).
  let mndpTimer: ReturnType<typeof setInterval> | undefined;
  const mndpSocket = createSocket('udp4');
  if (deps.sendMndp !== false) {
    const identity = Buffer.from('Country Lock - 03');
    const head = Buffer.alloc(4);
    head.writeUInt16BE(5, 0);
    head.writeUInt16BE(identity.length, 2);
    const packet = Buffer.concat([Buffer.from([0, 0, 0, 1]), head, identity]);
    mndpTimer = setInterval(() => mndpSocket.send(packet, mndpPort, '127.0.0.1'), 100);
  }
  const code = await runSpike(argv, {
    io: {
      out: (m) => lines.push(m),
      err: (m) => lines.push(m),
      confirm: async () => deps.confirm ?? true,
      promptSecret: async () => deps.password ?? '',
    },
    env: deps.env ?? {},
    runId: 'abc123',
    timing: { retryDelayMs: 10, settleDelayMs: 20, sftpStallMs: 5000 },
    getAdapterMac: deps.getAdapterMac,
    signalTarget: { on: () => process, off: () => process },
    exit: () => {},
    ...deps,
  });
  clearInterval(mndpTimer);
  mndpSocket.close();
  let report: Run['report'];
  try {
    report = JSON.parse(readFileSync(join(out, 'laporan.json'), 'utf8')) as Run['report'];
  } catch {
    report = { temuan: [], langkah: [], fakta: {} };
  }
  return { code, lines, report };
}

const finding = (r: Run, id: string) => r.report.temuan.find((t) => t.id === id);
const start = async (options: FakeRouterOptions = {}): Promise<FakeRouter> => {
  router = await startFakeRouter(options);
  return router;
};
const wrote = (fake: FakeRouter): boolean => fake.requests.some((r) => r.method !== 'GET');
const spikeFiles = (fake: FakeRouter): string[] =>
  fake.fileNames().filter((n) => n.includes('qcspike'));
const leftovers = (fake: FakeRouter): string[] =>
  ['interface/bridge', 'ip/address', 'ip/pool', 'ip/firewall/nat', 'system/script']
    .flatMap((p) => fake.rows(p))
    .map((r) => String(r.name ?? r.comment ?? ''))
    .filter((n) => n.startsWith('qcspike'));

describe('tahap A (hanya-baca)', () => {
  test('membaca semua, host key, MNDP, dan port komputer; tanpa penulisan dan tanpa rahasia di berkas', async () => {
    const fake = await start();
    const r = await run(fake, ['--empty-password', '--stages', 'A', '--adapter', 'Ethernet 2'], {
      getAdapterMac: async () => 'AA-BB-CC-DD-EE-FF',
    });
    expect(r.code).toBe(0);
    expect(wrote(fake)).toBe(false);
    expect(finding(r, 'versi')?.verdict).toBe('terbukti');
    expect(finding(r, 'versi')?.detail).toContain('7.22.2');
    expect(finding(r, 'device-mode')?.verdict).toBe('terbukti');
    expect(finding(r, 'host-key')).toMatchObject({ verdict: 'terbukti' });
    expect(finding(r, 'host-key')?.detail).toContain('ssh-rsa');
    expect(finding(r, 'mndp')?.verdict).toBe('terbukti');
    expect(finding(r, 'port-komputer')).toMatchObject({ verdict: 'terbukti' });
    expect(finding(r, 'port-komputer')?.detail).toContain('ether3');
    expect(finding(r, 'ip-neighbor')?.verdict).toBe('terbukti');
    // /disk tidak ada di router palsu: dicatat gagal, tahap tetap jalan.
    expect(r.report.langkah.find((s) => s.name === 'GET /rest/disk')?.ok).toBe(false);
    // Folder keluaran: laporan, mentah; /user sudah diproyeksi dan tanpa rahasia.
    const all = walk(out);
    expect(all.some((f) => f.endsWith('laporan.md'))).toBe(true);
    const userRaw = all.find((f) => f.includes('rest-user'));
    expect(userRaw).toBeDefined();
    const text = all.map((f) => readFileSync(f, 'utf8')).join('\n');
    expect(text).not.toContain('RAHASIA-JANGAN-BOCOR');
    expect(JSON.parse(readFileSync(userRaw as string, 'utf8')).body).toEqual([
      { name: 'admin', group: 'full' },
    ]);
  });

  test('MAC tak ada di tabel host dan MNDP sunyi: temuan gagal, bukan galat fatal', async () => {
    const fake = await start({ hostMacs: ['11:22:33:44:55:66'] });
    const r = await run(fake, ['--empty-password', '--stages', 'A', '--adapter', 'X'], {
      getAdapterMac: async () => 'AA-BB-CC-DD-EE-FF',
      sendMndp: false,
    });
    expect(r.code).toBe(0);
    expect(finding(r, 'port-komputer')?.verdict).toBe('gagal');
    expect(finding(r, 'mndp')?.verdict).toBe('tak terukur');
  });

  test('router tidak terjangkau: pembacaan REST berhenti di langkah pertama, tahap tidak menggantung', async () => {
    const fake = await start();
    const r = await run(fake, ['--empty-password', '--stages', 'A', '--rest-port', '1'], {
      sendMndp: false,
    });
    expect(r.code).toBe(0);
    expect(r.report.langkah.filter((s) => s.name.startsWith('GET'))).toHaveLength(1);
    expect(finding(r, 'rest-baca')?.verdict).toBe('gagal');
    expect(finding(r, 'host-key')?.verdict).toBe('terbukti');
  });

  test('sidik jari host key yang beda dari tahap A membatalkan sambungan SSH', async () => {
    const fake = await start();
    await expect(
      connectSsh(
        { host: '127.0.0.1', port: fake.sshPort, user: 'admin', password: '' },
        'aa:bb:cc',
      ),
    ).rejects.toThrow(/sidik jari/);
  });

  test('folder hasil yang tidak bisa dibuat: berhenti sebelum menyentuh router', async () => {
    const fake = await start();
    writeFileSync(join(out, 'ada.txt'), 'x');
    const lines: string[] = [];
    const code = await runSpike(
      [
        '--router',
        '127.0.0.1',
        '--allow-loopback-for-test',
        '--empty-password',
        '--rest-port',
        String(fake.restPort),
        '--out',
        join(out, 'ada.txt', 'x'),
      ],
      {
        io: {
          out: (m) => lines.push(m),
          err: (m) => lines.push(m),
          confirm: async () => true,
          promptSecret: async () => '',
        },
      },
    );
    expect(code).toBe(1);
    expect(lines.join(' ')).toContain('Folder hasil tidak bisa dibuat');
    expect(fake.requests).toHaveLength(0);
  });

  test('sandi salah: langkah gagal dengan 401, tanpa crash', async () => {
    const fake = await start({ password: 'beda' });
    const r = await run(fake, ['--empty-password', '--stages', 'A']);
    expect(r.code).toBe(0);
    expect(r.report.langkah.filter((s) => s.name.startsWith('GET')).every((s) => !s.ok)).toBe(true);
    expect(finding(r, 'rest-baca')?.verdict).toBe('gagal');
  });

  test('sandi dari env dibaca sekali, dibuang dari env, dan tak muncul di layar atau berkas', async () => {
    const fake = await start({ password: SECRET });
    const env: NodeJS.ProcessEnv = { SPIKE_ROUTER_PASSWORD: SECRET };
    const r = await run(fake, ['--stages', 'A'], { env });
    expect(env.SPIKE_ROUTER_PASSWORD).toBeUndefined();
    expect(finding(r, 'versi')?.verdict).toBe('terbukti');
    const text = [...r.lines, ...walk(out).map((f) => readFileSync(f, 'utf8'))].join('\n');
    expect(text).not.toContain(SECRET);
  });

  test('sandi dari prompt tersembunyi; prompt kosong ditolak', async () => {
    const fake = await start({ password: SECRET });
    const ok = await run(fake, ['--stages', 'A'], { password: SECRET });
    expect(finding(ok, 'versi')?.verdict).toBe('terbukti');
    expect([...ok.lines].join('\n')).not.toContain(SECRET);
    const empty = await run(fake, ['--stages', 'A'], { password: '' });
    expect(empty.code).toBe(1);
  });

  test('argumen salah: kode 1 dan tak menyambung', async () => {
    const fake = await start();
    const lines: string[] = [];
    const code = await runSpike(['--router', '8.8.8.8', '--empty-password'], {
      io: {
        out: (m) => lines.push(m),
        err: (m) => lines.push(m),
        confirm: async () => true,
        promptSecret: async () => '',
      },
    });
    expect(code).toBe(1);
    expect(fake.requests).toHaveLength(0);
  });
});

describe('tahap B (tulis lalu hapus)', () => {
  test('siklus penuh, cadangan terunduh, router kembali bersih', async () => {
    const fake = await start();
    const before = JSON.stringify([
      fake.rows('interface/bridge'),
      fake.rows('ip/address'),
      fake.rows('ip/pool'),
    ]);
    const r = await run(fake, ['--empty-password', '--stages', 'B', '--yes']);
    expect(r.code).toBe(0);
    expect(finding(r, 'rest-crud')?.verdict).toBe('terbukti');
    expect(finding(r, 'penanda-skrip')?.verdict).toBe('terbukti');
    expect(finding(r, 'galat-rest')?.verdict).toBe('terbukti');
    expect(finding(r, 'rest-berkas-kecil')?.verdict).toBe('terbukti');
    expect(finding(r, 'ekspor-cadangan')?.verdict).toBe('terbukti');
    expect(readFileSync(join(out, 'laporan.md'), 'utf8')).toContain('Jangan dibagikan');
    expect(
      JSON.stringify([
        fake.rows('interface/bridge'),
        fake.rows('ip/address'),
        fake.rows('ip/pool'),
      ]),
    ).toBe(before);
    expect(fake.rows('ip/firewall/nat')).toEqual([]);
    expect(fake.rows('system/script')).toEqual([]);
    expect(spikeFiles(fake)).toEqual([]);
    expect(walk(out).some((f) => f.endsWith('qcspike-abc123-backup.rsc'))).toBe(true);
    expect(r.lines.join('\n')).toContain('router BERSIH');
    // NAT dibuat nonaktif, dan semua penulisan hanya ke koleksi uji.
    const natPut = fake.requests.find(
      (q) => q.method === 'PUT' && q.path === '/rest/ip/firewall/nat',
    );
    expect((natPut?.body as Record<string, unknown> | undefined)?.disabled).toBe('yes');
    expect(fake.requests.filter((q) => q.method === 'DELETE').length).toBeGreaterThanOrEqual(6);
  });

  test('sisa qcspike* menghentikan tahap B tanpa menulis; --cleanup-only membersihkan', async () => {
    const fake = await start();
    fake.add('interface/bridge', { name: 'qcspike-old', comment: 'qcspike-old' });
    fake.add('file', { name: 'temp/qcspike-old', type: 'directory' });
    fake.add('file', { name: 'temp/qcspike-old/x.txt', type: 'file' });
    const r = await run(fake, ['--empty-password', '--stages', 'B', '--yes']);
    expect(fake.requests.some((q) => q.method === 'PUT')).toBe(false);
    expect(fake.requests.some((q) => q.method === 'DELETE')).toBe(false);
    expect(finding(r, 'rest-crud')?.verdict).toBe('tak terukur');
    expect(finding(r, 'rest-crud')?.detail).toContain('--cleanup-only');
    expect(r.code).toBe(2);
    expect(r.lines.join('\n')).toContain('/interface bridge remove [find name="qcspike-old"]');

    const cleaned = await run(fake, ['--empty-password', '--cleanup-only', '--yes']);
    expect(cleaned.code).toBe(0);
    expect(leftovers(fake)).toEqual([]);
    expect(spikeFiles(fake)).toEqual([]);
    expect(fake.fileNames()).toContain('temp');
  });

  test('subnet uji 10.255.254.0/30 yang sudah terpakai menghentikan tahap B', async () => {
    const fake = await start();
    fake.add('ip/address', { address: '10.255.254.2/30', interface: 'BridgeAll' });
    const r = await run(fake, ['--empty-password', '--stages', 'B', '--yes']);
    expect(fake.requests.some((q) => q.method === 'PUT')).toBe(false);
    expect(finding(r, 'rest-crud')?.detail).toContain('10.255.254.0/30');
  });

  test('galat di tengah (PUT pool gagal 500) tetap membersihkan semua yang sudah dibuat', async () => {
    const fake = await start({ failPut: (path) => (path === '/rest/ip/pool' ? 500 : undefined) });
    const r = await run(fake, ['--empty-password', '--stages', 'B', '--yes']);
    expect(r.code).toBe(0);
    expect(finding(r, 'rest-crud')?.verdict).toBe('gagal');
    expect(leftovers(fake)).toEqual([]);
    expect(spikeFiles(fake)).toEqual([]);
    expect(
      fake.requests.some((q) => q.method === 'PUT' && q.path === '/rest/interface/bridge'),
    ).toBe(true);
  });

  test('protocol-mode ditolak router: dicoba ulang tanpa field itu', async () => {
    const fake = await start({ rejectProtocolMode: true });
    const r = await run(fake, ['--empty-password', '--stages', 'B', '--yes']);
    expect(finding(r, 'rest-crud')?.verdict).toBe('terbukti');
    expect(
      fake.requests.filter((q) => q.method === 'PUT' && q.path === '/rest/interface/bridge').length,
    ).toBeGreaterThanOrEqual(2);
    expect(leftovers(fake)).toEqual([]);
  });

  test('cadangan gagal: tahap B dibatalkan sebelum menulis apa pun', async () => {
    const fake = await start({ exportFails: true });
    const r = await run(fake, ['--empty-password', '--stages', 'B', '--yes']);
    expect(fake.requests.some((q) => q.method === 'PUT')).toBe(false);
    expect(finding(r, 'rest-crud')?.detail).toContain('cadangan');
    expect(finding(r, 'ekspor-cadangan')?.verdict).toBe('gagal');
  });

  test('konfirmasi ditolak: tidak ada penulisan, kode 3', async () => {
    const fake = await start();
    const r = await run(fake, ['--empty-password', '--stages', 'B'], { confirm: false });
    expect(r.code).toBe(3);
    expect(wrote(fake)).toBe(false);
    expect(fake.fileNames()).toEqual(['temp']);
  });
});

describe('tahap C (SFTP ke /temp)', () => {
  test('/temp buatan spike dihapus lewat id, bukan folder temp milik orang lain yang namanya berakhiran /temp', async () => {
    const fake = await start({ tempExists: false });
    fake.add('file', { name: 'lain/temp', type: 'directory' });
    fake.add('file', { name: 'lain', type: 'directory' });
    const r = await run(fake, ['--empty-password', '--stages', 'C', '--yes']);
    expect(finding(r, 'sftp-temp')?.detail).toContain('/temp dibuat spike: ya');
    expect(fake.fileNames().sort()).toEqual(['lain', 'lain/temp']);
  });

  test('galat SFTP umum pada unlink berkas yang sudah tiada tidak dihitung sisa (stat membuktikan)', async () => {
    const fake = await start({ genericMissingErrors: true });
    const r = await run(fake, ['--empty-password', '--stages', 'C', '--yes']);
    expect(r.code).toBe(0);
    expect(spikeFiles(fake)).toEqual([]);
    expect(r.lines.join(' ')).not.toContain('ADA SISA');
  });

  test('folder bertingkat, unggah kecil dan besar, rename, rename ke nama ada; semua bersih', async () => {
    const fake = await start();
    const r = await run(fake, ['--empty-password', '--stages', 'C', '--yes']);
    expect(r.code).toBe(0);
    expect(finding(r, 'sftp-temp')?.verdict).toBe('terbukti');
    expect(finding(r, 'sftp-temp')?.detail).toContain('DITOLAK');
    expect(finding(r, 'sftp-besar')?.verdict).toBe('terbukti');
    expect(finding(r, 'verifikasi-hash')?.detail).toContain('contents');
    expect(spikeFiles(fake)).toEqual([]);
    expect(fake.fileNames()).toEqual(['temp']);
    expect(r.report.fakta.C?.unggahBesar).toMatchObject({ mb: 1 });
    expect(r.lines.join('\n')).toContain('router BERSIH');
  });

  test('rename ke nama yang ada menimpa pada router yang mengizinkan; REST ber-awalan flash/', async () => {
    const fake = await start({ renameOverwrites: true, flashPrefix: true });
    const r = await run(fake, ['--empty-password', '--stages', 'C', '--yes']);
    expect(finding(r, 'sftp-temp')?.detail).toContain('MENIMPA');
    expect(finding(r, 'path-temp')?.detail).toContain('dengan awalan flash/');
    expect(spikeFiles(fake)).toEqual([]);
  });

  test('/temp belum ada: dibuat lewat REST lalu dihapus lagi di akhir', async () => {
    const fake = await start({ tempExists: false });
    const r = await run(fake, ['--empty-password', '--stages', 'C', '--yes']);
    expect(finding(r, 'sftp-temp')?.verdict).toBe('terbukti');
    expect(finding(r, 'sftp-temp')?.detail).toContain('/temp dibuat spike: ya');
    expect(fake.fileNames()).toEqual([]);
  });

  test('ruang kosong kurang: unggahan besar dilewati dengan temuan', async () => {
    const fake = await start();
    // free-hdd-space router palsu 90 MB; minta 60 MB (butuh 120 MB).
    const r = await run(fake, ['--empty-password', '--stages', 'C', '--yes', '--big-mb', '60']);
    expect(finding(r, 'sftp-besar')?.verdict).toBe('tak terukur');
    expect(spikeFiles(fake)).toEqual([]);
  });
});

describe('privasi isi berkas', () => {
  test('contents dari daftar /file (mis. .rsc milik pemilik) tidak masuk berkas hasil', async () => {
    const fake = await start();
    fake.add('file', {
      name: 'config-lama.rsc',
      type: 'file',
      contents:
        '/interface wireless security-profiles set wpa2-pre-shared-key=RAHASIA-WPA-777 authentication-key=ABCD password=hunter2',
    });
    const r = await run(fake, ['--empty-password', '--stages', 'A,B,C', '--yes']);
    expect(r.code).toBe(0);
    const text = walk(out)
      .filter((f) => !f.includes('backup'))
      .map((f) => readFileSync(f, 'utf8'))
      .join(' ');
    for (const leaked of ['RAHASIA-WPA-777', 'ABCD', 'hunter2']) expect(text).not.toContain(leaked);
    expect(fake.fileNames()).toContain('config-lama.rsc');
  });

  test('Ctrl+C menyimpan laporan sebelum keluar', async () => {
    const fake = await start();
    const handlers = new Map<string, () => void>();
    const exits: number[] = [];
    const run2 = runSpike(
      [
        '--router',
        '127.0.0.1',
        '--allow-loopback-for-test',
        '--empty-password',
        '--rest-port',
        String(fake.restPort),
        '--ssh-port',
        String(fake.sshPort),
        '--out',
        out,
        '--stages',
        'A',
        '--mndp-seconds',
        '2',
        '--mndp-port',
        '47990',
        '--mndp-bind',
        '127.0.0.1',
      ],
      {
        io: {
          out: () => {},
          err: () => {},
          confirm: async () => true,
          promptSecret: async () => '',
        },
        env: {},
        runId: 'sig123',
        timing: { retryDelayMs: 10, settleDelayMs: 20, sftpStallMs: 5000 },
        signalTarget: {
          on: (name, fn) => {
            handlers.set(name, fn);
          },
          off: (name) => {
            handlers.delete(name);
          },
        },
        exit: (code) => exits.push(code),
      },
    );
    await new Promise((resolve) => setTimeout(resolve, 600));
    handlers.get('SIGINT')?.();
    await run2;
    await new Promise((resolve) => setTimeout(resolve, 3300));
    expect(exits).toEqual([130]);
    expect(readFileSync(join(out, 'laporan.md'), 'utf8')).toContain('dihentikan oleh sinyal');
  }, 20_000);
});

describe('semua tahap sekaligus', () => {
  test('A+B+C: host key dipatok dari tahap A, cadangan di router dihapus di akhir, router bersih', async () => {
    const fake = await start();
    const r = await run(
      fake,
      ['--empty-password', '--stages', 'A,B,C', '--yes', '--adapter', 'E'],
      {
        getAdapterMac: async () => 'aa:bb:cc:dd:ee:ff',
      },
    );
    expect(r.code).toBe(0);
    expect(r.report.temuan.filter((t) => t.verdict !== 'terbukti').map((t) => t.id)).toEqual([
      'verifikasi-hash',
      'setup-awal',
      'persistensi-temp',
    ]);
    expect(finding(r, 'setup-awal')?.verdict).toBe('tak terukur');
    expect(finding(r, 'persistensi-temp')?.verdict).toBe('tak terukur');
    expect(spikeFiles(fake)).toEqual([]);
    expect(fake.fileNames()).toEqual(['temp']);
    expect(leftovers(fake)).toEqual([]);
    expect(readFileSync(join(out, 'laporan.md'), 'utf8')).toContain('## Temuan per butir [Spike]');
  });
});

const SPIKE_BASE = ['--empty-password', '--yes'];

describe('ketahanan pembersihan (I3)', () => {
  test('PUT sukses tetapi respons hilang (soket diputus): objek tertinggal tersapu lewat label run', async () => {
    const fake = await start({
      dropResponse: (m, path) =>
        m === 'PUT' && path === '/rest/interface/bridge' ? 'destroy' : undefined,
    });
    const r = await run(fake, [...SPIKE_BASE, '--stages', 'B']);
    expect(leftovers(fake)).toEqual([]);
    expect(fake.rows('interface/bridge').map((b) => b.name)).toEqual(['BridgeAll']);
    expect(r.lines.join(' ')).toContain('Tahap B: BERSIH');
  });

  test('PUT sukses tetapi respons tidak pernah datang (batas waktu): tersapu', async () => {
    const fake = await start({
      dropResponse: (m, path) => (m === 'PUT' && path === '/rest/ip/pool' ? 'hang' : undefined),
    });
    const r = await run(fake, [...SPIKE_BASE, '--stages', 'B'], { restTimeoutMs: 300 });
    expect(leftovers(fake)).toEqual([]);
    expect(fake.rows('ip/pool').map((x) => x.name)).toEqual(['ALL']);
    expect(r.lines.join(' ')).toContain('Tahap B: BERSIH');
  });

  test('mkdir kena batas waktu lalu selesai belakangan: tetap dibersihkan', async () => {
    const fake = await start({ mkdirDelay: { match: '/a/b', ms: 700 } });
    const r = await run(fake, [...SPIKE_BASE, '--stages', 'C'], {
      timing: { retryDelayMs: 10, settleDelayMs: 20, sftpStallMs: 250 },
    });
    expect(finding(r, 'sftp-temp')?.verdict).toBe('gagal');
    expect(fake.fileNames()).toEqual(['temp']);
    expect(r.lines.join(' ')).toContain('Tahap C: BERSIH');
  });

  test('sesi SSH putus saat unggah besar: sapuan REST membersihkan berkas dan folder', async () => {
    const fake = await start({ dropSshAfterWrites: 8 });
    const r = await run(fake, [...SPIKE_BASE, '--stages', 'C']);
    expect(finding(r, 'sftp-besar')?.verdict).not.toBe('terbukti');
    expect(fake.fileNames()).toEqual(['temp']);
    expect(r.lines.join(' ')).toContain('Tahap C: BERSIH');
    expect(r.code).toBe(0);
  });

  test('Ctrl+C saat unggah besar: unggahan dibatalkan, pembersihan dan pemindaian akhir selesai SEBELUM keluar 130', async () => {
    const handlers = new Map<string, () => void>();
    const exits: { code: number; files: string[] }[] = [];
    let fired = false;
    const fake = await start({
      writeDelayMs: 300,
      onWrite: (count) => {
        if (count === 6 && !fired) {
          fired = true;
          handlers.get('SIGINT')?.();
        }
      },
    });
    const r = await run(fake, [...SPIKE_BASE, '--stages', 'C'], {
      signalTarget: {
        on: (name, fn) => {
          handlers.set(name, fn);
        },
        off: (name) => {
          handlers.delete(name);
        },
      },
      exit: (code) => exits.push({ code, files: fake.fileNames() }),
    });
    expect(fired).toBe(true);
    expect(exits.map((e) => e.code)).toEqual([130]);
    expect(exits[0]?.files).toEqual(['temp']);
    expect(r.code).toBe(130);
    expect(r.lines.join(' ')).toContain('Pemeriksaan akhir: router BERSIH');
  }, 30_000);

  test('sweepRun hanya menghapus objek run ini, bukan run lain, dan membiarkan cadangan kecuali diminta', async () => {
    const fake = await start();
    fake.add('interface/bridge', { name: 'qcspike-abc123' });
    fake.add('interface/bridge', { name: 'qcspike-zzz999' });
    fake.add('file', { name: 'qcspike-abc123-backup.rsc', type: 'file' });
    const rest = new RestClient({
      host: '127.0.0.1',
      port: fake.restPort,
      user: 'admin',
      password: '',
    });
    const left = await sweepRun(rest, 'abc123');
    expect(fake.rows('interface/bridge').map((b) => b.name)).toEqual([
      'BridgeAll',
      'qcspike-zzz999',
    ]);
    expect(left.leftovers).toEqual([]);
    expect(fake.fileNames()).toContain('qcspike-abc123-backup.rsc');
    await sweepRun(rest, 'abc123', { includeBackup: true });
    expect(fake.fileNames()).not.toContain('qcspike-abc123-backup.rsc');
  });
});

describe('perbaikan review (I2, M4-M6)', () => {
  test('I2: potongan source skrip router tidak pernah masuk berkas hasil', async () => {
    const fake = await start();
    fake.add('system/script', {
      name: 'milik-pemilik',
      source: ':local pw "12:abcSECRETXYZ"',
      comment: 'c',
    });
    const r = await run(fake, ['--empty-password', '--stages', 'A']);
    const text = [...walk(out).map((f) => readFileSync(f, 'utf8')), ...r.lines].join(' ');
    expect(text).not.toContain('SECRETXYZ');
    expect(text).not.toContain(':local pw');
    expect(text).toContain('source-length');
  });

  test('M4: alamat/rute yang menumpang 10.255.254.0/30 menghentikan B; rute default tidak', async () => {
    const withDefault = await start();
    withDefault.add('ip/route', { 'dst-address': '0.0.0.0/0', gateway: '192.168.88.1' });
    const ok = await run(withDefault, [...SPIKE_BASE, '--stages', 'B']);
    expect(finding(ok, 'rest-crud')?.verdict).toBe('terbukti');
    await withDefault.close();

    const wideAddress = await start();
    wideAddress.add('ip/address', { address: '10.0.0.5/8', interface: 'ether9' });
    const a = await run(wideAddress, [...SPIKE_BASE, '--stages', 'B']);
    expect(wideAddress.requests.some((q) => q.method === 'PUT')).toBe(false);
    expect(finding(a, 'rest-crud')?.detail).toContain('10.255.254.0/30');
    await wideAddress.close();

    const route = await start();
    route.add('ip/route', { 'dst-address': '10.255.254.0/24', gateway: '192.168.88.1' });
    const b = await run(route, [...SPIKE_BASE, '--stages', 'B']);
    expect(route.requests.some((q) => q.method === 'PUT')).toBe(false);
    expect(finding(b, 'rest-crud')?.detail).toContain('10.255.254.0/30');
  });

  test('M5: setelah rename ke nama yang ada menimpa, verifikasi isi tidak dibaca "beda"', async () => {
    const fake = await start({ renameOverwrites: true });
    const r = await run(fake, [...SPIKE_BASE, '--stages', 'C']);
    expect(finding(r, 'sftp-temp')?.detail).toContain('MENIMPA');
    expect(finding(r, 'verifikasi-hash')?.detail).toContain('(cocok');
  });

  test('M8: laporan menyatakan apakah /temp dibuat spike', async () => {
    const fake = await start({ tempExists: false });
    const r = await run(fake, [...SPIKE_BASE, '--stages', 'C']);
    expect(readFileSync(join(out, 'laporan.md'), 'utf8')).toContain('/temp DIBUAT oleh spike');
    expect(r.code).toBe(0);
  });
});
