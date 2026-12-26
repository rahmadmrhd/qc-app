import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { secretForms } from '@countrylock/script-template';
import { Client } from 'ssh2';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  type FakeSshServer,
  type FakeSshServerOptions,
  startFakeSshServer,
} from '../test-support/fake-ssh-server';
import {
  desktopRootFrom,
  gateVerdict,
  parseArgs,
  parseRunScriptArgs,
  runChecks,
  runScript,
  type SpikeEnv,
  type SpikeReport,
  USAGE,
} from './hardware-spike';

const USER = 'admin';
const ROUTER_PASSWORD = `rp-${randomBytes(6).toString('hex')}`;
const UBNT_PASSWORD = `up-${randomBytes(6).toString('hex')}`;
const MISSING = '/qc-spike-tidak-ada';

const servers: FakeSshServer[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.close()));
});

const tokenOf = (command: string): string =>
  /__QC_INJECT_[0-9a-f]{8}__/.exec(command)?.[0] as string;

async function router(
  deviceMode?: { mode: string; importBlocked?: boolean },
  extra: Partial<FakeSshServerOptions> = {},
) {
  const server = await startFakeSshServer({
    username: USER,
    password: ROUTER_PASSWORD,
    shell: 'routeros',
    ...(deviceMode ? { deviceMode } : {}),
    ...extra,
  });
  servers.push(server);
  return server;
}

async function antenna(extra: Partial<FakeSshServerOptions> = {}) {
  const server = await startFakeSshServer({
    username: USER,
    password: UBNT_PASSWORD,
    shell: 'busybox',
    ...extra,
  });
  servers.push(server);
  return server;
}

function routerEnv(server: FakeSshServer): SpikeEnv {
  return {
    router: {
      host: '127.0.0.1',
      port: server.port,
      username: USER,
      password: ROUTER_PASSWORD,
    },
    timeouts: { connectMs: 3000, perLineMs: 1500, commandMs: 3000 },
    probe: { routerLine: ':delay 400ms', ubiquitiLine: 'sleep 0.4', minElapsedMs: 300 },
  };
}

function withAntenna(env: SpikeEnv, server: FakeSshServer): SpikeEnv {
  env.ubiquiti = {
    host: '127.0.0.1',
    port: server.port,
    username: USER,
    password: UBNT_PASSWORD,
    routerHostFromDevice: '127.0.0.1',
  };
  return env;
}

const KNOWN_HOSTS = '/var/etc/persistent/.ssh/known_hosts';

