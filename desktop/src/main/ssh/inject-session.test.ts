// Pengirim inject: satu perintah per `exec` SSH tanpa terminal (spek 2026-12-05 §5), terhadap server SSH
// palsu di loopback. Beberapa kegagalan yang tak dapat dibuat server palsu disisipkan lewat `Client.exec`.

import { randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { renderScript, secretForms } from '@countrylock/script-template';
import { INJECT_LINE_MESSAGES } from '@shared/countrylock-inject-lines';
import { Client } from 'ssh2';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  type FakeSshServer,
  type FakeSshServerOptions,
  startFakeSshServer,
} from '../../../test-support/fake-ssh-server';
import { startFreezeProxy } from '../../../test-support/freeze-proxy';
import {
  type InjectOptions,
  type InjectProgress,
  maskSecrets,
  runInject,
  runInjectDetailed,
} from './inject-session';
import { LOGIN_PROMPT_MESSAGE } from './login-prompt';

// Kredensial acak per proses tes; tidak ada kata sandi nyata di repo.
const USER = 'admin';
const PASSWORD = `pw-${randomBytes(6).toString('hex')}`;
const TOKEN = /__QC_INJECT_[0-9a-f]{8}__/;
/** Ukuran paket data kanal ssh2: keluaran lebih panjang tiba dalam beberapa potongan. */
const PACKET = 32 * 1024;

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function fake(
  shell: 'busybox' | 'routeros',
  extra: Partial<FakeSshServerOptions> = {},
): Promise<FakeSshServer> {
  const server = await startFakeSshServer({
    username: USER,
    password: PASSWORD,
    shell,
    ...extra,
  });
  cleanups.push(() => server.close());
  return server;
}

async function frozenProxy(server: FakeSshServer) {
  const proxy = await startFreezeProxy(server.port);
  cleanups.push(() => proxy.close());
  return proxy;
}

function start(
  server: { port: number },
  driver: InjectOptions['driver'],
  script: string,
  extra: Partial<InjectOptions> = {},
) {
  const progress: InjectProgress[] = [];
  const outcome = runInjectDetailed({
    host: '127.0.0.1',
    port: server.port,
    username: USER,
    password: PASSWORD,
    script,
    driver,
    onProgress: (p) => progress.push(p),
    ...extra,
  });
  return { outcome, progress };
}

/** Server yang mencatat perintah yang diterimanya. */
async function recording(shell: 'busybox' | 'routeros', extra: Partial<FakeSshServerOptions> = {}) {
  const received: string[] = [];
  const server = await fake(shell, { onExec: (command) => received.push(command), ...extra });
  return { server, received };
}

const tokenOf = (command: string): string => TOKEN.exec(command)?.[0] as string;
const textOf = (progress: readonly InjectProgress[]): string =>
  progress.map((p) => p.message).join('\n');
const idle = (server: FakeSshServer) =>
  vi.waitFor(() => expect(server.openConnections()).toBe(0), { timeout: 3000 });

type ExecCallback = (error: Error | undefined, channel?: unknown) => void;

/** Mengganti `Client.exec`: kegagalan sisi klien yang tak dapat dibuat server palsu. */
function stubExec(run: (command: string, callback: ExecCallback) => void) {
  return vi.spyOn(Client.prototype, 'exec').mockImplementation(function (
    this: Client,
    ...args: unknown[]
  ) {
    run(args[0] as string, args.at(-1) as ExecCallback);
    return this;
  } as never);
}

describe('maskSecrets', () => {
  test('mengganti semua kemunculan, mendahulukan rahasia terpanjang, abaikan kosong', () => {
    expect(maskSecrets('pw abc abcdef abc', ['abc', 'abcdef', ''])).toBe('pw **** **** ****');
    expect(maskSecrets('tanpa rahasia', [])).toBe('tanpa rahasia');
  });
});

