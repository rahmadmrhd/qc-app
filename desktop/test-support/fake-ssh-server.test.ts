// Tes server SSH palsu sisi `exec` (bahan tes pengirim inject tanpa shell). Perilaku yang ditiru
// berasal dari uji perangkat nyata, spek 2026-12-05 §3.

import { randomBytes } from 'node:crypto';
import { Client, type ClientChannel, type ConnectConfig } from 'ssh2';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { type FakeSshServerOptions, startFakeSshServer } from './fake-ssh-server';
import { startFreezeProxy } from './freeze-proxy';

const USER = 'admin';
const PASSWORD = `pw-${randomBytes(6).toString('hex')}`;
const TOKEN = '__QC_INJECT_00000000__';

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function fake(shell: 'busybox' | 'routeros', extra: Partial<FakeSshServerOptions> = {}) {
  const server = await startFakeSshServer({
    username: USER,
    password: PASSWORD,
    shell,
    ...extra,
  });
  cleanups.push(() => server.close());
  return server;
}

function connect(port: number, extra: ConnectConfig = {}): Promise<Client> {
  const client = new Client();
  cleanups.push(() => client.destroy());
  return new Promise((resolve, reject) => {
    client.on('error', reject);
    client.on('ready', () => resolve(client));
    client.connect({ host: '127.0.0.1', port, username: USER, password: PASSWORD, ...extra });
  });
}

interface Ran {
  stdout: string;
  stderr: string;
  /** undefined = kanal tertutup tanpa peristiwa exit. */
  exit: { code: number | null; signal: string | undefined } | undefined;
}

/** Membuka satu `exec`; `done` selesai saat kanal (atau sambungan) tertutup. */
function open(client: Client, command: string, options: { pty?: boolean } = {}) {
  return new Promise<{ stream: ClientChannel; seen: Ran; done: Promise<Ran> }>(
    (resolve, reject) => {
      client.exec(command, options.pty ? { pty: true } : {}, (error, stream) => {
        if (error) {
          reject(error);
          return;
        }
        const seen: Ran = { stdout: '', stderr: '', exit: undefined };
        stream.on('data', (chunk: Buffer) => {
          seen.stdout += chunk.toString('utf8');
        });
        stream.stderr.on('data', (chunk: Buffer) => {
          seen.stderr += chunk.toString('utf8');
        });
        stream.on('exit', (code: number | null, signal?: string) => {
          seen.exit = { code, signal };
        });
        const done = new Promise<Ran>((finish) => {
          stream.on('close', () => finish(seen));
          client.on('close', () => setImmediate(() => finish(seen)));
        });
        resolve({ stream, seen, done });
      });
    },
  );
}

/** Seperti pengirim inject: masukan langsung ditutup. */
async function run(client: Client, command: string, options: { pty?: boolean } = {}) {
  const { stream, done } = await open(client, command, options);
  stream.end();
  return done;
}

const ok = (stdout = '') => ({ stdout, stderr: '', exit: { code: 0, signal: undefined } });
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('exec RouterOS (spek §3.1)', () => {
  test('perintah berhasil: keluaran lalu penanda, kode 0', async () => {
    const client = await connect((await fake('routeros')).port);
    expect(await run(client, `:put x; :put "${TOKEN}"`)).toEqual(ok(`x\r\n${TOKEN}\r\n`));
    expect(await run(client, `:put "x"; :put "${TOKEN}"`)).toEqual(ok(`x\r\n${TOKEN}\r\n`));
    expect(await run(client, `/ip arp remove [find]; :put "${TOKEN}"`)).toEqual(ok(`${TOKEN}\r\n`));
  });

  test('perintah gagal: pesan galat tanpa penanda, kode tetap 0', async () => {
    const client = await connect((await fake('routeros')).port);
    const result = await run(client, `nope; :put "${TOKEN}"`);
    expect(result.exit).toEqual({ code: 0, signal: undefined });
    expect(result.stdout).toMatch(/^bad command name nope/);
    expect(result.stdout).not.toContain(TOKEN);
  });

  test('beberapa pernyataan dijalankan berurutan dan berhenti pada galat pertama', async () => {
    const client = await connect((await fake('routeros')).port);
    expect(await run(client, `:put satu; /qc-tidak-ada print; :put dua; :put "${TOKEN}"`)).toEqual(
      ok('satu\r\nbad command name qc-tidak-ada (line 1 column 2)\r\n'),
    );
    expect((await run(client, `:qc-tidak-ada; :put "${TOKEN}"`)).stdout).toMatch(
      /^bad command name :qc-tidak-ada/,
    );
    expect((await run(client, `/ip arp print; print; :put "${TOKEN}"`)).stdout).toMatch(
      /^bad command name print/,
    );
  });

  test('`;` di dalam kutip atau blok tidak memisah; variabel terbawa dalam satu perintah', async () => {
    const client = await connect((await fake('routeros')).port);
    expect(await run(client, `:put "a;b"; :put "${TOKEN}"`)).toEqual(ok(`a;b\r\n${TOKEN}\r\n`));
    expect(await run(client, `:do { /ip a; :put 1 } on-error={}; :put "${TOKEN}"`)).toEqual(
      ok(`${TOKEN}\r\n`),
    );
    expect(await run(client, `:local x 1; :put $x; :put "${TOKEN}"`)).toEqual(
      ok(`1\r\n${TOKEN}\r\n`),
    );
  });

  test('variabel tidak terbawa ke exec berikutnya', async () => {
    const client = await connect((await fake('routeros')).port);
    await run(client, `:local x 1; :put "${TOKEN}"`);
    expect(await run(client, `:put $x; :put "${TOKEN}"`)).toEqual(ok(`\r\n${TOKEN}\r\n`));
  });
});