describe('runChecks', () => {
  test('router berperilaku RouterOS: cek exec ok, SFTP ok, tanpa pty, dan berkas uji dibersihkan', async () => {
    const sent: string[] = [];
    const server = await router({ mode: 'advanced' }, { onExec: (c) => sent.push(c) });
    const report = await runChecks(routerEnv(server));
    expect(report.router).toEqual({
      execOk: 'ok',
      execFailDetected: 'ok',
      execTrailingSemicolon: 'ok',
      sftpPut: true,
      sftpRename: true,
      sftpStat: true,
      hostKeyType: 'ssh-rsa',
      importBlocked: false,
      deviceMode: 'advanced',
    });
    expect(report.ubiquiti).toBeUndefined();
    expect(server.ptyRequests()).toBe(0);
    // Cek `;` di ujung dikirim apa adanya (tanpa dibuang pengirim): bahan gerbang §7 butir 5.
    expect(sent.some((c) => c === `:put "x";; :put "${tokenOf(c)}"`)).toBe(true);
    expect(report.notes.join('\n')).toMatch(/";" di ujung baris/);
    expect([...server.files.keys()]).toEqual([]);
  });

  test('sisa berkas uji dari proses yang terhenti dibersihkan: rename tidak gagal karena nama sudah ada', async () => {
    const server = await router({ mode: 'advanced' });
    // Sisa uji sebelumnya (mis. Ctrl+C) dibersihkan lebih dulu, jadi hasilnya tak bergantung pada perilaku rename.
    server.files.set('/temp/qc-spike.tmp', Buffer.alloc(7, 1));
    server.files.set('/temp/qc-spike.tmp.part', Buffer.alloc(3, 1));
    const report = await runChecks(routerEnv(server));
    expect(report.router.sftpPut).toBe(true);
    expect(report.router.sftpRename).toBe(true);
    expect(report.router.sftpStat).toBe(true);
    expect([...server.files.keys()]).toEqual([]);
    // Server palsu meniru RouterOS, yang menimpa nama yang sudah ada (spek induk §5.11).
    expect(report.notes.join('\n')).toMatch(/rename ke nama yang sudah ada: berhasil \(menimpa\)/);
  });

  test('baris uji yang selesai seketika dilaporkan error, bukan ok', async () => {
    const server = await router(
      { mode: 'advanced' },
      {
        exec: (command) =>
          command.startsWith(MISSING) ? undefined : { stdout: tokenOf(command) ?? '' },
      },
    );
    const report = await runChecks(routerEnv(server));
    expect(report.router.execOk).toBe('error');
    expect(report.notes.join('\n')).toMatch(/TIDAK menandai selesainya baris/);
  });

  test('perintah tak ada yang terbaca berhasil = execFailDetected error', async () => {
    const server = await router(
      { mode: 'advanced' },
      {
        exec: (command) => (command.startsWith(MISSING) ? { stdout: tokenOf(command) } : undefined),
      },
    );
    const report = await runChecks(routerEnv(server));
    expect(report.router.execFailDetected).toBe('error');
  });

  test('`;;` sebelum penanda yang ditolak perangkat dicatat apa adanya', async () => {
    const server = await router(
      { mode: 'advanced' },
      {
        exec: (command) =>
          command.startsWith(':put "x";;') ? { stdout: 'syntax error' } : undefined,
      },
    );
    const report = await runChecks(routerEnv(server));
    expect(report.router.execTrailingSemicolon).toBe('error');
    expect(report.notes.join('\n')).toMatch(/syntax error/);
  });

  test('importBlocked true bila device-mode menolak /import', async () => {
    const server = await router({ mode: 'home', importBlocked: true });
    const report = await runChecks(routerEnv(server));
    expect(report.router.importBlocked).toBe(true);
    expect(report.router.deviceMode).toBe('home');
    expect([...server.files.keys()]).toEqual([]);
  });

  test('device-mode tak didukung → deviceMode unknown, laporan tetap utuh', async () => {
    const server = await router();
    const report = await runChecks(routerEnv(server));
    expect(report.router.deviceMode).toBe('unknown');
    expect(report.router.execOk).toBe('ok');
  });

  test('Ubiquiti: cek exec ok dan scp dari router berhasil; berkas uji dibersihkan', async () => {
    const routerServer = await router({ mode: 'advanced' });
    const ubnt = await antenna({ scpSource: (path) => routerServer.files.get(path) });
    const report = await runChecks(withAntenna(routerEnv(routerServer), ubnt));
    expect(report.ubiquiti).toEqual({
      execOk: 'ok',
      execFailDetected: 'ok',
      stdinClosed: 'ok',
      scpFromRouter: true,
    });
    expect(ubnt.ptyRequests()).toBe(0);
    expect([...routerServer.files.keys()]).toEqual([]);
    // Berkas uji dihapus; hanya baris known_hosts (sengaja ditinggalkan, seperti skrip produksi) yang tersisa.
    expect([...ubnt.localFiles.keys()]).toEqual([KNOWN_HOSTS]);
  });

  test('Ubiquiti: scp gagal dicatat, dan berkas uji tetap dibersihkan lewat perintah tersendiri', async () => {
    const routerServer = await router({ mode: 'advanced' });
    const sent: string[] = [];
    const ubnt = await antenna({ onExec: (c) => sent.push(c) });
    const report = await runChecks(withAntenna(routerEnv(routerServer), ubnt));
    expect(report.ubiquiti?.scpFromRouter).toBe(false);
    expect(sent.at(-1)).toBe('rm -f /tmp/qc-spike.tmp');
    expect(report.notes.join('\n')).toMatch(/scp tidak menghasilkan/);
  });

  test('Ubiquiti: kredensial salah berhenti sesudah sambungan percobaan pertama', async () => {
    const routerServer = await router({ mode: 'advanced' });
    const ubnt = await antenna();
    const env = withAntenna(routerEnv(routerServer), ubnt);
    (env.ubiquiti as NonNullable<SpikeEnv['ubiquiti']>).password = 'salah';
    const connect = vi.spyOn(Client.prototype, 'connect');
    const report = await runChecks(env);
    const logins = connect.mock.calls.filter(
      (call) => (call[0] as { port?: number }).port === ubnt.port,
    ).length;
    connect.mockRestore();
    expect(logins).toBe(1);
    expect(report.ubiquiti).toEqual({
      execOk: 'error',
      execFailDetected: 'error',
      stdinClosed: 'error',
      scpFromRouter: false,
    });
  });

  test('laporan tidak memuat kata sandi', async () => {
    const routerServer = await router({ mode: 'advanced' });
    const ubnt = await antenna({ scpSource: (path) => routerServer.files.get(path) });
    const text = JSON.stringify(await runChecks(withAntenna(routerEnv(routerServer), ubnt)));
    expect(text).not.toContain(ROUTER_PASSWORD);
    expect(text).not.toContain(UBNT_PASSWORD);
  });

  test('router tak terjangkau: tidak melempar, semua cek gagal, tanpa mencoba ulang berulang', async () => {
    const server = await router();
    const env = routerEnv(server);
    await server.close();
    servers.length = 0;
    const report = await runChecks(env);
    expect(report.router.execOk).toBe('error');
    expect(report.router.execFailDetected).toBe('error');
    expect(report.router.execTrailingSemicolon).toBe('error');
    expect(report.router.sftpPut).toBe(false);
    expect(report.router.hostKeyType).toMatch(/^error:/);
    expect(report.router.importBlocked).toBe('unknown');
  });

  test('router yang meminta sandi baru tidak dijawab: berhenti setelah percobaan pertama', async () => {
    const answers: string[][] = [];
    const server = await router(undefined, {
      keyboardPrompts: [['new password>']],
      onAuthAnswer: (given) => answers.push(given),
    });
    const report = await runChecks(routerEnv(server));
    expect(report.router.hostKeyType).toBe('error:LOGIN_PROMPT');
    expect(report.router.execOk).toBe('error');
    expect(answers).toEqual([]);
  });

  test('kredensial router salah: berhenti setelah sambungan percobaan pertama (tanpa ulang)', async () => {
    const server = await router();
    const env = routerEnv(server);
    env.router.password = 'salah';
    const report = await runChecks(env);
    expect(report.router.hostKeyType).toBe('error:AUTH');
    expect(report.router.execOk).toBe('error');
    expect(JSON.stringify(report)).not.toContain('salah');
  });
});