describe('runInjectDetailed exec', () => {
  test('tanpa pty dan stdin ditutup', async () => {
    const requests: boolean[] = [];
    const server = await fake('busybox', {
      onExecRequest: (info) => requests.push(info.ptyRequested),
    });
    // `cat` baru selesai bila masukan ditutup.
    const started = Date.now();
    const run = start(server, 'ubiquiti', 'cat\ntrue', { timeouts: { perLineMs: 20_000 } });
    expect(await run.outcome).toEqual({ ok: true, reason: 'completed' });
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(server.ptyRequests()).toBe(0);
    expect(requests).toEqual([false, false]);
    expect(run.progress.map((p) => p.stage)).toEqual([
      'connecting',
      'sending',
      'running',
      'running',
      'completed',
    ]);
    await idle(server);
  });

  test('satu exec per perintah dalam satu sambungan; berikutnya hanya sesudah yang sebelumnya selesai', async () => {
    const at: number[] = [];
    let connections = 0;
    const server = await fake('busybox', {
      onExec: () => {
        at.push(performance.now());
        connections = Math.max(connections, server.openConnections());
      },
    });
    const run = start(server, 'ubiquiti', 'sleep 0.3\n\n# komentar\ntrue');
    expect(await run.outcome).toEqual({ ok: true, reason: 'completed' });
    expect(at).toHaveLength(2);
    expect((at[1] as number) - (at[0] as number)).toBeGreaterThanOrEqual(280);
    expect(connections).toBe(1);
  });

  test('Mikrotik: perintah diberi penanda baru tiap baris; penanda tidak ditampilkan', async () => {
    const { server, received } = await recording('routeros');
    const run = start(server, 'mikrotik', '/ip arp remove [find];\r\n:put halo\n/quit');
    expect(await run.outcome).toEqual({ ok: true, reason: 'completed' });
    expect(received).toHaveLength(2);
    const [first, second] = received as [string, string];
    expect(first).toBe(`/ip arp remove [find]; :put "${tokenOf(first)}"`);
    expect(second).toBe(`:put halo; :put "${tokenOf(second)}"`);
    expect(tokenOf(first)).not.toBe(tokenOf(second));
    expect(run.progress.filter((p) => p.stage === 'running').map((p) => p.message)).toEqual([
      '> /ip arp remove [find];',
      '> :put halo',
      'halo',
    ]);
    expect(textOf(run.progress)).not.toContain('QC_INJECT');
  });

  test('Mikrotik: tanpa penanda = line-failed baris itu; baris berikutnya tidak dikirim', async () => {
    const { server, received } = await recording('routeros', {
      exec: (command) =>
        command.startsWith('/nope') ? { stdout: 'bad command name nope\r\n' } : undefined,
    });
    const run = start(server, 'mikrotik', '/ip address print\n\n/nope\n/ip route print');
    expect(await run.outcome).toEqual({ ok: false, reason: 'line-failed', line: 3 });
    expect(received).toHaveLength(2);
    expect(textOf(run.progress)).toContain('bad command name nope');
    expect(run.progress.at(-1)).toEqual({
      stage: 'failed',
      message: 'Gagal: perangkat gagal menjalankan baris 3.',
    });
    await idle(server);
  });

  test('Mikrotik: galat pada pernyataan kedua dalam satu baris menghilangkan penanda', async () => {
    const { server, received } = await recording('routeros');
    const run = start(
      server,
      'mikrotik',
      ':put satu; /qc-tidak-ada print; :put dua\n/ip address print',
    );
    expect(await run.outcome).toEqual({ ok: false, reason: 'line-failed', line: 1 });
    expect(received).toHaveLength(1);
    expect(
      run.progress
        .filter((p) => p.stage === 'running' && !p.message.startsWith('> '))
        .map((p) => p.message),
    ).toEqual(['satu', 'bad command name qc-tidak-ada (line 1 column 2)']);
  });

  test('Mikrotik: token di dalam teks galat bukan sukses dan tidak ditampilkan', async () => {
    const server = await fake('routeros', {
      exec: (command) => ({ stdout: `syntax error (line 1 column 7) ${command}\r\n` }),
    });
    const run = start(server, 'mikrotik', '/a b');
    expect(await run.outcome).toEqual({ ok: false, reason: 'line-failed', line: 1 });
    expect(textOf(run.progress)).toContain('syntax error (line 1 column 7) /a b');
    expect(textOf(run.progress)).not.toContain('QC_INJECT');
  });

  test('Mikrotik: penanda tanpa akhir baris, terbelah potongan data, atau berkode keluar bukan 0 tetap sukses', async () => {
    const server = await fake('routeros', {
      exec: (command) => {
        if (command.startsWith('/tanpa')) return { stdout: tokenOf(command), code: 1 };
        // Penanda melewati batas paket, sesudah baris yang jauh lebih panjang dari penyangga penanda.
        return { stdout: `${'y'.repeat(PACKET - 11)}\n${tokenOf(command)}\r\n` };
      },
    });
    const run = start(server, 'mikrotik', '/tanpa\n/panjang');
    expect(await run.outcome).toEqual({ ok: true, reason: 'completed' });
    expect(textOf(run.progress)).not.toContain('QC_INJECT');
  });

  test('Mikrotik: penanda sudah terlihat tetapi kanal tak pernah ditutup = baris itu sukses', async () => {
    const { server, received } = await recording('routeros', {
      exec: (command) =>
        command.startsWith('/lama')
          ? { stdout: `${tokenOf(command)}\r\n`, end: 'hang' }
          : undefined,
    });
    const started = Date.now();
    const run = start(server, 'mikrotik', '/lama\n/ip address print', {
      // Batas per baris besar: yang ditunggu hanya tenggang penutupan kanal.
      timeouts: { perLineMs: 60_000, closeGraceMs: 300 },
    });
    expect(await run.outcome).toEqual({ ok: true, reason: 'completed' });
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(received).toHaveLength(2);
  });

  test('tanpa disuntik, kanal yang tak ditutup hanya ditunggu sebentar, bukan sampai batas per baris', async () => {
    const server = await fake('routeros', {
      exec: (command) => ({ stdout: `${tokenOf(command)}\r\n`, end: 'hang' }),
    });
    const started = Date.now();
    const run = start(server, 'mikrotik', '/lama', { timeouts: { perLineMs: 60_000 } });
    expect(await run.outcome).toEqual({ ok: true, reason: 'completed' });
    expect(Date.now() - started).toBeLessThan(8_000);
  });

  test('Ubiquiti: export ditempel ke setiap perintah dan tidak ditampilkan', async () => {
    const { server, received } = await recording('busybox');
    const run = start(server, 'ubiquiti', 'export HOME=/x\nmkdir -p /y\necho $HOME');
    expect(await run.outcome).toEqual({ ok: true, reason: 'completed' });
    expect(received).toEqual(['export HOME=/x; mkdir -p /y', 'export HOME=/x; echo $HOME']);
    expect(run.progress.filter((p) => p.stage === 'running').map((p) => p.message)).toEqual([
      '> mkdir -p /y',
      '> echo $HOME',
      '/x',
    ]);
    expect(textOf(run.progress)).not.toContain('export HOME');
  });

  test('Ubiquiti: kode keluar 127 = line-failed; stderr tampil; baris berikutnya tidak dikirim', async () => {
    const { server, received } = await recording('busybox');
    const run = start(server, 'ubiquiti', 'true\nnope\ntrue');
    expect(await run.outcome).toEqual({ ok: false, reason: 'line-failed', line: 2 });
    expect(received).toEqual(['true', 'nope']);
    expect(textOf(run.progress)).toContain('sh: nope: not found');
  });

  test('Ubiquiti: "Permission denied" dari scp = line-failed, bukan auth; pesan akhir tanpa teks perangkat', async () => {
    const server = await fake('busybox', {
      exec: () => ({ stderr: 'scp: /temp/x: Permission denied', code: 1 }),
    });
    const run = start(server, 'ubiquiti', 'scp a@10.0.0.1:/temp/x /tmp/x');
    expect(await run.outcome).toEqual({ ok: false, reason: 'line-failed', line: 1 });
    // Keluaran terakhir tanpa akhir baris tetap tampil.
    expect(run.progress.map((p) => p.message)).toContain('scp: /temp/x: Permission denied');
    expect(run.progress.at(-1)?.message).toBe('Gagal: perangkat gagal menjalankan baris 1.');
  });

  const drops = [
    ['sambungan diputus', 'busybox', 'ubiquiti', { end: 'drop' }],
    ['kanal ditutup tanpa kode keluar', 'busybox', 'ubiquiti', { end: 'no-exit' }],
    ['Ubiquiti berakhir dengan sinyal', 'busybox', 'ubiquiti', { code: null, signal: 'TERM' }],
    ['Mikrotik diputus', 'routeros', 'mikrotik', { end: 'drop' }],
    ['Mikrotik kanal ditutup tanpa kode keluar', 'routeros', 'mikrotik', { end: 'no-exit' }],
  ] as const;

  test.each(drops)('putus (%s): sukses hanya pada perintah terakhir', async (...row) => {
    const [, shell, driver, result] = row;
    const { server, received } = await recording(shell, {
      exec: (command) => (command.startsWith('/putus') ? { ...result } : undefined),
    });
    const last = start(server, driver, '/putus');
    expect(await last.outcome).toEqual({ ok: true, reason: 'dropped-after-output', line: 1 });
    expect(last.progress.at(-1)?.stage).toBe('completed');

    received.length = 0;
    const early = start(server, driver, `# awal\n/putus\n${driver === 'mikrotik' ? '/b' : 'true'}`);
    expect(await early.outcome).toEqual({ ok: false, reason: 'dropped', line: 2 });
    expect(early.progress.at(-1)?.stage).toBe('failed');
    expect(received).toHaveLength(1);
    await idle(server);
  });

  test('sambungan putus sebelum perintah terakhir diterima perangkat = gagal, bukan putus-sukses', async () => {
    const { server, received } = await recording('busybox');
    const run = start(server, 'ubiquiti', 'true\nreboot', {
      onLineSent: (index) => {
        if (index === 1) server.dropConnections();
      },
    });
    expect(await run.outcome).toEqual({ ok: false, reason: 'dropped', line: 2 });
    expect(received).toEqual(['true']);
  });

  test('sambungan sudah tertutup saat exec dipanggil (lemparan sinkron) = gagal, tanpa menunjuk baris', async () => {
    const server = await fake('busybox');
    stubExec(() => {
      throw new Error('Not connected');
    });
    const results: number[] = [];
    const run = start(server, 'ubiquiti', 'reboot', {
      onLineResult: (r) => results.push(r.sourceLine),
    });
    expect(await run.outcome).toEqual({ ok: false, reason: 'dropped' });
    expect(run.progress.at(-1)).toEqual({
      stage: 'failed',
      message: 'Gagal: koneksi terputus sebelum perintah pertama dikirim.',
    });
    expect(results).toEqual([]);
  });

  test('sambungan sudah tertutup sebelum perintah berikutnya dikirim: pesan menunjuk baris terakhir yang berjalan', async () => {
    const server = await fake('busybox');
    const sent: string[] = [];
    vi.spyOn(Client.prototype, 'exec').mockImplementation(function (
      this: Client,
      ...args: unknown[]
    ) {
      sent.push(args[0] as string);
      const channel = Object.assign(new EventEmitter(), {
        stderr: new EventEmitter(),
        end: () => {},
        close: () => {},
      });
      (args.at(-1) as ExecCallback)(undefined, channel);
      setImmediate(() => {
        channel.emit('exit', 0);
        channel.emit('close');
        (this as EventEmitter).emit('close');
      });
      return this;
    } as never);
    const run = start(server, 'ubiquiti', '# awal\ntrue\nreboot');
    expect(await run.outcome).toEqual({ ok: false, reason: 'dropped' });
    expect(run.progress.at(-1)?.message).toBe(
      'Gagal: koneksi terputus sesudah baris 2 selesai, sebelum perintah berikutnya dikirim.',
    );
    expect(sent).toEqual(['true']);
    expect(textOf(run.progress)).not.toContain('reboot');
  });

  test('batas total habis sebelum perintah berikutnya dikirim: tidak menunjuk perintah yang belum dikirim', async () => {
    const { server, received } = await recording('busybox');
    const run = start(server, 'ubiquiti', 'true\n\nreboot', {
      timeouts: { overallMs: 1_000 },
      // Menahan loop sampai batas total lewat, tepat di antara dua perintah.
      onLineResult: () => {
        const until = Date.now() + 1_100;
        while (Date.now() < until);
      },
    });
    expect(await run.outcome).toEqual({ ok: false, reason: 'timeout' });
    expect(run.progress.at(-1)?.message).toBe(
      'Gagal: batas waktu total habis sesudah baris 1 selesai; perintah berikutnya tidak dikirim.',
    );
    expect(received).toEqual(['true']);
    expect(textOf(run.progress)).not.toContain('reboot');
  });

  test('exec ditolak selagi sambungan hidup = error, tidak pernah dianggap putus-sukses', async () => {
    const server = await fake('busybox');
    stubExec((_command, callback) => callback(new Error('Unable to exec')));
    const run = start(server, 'ubiquiti', 'reboot');
    expect(await run.outcome).toEqual({ ok: false, reason: 'error', line: 1 });
    expect(run.progress.at(-1)?.stage).toBe('failed');
    await idle(server);
  });

  /** Kanal tiruan yang tak pernah ditutup; `drive` memancarkan peristiwanya. */
  function openChannels(drive: (channel: EventEmitter, command: string) => void) {
    stubExec((command, callback) => {
      const channel = Object.assign(new EventEmitter(), {
        stderr: new EventEmitter(),
        end: () => {},
        close: () => {},
      });
      callback(undefined, channel);
      setImmediate(() => drive(channel, command));
    });
  }

  test('kode keluar sudah diterima tetapi kanal tak ditutup: dinilai dari kode keluar sesudah tenggang singkat', async () => {
    const server = await fake('busybox');
    const codes = [0, 3];
    openChannels((channel) => channel.emit('exit', codes.shift()));
    const ends: string[] = [];
    const started = Date.now();
    const run = start(server, 'ubiquiti', 'satu\ndua', {
      timeouts: { perLineMs: 60_000, closeGraceMs: 200 },
      onLineResult: (r) => ends.push(r.end.kind),
    });
    expect(await run.outcome).toEqual({ ok: false, reason: 'line-failed', line: 2 });
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(ends).toEqual(['exit', 'exit']);
  });

  test('keluaran yang datang dalam tenggang sesudah kode keluar tetap terbaca', async () => {
    const server = await fake('busybox');
    openChannels((channel) => {
      channel.emit('exit', 0);
      setTimeout(() => channel.emit('data', Buffer.from('terlambat\n')), 50);
    });
    const run = start(server, 'ubiquiti', 'satu', {
      timeouts: { perLineMs: 60_000, closeGraceMs: 400 },
    });
    expect(await run.outcome).toEqual({ ok: true, reason: 'completed' });
    expect(run.progress.map((p) => p.message)).toContain('terlambat');
  });

  test('Mikrotik: penanda yang datang sesudah kode keluar, dalam tenggang, tetap terbaca', async () => {
    const server = await fake('routeros');
    openChannels((channel, command) => {
      channel.emit('exit', 0);
      setTimeout(() => channel.emit('data', Buffer.from(`${tokenOf(command)}\r\n`)), 50);
    });
    const run = start(server, 'mikrotik', '/ip address print', {
      timeouts: { perLineMs: 60_000, closeGraceMs: 400 },
    });
    expect(await run.outcome).toEqual({ ok: true, reason: 'completed' });
  });

  test('tenggang penutupan kanal tidak melewati batas total', async () => {
    const server = await fake('busybox');
    openChannels((channel) => channel.emit('exit', 0));
    const started = Date.now();
    const run = start(server, 'ubiquiti', 'satu', {
      timeouts: { overallMs: 500, closeGraceMs: 60_000 },
    });
    expect(await run.outcome).toEqual({ ok: true, reason: 'completed' });
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  test('batal selagi menunggu kanal ditutup', async () => {
    const server = await fake('busybox');
    openChannels((channel) => channel.emit('exit', 0));
    const controller = new AbortController();
    const run = start(server, 'ubiquiti', 'satu', {
      timeouts: { closeGraceMs: 60_000 },
      signal: controller.signal,
    });
    setTimeout(() => controller.abort(), 200);
    expect(await run.outcome).toEqual({ ok: false, reason: 'cancelled' });
    await idle(server);
  });

  test('perangkat diam: keepalive memutus = putus (sukses hanya di perintah terakhir)', async () => {
    for (const [script, expected] of [
      ['diam\ntrue', { ok: false, reason: 'dropped', line: 1 }],
      ['diam', { ok: true, reason: 'dropped-after-output', line: 1 }],
    ] as const) {
      let freeze = () => {};
      const server = await fake('busybox', {
        exec: () => ({ end: 'hang' }),
        // Dibekukan sesudah klien tahu perintahnya diterima.
        onExec: () => setTimeout(() => freeze(), 100),
      });
      const proxy = await frozenProxy(server);
      freeze = proxy.freeze;
      const ends: string[] = [];
      const run = start(proxy, 'ubiquiti', script, {
        keepalive: { intervalMs: 100, countMax: 2 },
        timeouts: { perLineMs: 20_000 },
        onLineResult: (r) => ends.push(r.end.kind),
      });
      expect(await run.outcome).toEqual(expected);
      expect(ends).toEqual(['keepalive-dead']);
    }
  });

  test('batas baris selagi keepalive dijawab = timeout, bukan putus', async () => {
    const server = await fake('busybox', { exec: () => ({ end: 'hang' }) });
    const run = start(server, 'ubiquiti', 'diam', {
      keepalive: { intervalMs: 100, countMax: 2 },
      timeouts: { perLineMs: 900 },
    });
    expect(await run.outcome).toEqual({ ok: false, reason: 'timeout', line: 1 });
    expect(run.progress.at(-1)).toEqual({
      stage: 'failed',
      message: 'Gagal: timeout menunggu penyelesaian baris 1.',
    });
    await idle(server);
  });

  test('exec yang tak pernah dibalas tetap dibatasi waktu dan dapat dibatalkan', async () => {
    const server = await fake('busybox');
    stubExec(() => {});
    const timed = start(server, 'ubiquiti', 'true', { timeouts: { perLineMs: 300 } });
    expect(await timed.outcome).toEqual({ ok: false, reason: 'timeout', line: 1 });
    const controller = new AbortController();
    const cancelled = start(server, 'ubiquiti', 'true', { signal: controller.signal });
    setTimeout(() => controller.abort(), 300);
    expect(await cancelled.outcome).toEqual({ ok: false, reason: 'cancelled' });
    await idle(server);
  });

  test('overallMs membatasi total walau tiap baris di bawah perLineMs', async () => {
    const { server, received } = await recording('busybox');
    const run = start(server, 'ubiquiti', 'sleep 0.25\nsleep 0.25\nsleep 0.25', {
      timeouts: { perLineMs: 5000, overallMs: 400 },
    });
    expect(await run.outcome).toEqual({ ok: false, reason: 'timeout', line: 2 });
    expect(received).toHaveLength(2);
  });

  test('batal: cancelled, baris berikutnya tidak dikirim, tanpa pengecualian', async () => {
    const { server, received } = await recording('busybox');
    const controller = new AbortController();
    const run = start(server, 'ubiquiti', 'sleep 5\ntrue', { signal: controller.signal });
    await vi.waitFor(() => expect(received).toHaveLength(1));
    controller.abort();
    expect(await run.outcome).toEqual({ ok: false, reason: 'cancelled' });
    expect(run.progress.at(-1)).toEqual({ stage: 'cancelled', message: 'Dibatalkan.' });
    expect(received).toHaveLength(1);
    await idle(server);

    const before = new AbortController();
    before.abort();
    const never = start(server, 'ubiquiti', 'true', { signal: before.signal });
    expect(await never.outcome).toEqual({ ok: false, reason: 'cancelled' });
    expect(received).toHaveLength(1);
  });

  test('keluaran yang datang sesudah dibatalkan tidak diteruskan', async () => {
    const server = await fake('busybox');
    const channel = Object.assign(new EventEmitter(), {
      stderr: new EventEmitter(),
      end: () => {},
      close: () => {},
    });
    stubExec((_command, callback) => callback(undefined, channel));
    const controller = new AbortController();
    const run = start(server, 'ubiquiti', 'true', { signal: controller.signal });
    await vi.waitFor(() => expect(channel.listenerCount('data')).toBe(1));
    channel.emit('data', Buffer.from('sebelum\n'));
    controller.abort();
    expect(await run.outcome).toEqual({ ok: false, reason: 'cancelled' });
    const count = run.progress.length;
    channel.emit('data', Buffer.from('sesudah\n'));
    channel.stderr.emit('data', Buffer.from('sesudah\n'));
    expect(run.progress).toHaveLength(count);
    expect(textOf(run.progress)).toContain('sebelum');
  });

  test('batal saat masih menyambung ke perangkat yang diam', async () => {
    const proxy = await frozenProxy(await fake('busybox'));
    proxy.freeze();
    const controller = new AbortController();
    const run = start(proxy, 'ubiquiti', 'true', { signal: controller.signal });
    setTimeout(() => controller.abort(), 200);
    expect(await run.outcome).toEqual({ ok: false, reason: 'cancelled' });
  });

  test('batas waktu menyambung = connect, bukan putus keepalive', async () => {
    const proxy = await frozenProxy(await fake('busybox'));
    proxy.freeze();
    const run = start(proxy, 'ubiquiti', 'true', {
      keepalive: { intervalMs: 100, countMax: 2 },
      timeouts: { connectMs: 500 },
    });
    expect(await run.outcome).toEqual({ ok: false, reason: 'connect' });
  });

  test('kredensial salah = auth; host tak terjangkau = connect', async () => {
    const server = await fake('busybox');
    const wrong = start(server, 'ubiquiti', 'true', { password: 'salah-sandi' });
    expect(await wrong.outcome).toEqual({ ok: false, reason: 'auth' });
    expect(wrong.progress.at(-1)).toEqual({
      stage: 'failed',
      message: 'Gagal: Permission denied!!!',
    });

    const port = server.port;
    await server.close();
    const gone = start({ port }, 'ubiquiti', 'true', { timeouts: { connectMs: 1500 } });
    expect(await gone.outcome).toEqual({ ok: false, reason: 'connect' });
  });

  test('skrip ditolak sebelum menyambung', async () => {
    const server = await fake('busybox');
    const connect = vi.spyOn(Client.prototype, 'connect');
    const run = start(server, 'ubiquiti', 'cd /tmp');
    expect(await run.outcome).toEqual({ ok: false, reason: 'script-rejected', line: 1 });
    expect(connect).not.toHaveBeenCalled();
    expect(run.progress).toHaveLength(1);
    expect(run.progress[0]?.stage).toBe('failed');
    expect(run.progress[0]?.message).toMatch(/^Skrip tidak dapat dikirim: baris 1: /);
  });

  test.each([
    ['ubiquiti', '# hanya komentar\n\nexport A=1'],
    ['mikrotik', '# kosong\n/quit'],
  ] as const)('skrip tanpa perintah (%s) ditolak tanpa menunjuk baris', async (driver, script) => {
    const connect = vi.spyOn(Client.prototype, 'connect');
    const run = start({ port: 1 }, driver, script);
    expect(await run.outcome).toEqual({ ok: false, reason: 'script-rejected' });
    expect(connect).not.toHaveBeenCalled();
    expect(run.progress).toEqual([
      {
        stage: 'failed',
        message: `Skrip tidak dapat dikirim: ${INJECT_LINE_MESSAGES.SCRIPT_EMPTY}`,
      },
    ]);
  });

  test('sandi sambungan kosong dapat dipakai (router bersandi kosong)', async () => {
    const server = await startFakeSshServer({ username: USER, password: '', shell: 'routeros' });
    cleanups.push(() => server.close());
    const run = start(server, 'mikrotik', '/ip address print', { password: '' });
    expect(await run.outcome).toEqual({ ok: true, reason: 'completed' });
  });

  test('onLineSent sebelum tiap perintah dikirim; onLineResult tanpa teks perangkat', async () => {
    const order: string[] = [];
    const server = await fake('busybox', { onExec: (command) => order.push(`srv:${command}`) });
    const results: Parameters<NonNullable<InjectOptions['onLineResult']>>[0][] = [];
    const run = start(server, 'ubiquiti', '\necho satu\nfalse', {
      onLineSent: (index) => order.push(`sent:${index}`),
      onLineResult: (r) => results.push(r),
    });
    expect(await run.outcome).toEqual({ ok: false, reason: 'line-failed', line: 3 });
    expect(order).toEqual(['sent:0', 'srv:echo satu', 'sent:1', 'srv:false']);
    expect(results).toEqual([
      {
        index: 0,
        sourceLine: 2,
        end: { kind: 'exit', code: 0, signal: null },
        markerSeen: false,
        elapsedMs: expect.any(Number),
      },
      {
        index: 1,
        sourceLine: 3,
        end: { kind: 'exit', code: 1, signal: null },
        markerSeen: false,
        elapsedMs: expect.any(Number),
      },
    ]);
  });

  test('pengamat dan progres yang melempar tidak menjatuhkan sesi', async () => {
    const server = await fake('busybox');
    const fail = () => {
      throw new Error('pengamat rusak');
    };
    await expect(
      runInject({
        host: '127.0.0.1',
        port: server.port,
        username: USER,
        password: PASSWORD,
        script: 'true',
        driver: 'ubiquiti',
        onProgress: fail,
        onLineSent: fail,
        onLineResult: fail,
      }),
    ).resolves.toBe(true);
  });
});

describe('login keyboard-interactive', () => {
  async function interactive(extra: Partial<FakeSshServerOptions>) {
    const answers: string[][] = [];
    const { server, received } = await recording('busybox', {
      onAuthAnswer: (given) => answers.push(given),
      ...extra,
    });
    return { server, received, answers };
  }

  test('satu pertanyaan sandi biasa dijawab; putaran tanpa pertanyaan diteruskan', async () => {
    const { server, received, answers } = await interactive({
      keyboardPrompts: [[], ['Password: ']],
    });
    const run = start(server, 'ubiquiti', 'true');
    expect(await run.outcome).toEqual({ ok: true, reason: 'completed' });
    expect(answers).toEqual([[], [PASSWORD]]);
    expect(received).toEqual(['true']);
  });

  test('sandi salah tetap dilaporkan auth', async () => {
    const { server } = await interactive({ keyboardPrompts: [['Password:']] });
    const run = start(server, 'ubiquiti', 'true', { password: 'salah-sandi' });
    expect(await run.outcome).toEqual({ ok: false, reason: 'auth' });
  });

  test.each([
    ['permintaan sandi baru', { keyboardPrompts: [['new password>']] }, 0],
    ['sandi baru sesudah sandi', { keyboardPrompts: [['Password:'], ['New password:']] }, 1],
    ['dua pertanyaan sekaligus', { keyboardPrompts: [['Password:', 'Verification code:']] }, 0],
    ['permintaan ganti sandi lewat login sandi', { requestPasswordChange: true }, 0],
  ] as const)('%s tidak dijawab dan sambungan gagal', async (_label, auth, answered) => {
    const { server, received, answers } = await interactive(auth as Partial<FakeSshServerOptions>);
    const started = Date.now();
    const run = start(server, 'ubiquiti', 'true', { timeouts: { connectMs: 20_000 } });
    expect(await run.outcome).toEqual({ ok: false, reason: 'login-prompt' });
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(answers).toHaveLength(answered);
    expect(received).toEqual([]);
    const last = run.progress.at(-1);
    expect(last).toEqual({ stage: 'failed', message: `Gagal: ${LOGIN_PROMPT_MESSAGE}.` });
    expect(last?.message).not.toMatch(/permission denied|username|menolak kredensial/i);
    await idle(server);
  });
});

describe('sandi tidak bocor', () => {
  /** Tak satu pun bentuk sandi, maupun potongan 4 karakternya, boleh tampil. */
  function expectClean(output: string, forms: readonly string[]): void {
    for (const form of forms) {
      expect(output).not.toContain(form);
      for (let at = 0; at + 4 <= form.length; at += 1) {
        expect(output).not.toContain(form.slice(at, at + 4));
      }
    }
  }

  const cases = [
    ['mikrotik', 'routeros', 'Qz7"Wk$9xV', '/user set password="{passwordTarget}"'],
    ['ubiquiti', 'busybox', "Qz7 Wk'9xV", 'echo {passwordTarget}'],
  ] as const;

  test.each(cases)('%s: baris, stdout, dan stderr, mentah maupun terescape', async (...row) => {
    const [driver, shell, password, template] = row;
    const forms = secretForms(password);
    const script = renderScript(template, { passwordTarget: password }, driver);
    const echoed = forms.map((form) => `nilai ${form} akhir`).join('\n');
    const sent: string[] = [];
    const server = await fake(shell, {
      onExec: (command) => sent.push(command),
      exec: (command) => ({
        // Sandi pertama melewati batas paket; baris terakhir tanpa akhir baris.
        stdout: `${'.'.repeat(PACKET - 8)}${forms[0]}\n${echoed}\n${TOKEN.exec(command)?.[0] ?? ''}\n${forms.at(-1)}`,
        stderr: `${command}\ngalat ${forms.join(' ')}`,
      }),
    });
    const run = start(server, driver, script, { secrets: forms });
    const outcome = await run.outcome;
    expect(outcome).toEqual({ ok: true, reason: 'completed' });
    // Bukti tes menggigit: perangkat memang menerima sandi (terescape) dalam perintah.
    expect(forms.some((form) => form !== password && sent[0]?.includes(form))).toBe(true);
    const all = textOf(run.progress);
    expectClean(all + JSON.stringify(outcome), forms);
    expect(run.progress.find((p) => p.message.startsWith('> '))?.message).toContain('****');
    expect(all).toContain('nilai **** akhir');
    expect(all).toContain('galat ****');
  });

  test('keluaran terpotong di tengah sandi saat sambungan putus tidak ditampilkan', async () => {
    const password = 'Qz7Wk9xVbN';
    const server = await fake('busybox', {
      exec: () => ({ stdout: `a\nsandi ${password.slice(0, 7)}`, end: 'drop' }),
    });
    const run = start(server, 'ubiquiti', 'true', { secrets: [password] });
    expect(await run.outcome).toEqual({ ok: true, reason: 'dropped-after-output', line: 1 });
    expectClean(textOf(run.progress), [password]);
  });

  test('sandi sambungan ikut disamarkan tanpa disebut di secrets', async () => {
    const server = await fake('busybox');
    const run = start(server, 'ubiquiti', `echo ${PASSWORD}`);
    expect(await run.outcome).toEqual({ ok: true, reason: 'completed' });
    expect(textOf(run.progress)).not.toContain(PASSWORD);
    expect(run.progress.map((p) => p.message)).toContain('****');
  });

  test('pesan galat ssh2 yang memuat sandi disamarkan (saat mengirim baris)', async () => {
    const server = await fake('busybox');
    stubExec((_command, callback) => callback(new Error(`gagal untuk ${PASSWORD}`)));
    const run = start(server, 'ubiquiti', 'true');
    const outcome = await run.outcome;
    expect(outcome).toEqual({ ok: false, reason: 'error', line: 1 });
    expect(textOf(run.progress) + JSON.stringify(outcome)).not.toContain(PASSWORD);
    expect(run.progress.at(-1)?.message).toContain('gagal untuk ****');
  });

  test('pesan galat ssh2 yang memuat sandi disamarkan (saat menyambung)', async () => {
    vi.spyOn(Client.prototype, 'connect').mockImplementation(function (this: Client) {
      setImmediate(() => (this as EventEmitter).emit('error', new Error(`tolak ${PASSWORD}`)));
      return this;
    });
    const run = start({ port: 1 }, 'ubiquiti', 'true');
    expect(await run.outcome).toEqual({ ok: false, reason: 'connect' });
    expect(run.progress.at(-1)).toEqual({ stage: 'failed', message: 'Gagal: tolak ****' });
  });
});

describe('sambungan Mikrotik tanpa keepalive SSH (spek 2026-12-05 §5.4, uji perangkat)', () => {
  test.each([
    ['mikrotik', 'routeros', ':put "x"', 0],
    ['ubiquiti', 'busybox', 'true', 5_000],
  ] as const)('%s: selang keepalive yang dipakai', async (driver, shell, script, interval) => {
    const server = await fake(shell);
    const connect = vi.spyOn(Client.prototype, 'connect');
    expect((await start(server, driver, script).outcome).ok).toBe(true);
    expect(connect.mock.calls[0]?.[0].keepaliveInterval ?? 0).toBe(interval);
    await idle(server);
  });

  test('server palsu RouterOS tidak membalas keepalive, jadi keepalive memutus sambungan yang sehat', async () => {
    const server = await fake('routeros', {
      exec: (command) => ({ stdout: `${tokenOf(command)}\n`, delayMs: 1_500 }),
    });
    const ends: string[] = [];
    const run = start(server, 'mikrotik', '/a\n/b', {
      keepalive: { intervalMs: 100, countMax: 2 },
      onLineResult: (r) => ends.push(r.end.kind),
    });
    expect(await run.outcome).toEqual({ ok: false, reason: 'dropped', line: 1 });
    expect(ends).toEqual(['keepalive-dead']);
  });

  test('Mikrotik: perangkat diam dibatasi batas per baris, juga di baris terakhir (bukan putus-sukses)', async () => {
    let freeze = () => {};
    const server = await fake('routeros', {
      exec: () => ({ end: 'hang' }),
      onExec: () => setTimeout(() => freeze(), 100),
    });
    const proxy = await frozenProxy(server);
    freeze = proxy.freeze;
    const run = start(proxy, 'mikrotik', '/diam', { timeouts: { perLineMs: 900 } });
    expect(await run.outcome).toEqual({ ok: false, reason: 'timeout', line: 1 });
  });
});

describe('baris reboot target (spek 2026-12-05 §5.3, uji perangkat G1)', () => {
  const REBOOT =
    '/system ssh-exec address=192.168.88.1 user=admin password="" command="/system reboot"';
  /** Keluaran perangkat nyata (RouterOS 7.22.2) saat target benar-benar reboot. */
  const GONE =
    'failure: closing connection: <peer disconnected> 192.168.88.1:22 (7) (/system/ssh-exec; line 1)\r\n';
  const answering = (output: Partial<{ stdout: string; stderr: string; code: number }>) => ({
    exec: (command: string) =>
      command.startsWith('/system ssh-exec')
        ? { code: 1, ...output }
        : { stdout: `${tokenOf(command)}\n` },
  });

  test.each([
    ['stdout', { stdout: GONE }],
    ['stderr', { stderr: GONE }],
    ['kode keluar 0', { stdout: GONE, code: 0 }],
  ] as const)(
    'target memutus sambungan (%s) = baris berhasil, baris berikutnya dikirim',
    async (...row) => {
      const { server, received } = await recording('routeros', answering(row[1]));
      const run = start(server, 'mikrotik', `${REBOOT}\n/ip arp remove [find]`);
      expect(await run.outcome).toEqual({ ok: true, reason: 'completed' });
      expect(received).toHaveLength(2);
      expect(textOf(run.progress)).toContain(
        'Target memutus sambungan karena reboot; baris 1 dianggap berhasil.',
      );
      await idle(server);
    },
  );

  test('penanda terlihat pada baris reboot = berhasil biasa, tanpa catatan target terputus', async () => {
    const { server, received } = await recording('routeros', {
      exec: (command) => ({ stdout: `${tokenOf(command)}\n` }),
    });
    const run = start(server, 'mikrotik', `${REBOOT}\n/b`);
    expect(await run.outcome).toEqual({ ok: true, reason: 'completed' });
    expect(received).toHaveLength(2);
    expect(textOf(run.progress)).not.toContain('Target memutus sambungan');
    await idle(server);
  });

  test.each([
    [
      'target tak terjangkau',
      REBOOT,
      'failure: closing connection: <connection failed> 192.168.88.1:22 (7)\r\n',
    ],
    [
      'galat lain',
      REBOOT,
      'failure: closing connection: <authentication failed> 192.168.88.1:22 (7)\r\n',
    ],
    ['ditambah galat lain', REBOOT, `${GONE}failure: sesuatu\r\n`],
    ['tanpa keluaran', REBOOT, ''],
    [
      'bukan perintah reboot',
      '/system ssh-exec address=192.168.88.1 user=admin password="" command="/system resource print"',
      GONE,
    ],
  ])('%s = line-failed', async (_name, line, stdout) => {
    const { server, received } = await recording('routeros', answering({ stdout }));
    const run = start(server, 'mikrotik', `${line}\n/b`);
    expect(await run.outcome).toEqual({ ok: false, reason: 'line-failed', line: 1 });
    expect(received).toHaveLength(1);
    await idle(server);
  });
});

describe('penolakan kanal', () => {
  // `untouched` = skrip pasti belum jalan sama sekali (catatan inject boleh dibuang).
  test.each([
    ['baris pertama', 1, true],
    ['baris kedua', 2, false],
  ])('kanal ditolak pada %s', async (_name, refuseAt, untouched) => {
    let opened = 0;
    const server = await fake('routeros', { rejectSession: () => ++opened === refuseAt });
    const { outcome } = start(server, 'mikrotik', '/ip print\n/ip print');
    const result = await outcome;
    expect(result).toMatchObject({ ok: false, reason: 'error' });
    expect(result.untouched === true).toBe(untouched);
  });

  test('putus saat baris pertama bukan penolakan', async () => {
    const server = await fake('routeros', { exec: () => ({ end: 'drop' }) });
    const result = await start(server, 'mikrotik', '/ip print\n/ip print').outcome;
    expect(result.ok).toBe(false);
    expect(result.untouched).toBeUndefined();
  });
});