describe('exec BusyBox (spek §3.2)', () => {
  test('kode keluar akurat dan galat di stderr', async () => {
    const client = await connect((await fake('busybox')).port);
    expect(await run(client, 'export A=1; nope -x')).toEqual({
      stdout: '',
      stderr: 'sh: nope: not found\n',
      exit: { code: 127, signal: undefined },
    });
    expect((await run(client, 'false')).exit?.code).toBe(1);
    expect((await run(client, "sh -c 'exit 7'")).exit?.code).toBe(7);
    expect(await run(client, 'false; echo x')).toEqual(ok('x\n'));
    expect(await run(client, 'false && echo x')).toEqual({
      stdout: '',
      stderr: '',
      exit: { code: 1, signal: undefined },
    });
    expect(await run(client, 'false || echo x')).toEqual(ok('x\n'));
    expect(await run(client, 'echo a\necho "b; c"')).toEqual(ok('a\nb; c\n'));
  });

  test('export berlaku di exec yang sama dan tidak terbawa ke exec berikutnya', async () => {
    const client = await connect((await fake('busybox')).port);
    expect(await run(client, 'export HOME=/var/etc/persistent; echo $HOME')).toEqual(
      ok('/var/etc/persistent\n'),
    );
    expect(await run(client, 'echo $HOME')).toEqual(ok('/etc/persistent\n'));
  });

  test('berkas terlihat antar exec, mengikuti baris skrip Ubiquiti contoh', async () => {
    const server = await fake('busybox', {
      scpSource: (path) => (path === '/temp/XW.bin' ? Buffer.alloc(5, 1) : undefined),
    });
    const client = await connect(server.port);
    const hosts = '/var/etc/persistent/.ssh/known_hosts';
    const addHost = `grep -q "10.0.0.1 ssh-rsa" ${hosts} || echo 10.0.0.1 ssh-rsa AAAA== >> ${hosts}`;
    expect(await run(client, `mkdir -p /var/etc/persistent/.ssh && touch ${hosts}`)).toEqual(ok());
    expect(await run(client, addHost)).toEqual(ok());
    expect(await run(client, addHost)).toEqual(ok());
    expect(server.localFiles.get(hosts)?.toString()).toBe('10.0.0.1 ssh-rsa AAAA==\n');
    expect(await run(client, 'scp admin@10.0.0.1:/temp/XW.bin /tmp/fwupdate.bin')).toEqual(ok());
    expect(await run(client, 'scp admin@10.0.0.1:/temp/XW.bin /tmp/')).toEqual(ok());
    expect(await run(client, 'wc -c < /tmp/XW.bin')).toEqual(ok('5\n'));
    expect(await run(client, 'rm -f /tmp/XW.bin')).toEqual(ok());
    expect(server.localFiles.has('/tmp/XW.bin')).toBe(false);
    expect(await run(client, 'cfgmtd -w -p /tmp/ && /sbin/fwupdate -m')).toEqual(ok());
  });

  test('scp berkas tak ada: kode 1 dengan pesan di stderr', async () => {
    const client = await connect((await fake('busybox')).port);
    expect(await run(client, 'scp admin@10.0.0.1:/temp/x /tmp/x')).toEqual({
      stdout: '',
      stderr: 'scp: /temp/x: No such file or directory\n',
      exit: { code: 1, signal: undefined },
    });
  });

  test('cat menunggu masukan ditutup', async () => {
    const client = await connect((await fake('busybox')).port);
    const { stream, seen, done } = await open(client, 'cat');
    await sleep(200);
    expect(seen.exit).toBeUndefined();
    stream.end();
    expect(await done).toEqual(ok());
  });

  test('sleep N menunda N detik', async () => {
    const client = await connect((await fake('busybox')).port);
    const start = performance.now();
    expect(await run(client, 'sleep 0.3; echo x')).toEqual(ok('x\n'));
    expect(performance.now() - start).toBeGreaterThanOrEqual(280);
  });
});