describe('parseArgs', () => {
  const env = { SPIKE_ROUTER_PASSWORD: 'dari-env', SPIKE_UBNT_PASSWORD: 'ubnt-env' };

  test('router saja: kata sandi dari variabel lingkungan', () => {
    const result = parseArgs(['--router', '10.0.0.1', '--router-user', 'admin'], env);
    expect(result).toEqual({
      router: { host: '10.0.0.1', username: 'admin', password: 'dari-env' },
    });
  });

  test('router + Ubiquiti', () => {
    const result = parseArgs(
      [
        '--router',
        '10.0.0.1',
        '--router-user',
        'admin',
        '--ubnt',
        '10.0.0.9',
        '--ubnt-user',
        'ubnt',
      ],
      env,
    );
    expect(result.ubiquiti).toMatchObject({
      host: '10.0.0.9',
      username: 'ubnt',
      password: 'ubnt-env',
    });
  });

  test('kata sandi lewat argumen ditolak', () => {
    expect(() =>
      parseArgs(['--router', 'x', '--router-user', 'a', '--router-password', 'rahasia'], env),
    ).toThrow(/variabel lingkungan/);
  });

  test('variabel sandi hilang, argumen wajib hilang, atau argumen tak dikenal ditolak', () => {
    expect(() => parseArgs(['--router', 'x', '--router-user', 'a'], {})).toThrow(
      /SPIKE_ROUTER_PASSWORD/,
    );
    expect(() => parseArgs(['--router-user', 'a'], env)).toThrow(/--router/);
    expect(() => parseArgs(['--router', 'x', '--router-user', 'a', '--aneh', '1'], env)).toThrow(
      /tidak dikenal/,
    );
    expect(() =>
      parseArgs(['--router', 'x', '--router-user', 'a', '--ubnt', 'y'], { ...env }),
    ).toThrow(/--ubnt-user/);
  });
});

describe('gateVerdict', () => {
  const good: SpikeReport = {
    router: {
      execOk: 'ok',
      execFailDetected: 'ok',
      execTrailingSemicolon: 'error',
      sftpPut: true,
      sftpRename: true,
      sftpStat: true,
      hostKeyType: 'ssh-rsa',
      importBlocked: false,
      deviceMode: 'advanced',
    },
    notes: [],
    meta: { generatedAt: '2026-11-12T00:00:00.000Z', node: '24.0.0' },
  };
  const ubiquiti: NonNullable<SpikeReport['ubiquiti']> = {
    execOk: 'ok',
    execFailDetected: 'ok',
    stdinClosed: 'ok',
    scpFromRouter: true,
  };

  test('lolos bila cek exec dan SFTP ok; cek ";" di ujung hanya bahan, bukan gerbang', () => {
    expect(gateVerdict(good)).toEqual({ pass: true, reasons: [] });
    expect(gateVerdict({ ...good, ubiquiti }).pass).toBe(true);
  });

  test('gagal bila cek exec atau SFTP gagal', () => {
    const fail = (patch: Partial<SpikeReport['router']>) =>
      gateVerdict({ ...good, router: { ...good.router, ...patch } });
    expect(fail({ execOk: 'timeout' }).pass).toBe(false);
    expect(fail({ execFailDetected: 'error' }).pass).toBe(false);
    expect(fail({ sftpPut: false }).pass).toBe(false);
    expect(fail({ sftpRename: false }).pass).toBe(false);
  });

  // Keputusan pemilik 2026-12-05 (spek 2026-12-05 §7): rancangan ini tidak memakai `/import`.
  test('/import dan device-mode hanya catatan, bukan penentu gerbang', () => {
    const router = { ...good.router, importBlocked: true, deviceMode: 'home' } as const;
    expect(gateVerdict({ ...good, router })).toEqual({ pass: true, reasons: [] });
  });

  test('cek Ubiquiti ikut dinilai bila dijalankan', () => {
    const fail = (patch: Partial<typeof ubiquiti>) =>
      gateVerdict({ ...good, ubiquiti: { ...ubiquiti, ...patch } });
    expect(fail({ execOk: 'error' }).pass).toBe(false);
    expect(fail({ execFailDetected: 'error' }).pass).toBe(false);
    expect(fail({ stdinClosed: 'timeout' }).pass).toBe(false);
    expect(fail({ scpFromRouter: false }).reasons).toEqual(['Ubiquiti: scp dari router gagal']);
  });
});