describe('opsi exec dan pengamat', () => {
  test('exec didahulukan dari execMap dan emulasi; stdout, stderr, dan kode diteruskan', async () => {
    const server = await fake('busybox', {
      execMap: { a: 'dari-map', b: 'dari-map' },
      exec: (command) => (command === 'a' ? { stdout: 'o', stderr: 'e', code: 3 } : undefined),
    });
    const client = await connect(server.port);
    expect(await run(client, 'a')).toEqual({
      stdout: 'o',
      stderr: 'e',
      exit: { code: 3, signal: undefined },
    });
    expect(await run(client, 'b')).toEqual(ok('dari-map'));
  });

  test('bersinyal, tanpa exit, putus, menggantung, dan tertunda', async () => {
    const server = await fake('busybox', {
      exec: (command) => {
        if (command === 'signal') return { code: null, signal: 'TERM' };
        if (command === 'no-exit') return { stdout: 'n', end: 'no-exit' };
        if (command === 'drop') return { stdout: 'd', end: 'drop' };
        if (command === 'hang') return { stdout: 'h', end: 'hang' };
        if (command === 'late') return { stdout: 'l', delayMs: 250 };
        return undefined;
      },
    });
    const client = await connect(server.port);
    expect((await run(client, 'signal')).exit).toEqual({ code: null, signal: 'SIGTERM' });
    expect(await run(client, 'no-exit')).toEqual({ stdout: 'n', stderr: '', exit: undefined });
    const start = performance.now();
    expect(await run(client, 'late')).toEqual(ok('l'));
    expect(performance.now() - start).toBeGreaterThanOrEqual(230);

    const hung = await open(client, 'hang');
    hung.stream.end();
    await vi.waitFor(() => expect(hung.seen.stdout).toBe('h'));
    await sleep(150);
    expect(hung.seen.exit).toBeUndefined();
    expect(server.openConnections()).toBe(1);

    expect(await run(client, 'drop')).toEqual({ stdout: 'd', stderr: '', exit: undefined });
    await vi.waitFor(() => expect(server.openConnections()).toBe(0));
  });

  test('waitStdinEof pada exec buatan: keluaran ditahan sampai masukan ditutup', async () => {
    const server = await fake('routeros', {
      exec: () => ({ stdout: 'y', waitStdinEof: true }),
    });
    const client = await connect(server.port);
    const { stream, seen, done } = await open(client, 'tanya');
    await sleep(200);
    expect(seen.stdout).toBe('');
    stream.end();
    expect(await done).toEqual(ok('y'));
  });

  test('onExecRequest dan ptyRequests mencatat permintaan terminal', async () => {
    const requests: { command: string; ptyRequested: boolean }[] = [];
    const server = await fake('busybox', { onExecRequest: (info) => requests.push(info) });
    const client = await connect(server.port);
    await run(client, 'true');
    expect(server.ptyRequests()).toBe(0);
    await run(client, 'false', { pty: true });
    await run(client, 'echo a');
    expect(server.ptyRequests()).toBe(1);
    expect(requests).toEqual([
      { command: 'true', ptyRequested: false },
      { command: 'false', ptyRequested: true },
      { command: 'echo a', ptyRequested: false },
    ]);
  });
});

describe('startFreezeProxy', () => {
  test('meneruskan dua arah; setelah dibekukan keepalive klien yang memutus', async () => {
    const server = await fake('busybox', {
      exec: (command) => (command === 'hang' ? { end: 'hang' } : undefined),
    });
    const proxy = await startFreezeProxy(server.port);
    cleanups.push(() => proxy.close());
    const client = await connect(proxy.port, { keepaliveInterval: 200, keepaliveCountMax: 2 });
    const errors: (Error & { level?: string })[] = [];
    client.on('error', (error) => errors.push(error));
    expect(await run(client, 'echo a')).toEqual(ok('a\n'));

    // Perintah lama selagi keepalive dijawab: sambungan tetap hidup.
    const hung = await open(client, 'hang');
    await sleep(1_200);
    expect(errors).toEqual([]);

    proxy.freeze();
    await vi.waitFor(() => expect(errors[0]?.level).toBe('client-timeout'), { timeout: 5_000 });
    expect(errors[0]?.message).toBe('Keepalive timeout');
    expect((await hung.done).exit).toBeUndefined();
    // Perangkat yang diam tidak ikut menutup sambungannya.
    expect(server.openConnections()).toBe(1);

    await proxy.close();
    await vi.waitFor(() => expect(server.openConnections()).toBe(0));
  });
});