describe('sandi kosong eksplisit (A1)', () => {
  test('--router-empty-password: sandi kosong tanpa variabel lingkungan', () => {
    const result = parseArgs(
      ['--router', '10.0.0.1', '--router-user', 'admin', '--router-empty-password'],
      {},
    );
    expect(result.router.password).toBe('');
  });

  test('--ubnt-empty-password untuk Ubiquiti; router tetap dari variabel lingkungan', () => {
    const result = parseArgs(
      [
        '--router',
        '10.0.0.1',
        '--router-user',
        'admin',
        '--ubnt',
        '10.0.0.9',
        '--ubnt-user',
        'ubnt',
        '--ubnt-empty-password',
      ],
      { SPIKE_ROUTER_PASSWORD: 'dari-env' },
    );
    expect(result.router.password).toBe('dari-env');
    expect(result.ubiquiti?.password).toBe('');
  });

  test('bendera sandi kosong bersama variabel yang terisi ditolak (saling eksklusif)', () => {
    expect(() =>
      parseArgs(['--router', 'x', '--router-user', 'a', '--router-empty-password'], {
        SPIKE_ROUTER_PASSWORD: 'terisi',
      }),
    ).toThrow(/tidak boleh dipakai bersama/);
  });

  test('tanpa bendera dan tanpa variabel tetap galat (pesan menunjuk bendera)', () => {
    expect(() => parseArgs(['--router', 'x', '--router-user', 'a'], {})).toThrow(
      /--router-empty-password/,
    );
    expect(() =>
      parseArgs(['--router', 'x', '--router-user', 'a'], { SPIKE_ROUTER_PASSWORD: '' }),
    ).toThrow(/SPIKE_ROUTER_PASSWORD/);
  });

  test('--ubnt-empty-password tanpa --ubnt ditolak; bendera tidak menerima nilai sandi', () => {
    expect(() =>
      parseArgs(['--router', 'x', '--router-user', 'a', '--ubnt-empty-password'], {
        SPIKE_ROUTER_PASSWORD: 'p',
      }),
    ).toThrow(/Ubiquiti butuh --ubnt/);
    expect(() =>
      parseArgs(['--router', 'x', '--router-user', 'a', '--router-empty-password=rahasia'], {}),
    ).toThrow(/variabel lingkungan/);
  });

  test('runChecks pada router bersandi kosong berjalan penuh', async () => {
    const server = await startFakeSshServer({
      username: USER,
      password: '',
      shell: 'routeros',
      deviceMode: { mode: 'advanced' },
    });
    servers.push(server);
    const env = routerEnv(server);
    env.router.password = '';
    const report = await runChecks(env);
    expect(report.router.hostKeyType).toBe('ssh-rsa');
    expect(report.router.execOk).toBe('ok');
    expect(report.router.sftpPut).toBe(true);
  });
});

describe('lokasi laporan (A9)', () => {
  test('desktopRootFrom: sumber (spike/) dan bundel (dist/spike/) sama-sama menunjuk ke desktop/', () => {
    const root = join(tmpdir(), 'x', 'desktop');
    expect(desktopRootFrom(join(root, 'spike', 'hardware-spike.ts'))).toBe(root);
    expect(desktopRootFrom(join(root, 'dist', 'spike', 'hardware-spike.js'))).toBe(root);
  });
});

describe('mode --run-script (alat gerbang)', () => {
  const args = ['--run-script', 'uji.rsc', '--driver', 'mikrotik', '--target', '10.0.0.1'];
  const withUser = [...args, '--target-user', 'admin'];

  test('rahasia tambahan: satu per variabel lingkungan berawalan SPIKE_EXTRA_SECRET', () => {
    const parsed = parseRunScriptArgs(withUser, {
      SPIKE_TARGET_PASSWORD: 'p',
      SPIKE_EXTRA_SECRET_2: 'kedua, dengan koma dan spasi',
      SPIKE_EXTRA_SECRET: 'pertama',
      SPIKE_EXTRA_SECRET_KOSONG: '',
      LAIN: 'bukan',
    });
    expect(parsed.extraSecrets).toEqual(['pertama', 'kedua, dengan koma dan spasi']);
    expect(() =>
      parseRunScriptArgs([...withUser, '--extra-secret', 'x'], { SPIKE_TARGET_PASSWORD: 'p' }),
    ).toThrow(/variabel lingkungan/);
  });

  test('bantuan menyebut rahasia tambahan dan memperingatkan batas penyamaran', () => {
    expect(USAGE).toContain('SPIKE_EXTRA_SECRET');
    expect(USAGE).toMatch(/TIDAK disamarkan/);
  });

  test('keluaran diawali peringatan; rahasia tambahan disamarkan mentah maupun terescape', async () => {
    const extra = `kunci "rahasia"$${randomBytes(4).toString('hex')}`;
    const escaped = secretForms(extra);
    const server = await router(undefined, {
      exec: (command) => ({
        stdout: `${escaped.join('\r\n')}\r\n${tokenOf(command)}\r\n`,
      }),
    });
    const printed: string[] = [];
    await runScript(
      {
        target: { host: '127.0.0.1', port: server.port, username: USER, password: ROUTER_PASSWORD },
        driver: 'mikrotik',
        script: ':put halo',
        extraSecrets: [extra],
      },
      (line) => printed.push(line),
    );
    expect(printed[0]).toMatch(/PERINGATAN/);
    expect(printed[0]).toMatch(/TIDAK disamarkan/);
    expect(printed[0]).toContain('SPIKE_EXTRA_SECRET');
    expect(printed[0]).toContain('1 rahasia tambahan');
    const text = printed.join('\n');
    for (const form of escaped) expect(text).not.toContain(form);
    expect(text).toContain('| ****');
  });

  test('argumen: sandi hanya dari variabel lingkungan atau bendera sandi kosong', () => {
    expect(parseRunScriptArgs(withUser, { SPIKE_TARGET_PASSWORD: 'dari-env' })).toEqual({
      scriptPath: 'uji.rsc',
      driver: 'mikrotik',
      target: { host: '10.0.0.1', username: 'admin', password: 'dari-env' },
      extraSecrets: [],
    });
    expect(
      parseRunScriptArgs([...withUser, '--target-empty-password', '--target-port', '2222'], {})
        .target,
    ).toEqual({ host: '10.0.0.1', port: 2222, username: 'admin', password: '' });
    expect(() => parseRunScriptArgs(withUser, {})).toThrow(/SPIKE_TARGET_PASSWORD/);
    expect(() => parseRunScriptArgs([...withUser, '--target-password', 'x'], {})).toThrow(
      /variabel lingkungan/,
    );
    expect(() => parseRunScriptArgs(args, {})).toThrow(/--target-user/);
    expect(() =>
      parseRunScriptArgs([...withUser, '--driver', 'cisco'], { SPIKE_TARGET_PASSWORD: 'p' }),
    ).toThrow(/--driver/);
    expect(() =>
      parseRunScriptArgs([...withUser, '--router', 'x'], { SPIKE_TARGET_PASSWORD: 'p' }),
    ).toThrow(/tidak dikenal/);
  });

  test('mencetak hasil tiap baris dan hasil akhir; sandi target dan sandi di dalam skrip tidak tercetak', async () => {
    const embedded = `lain-${randomBytes(6).toString('hex')}`;
    const server = await router(undefined, {
      exec: (command) =>
        command.startsWith('/gagal')
          ? { stdout: `failure: ${ROUTER_PASSWORD} ${embedded}` }
          : undefined,
    });
    const printed: string[] = [];
    const outcome = await runScript(
      {
        target: { host: '127.0.0.1', port: server.port, username: USER, password: ROUTER_PASSWORD },
        driver: 'mikrotik',
        script: `# uji\n:put halo\n/gagal user=a password="${embedded}"\n/sesudah`,
      },
      (line) => printed.push(line),
    );
    expect(outcome).toEqual({ ok: false, reason: 'line-failed', line: 3 });
    const text = printed.join('\n');
    expect(text).toMatch(/baris 2: kode keluar 0 \| penanda ya \| \d+ ms/);
    expect(text).toMatch(/baris 3: kode keluar 0 \| penanda tidak \| \d+ ms/);
    expect(text).toContain('halo');
    expect(text).toContain('failure: **** ****');
    expect(text).toMatch(/Hasil: GAGAL \(line-failed, baris 3\)/);
    expect(text).not.toContain(ROUTER_PASSWORD);
    expect(text).not.toContain(embedded);
    // Perintah (dapat memuat sandi) tidak dicetak ulang.
    expect(text).not.toContain('/gagal user=a');
  });

  test('Ubiquiti: putus pada baris terakhir dicetak sebagai putus dan hasil berhasil', async () => {
    const server = await antenna({
      exec: (command) => (command === 'reboot' ? { end: 'drop' } : undefined),
    });
    const printed: string[] = [];
    await runScript(
      {
        target: { host: '127.0.0.1', port: server.port, username: USER, password: UBNT_PASSWORD },
        driver: 'ubiquiti',
        script: 'true\nreboot',
      },
      (line) => printed.push(line),
    );
    const text = printed.join('\n');
    expect(text).toMatch(/baris 1: kode keluar 0 \| \d+ ms/);
    expect(text).toMatch(/baris 2: putus \(kanal\/sambungan tertutup\) \| \d+ ms/);
    expect(text).toMatch(/Hasil: berhasil \(dropped-after-output, baris 2\)/);
  });

  test('Mikrotik: kanal yang tak ditutup sesudah penanda dicetak dengan keterangan, bukan "batas waktu"', async () => {
    const server = await router(undefined, {
      exec: (command) => ({ stdout: `${tokenOf(command)}\r\n`, end: 'hang' }),
    });
    const printed: string[] = [];
    const outcome = await runScript(
      {
        target: { host: '127.0.0.1', port: server.port, username: USER, password: ROUTER_PASSWORD },
        driver: 'mikrotik',
        script: ':put halo',
        timeouts: { closeGraceMs: 200 },
      },
      (line) => printed.push(line),
    );
    expect(outcome).toEqual({ ok: true, reason: 'completed' });
    const text = printed.join('\n');
    expect(text).toMatch(
      /baris 1: kanal tidak ditutup perangkat, hasil dinilai dari penanda \| penanda ya \| \d+ ms/,
    );
    expect(text).not.toContain('batas waktu');
  });

  test('Mikrotik: batas waktu tanpa penanda tetap dicetak "batas waktu"', async () => {
    const server = await router(undefined, { exec: () => ({ end: 'hang' }) });
    const printed: string[] = [];
    const outcome = await runScript(
      {
        target: { host: '127.0.0.1', port: server.port, username: USER, password: ROUTER_PASSWORD },
        driver: 'mikrotik',
        script: ':put halo',
        timeouts: { perLineMs: 400 },
      },
      (line) => printed.push(line),
    );
    expect(outcome).toEqual({ ok: false, reason: 'timeout', line: 1 });
    expect(printed.join('\n')).toMatch(/baris 1: batas waktu \| penanda tidak \| \d+ ms/);
  });

  test('skrip yang ditolak dicetak tanpa menyambung', async () => {
    const printed: string[] = [];
    const outcome = await runScript(
      {
        target: { host: '127.0.0.1', port: 1, username: USER, password: 'p-rahasia' },
        driver: 'ubiquiti',
        script: 'cd /tmp',
      },
      (line) => printed.push(line),
    );
    expect(outcome.reason).toBe('script-rejected');
    expect(printed.join('\n')).toMatch(/baris 1/);
    expect(printed.join('\n')).not.toMatch(/Menghubungkan/);
  });
});
