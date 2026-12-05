// Harness spike perangkat nyata (spek desktop §11; gerbang rilis spek 2026-12-05 §7). Dijalankan PEMILIK
// pada router jump dan satu perangkat Ubiquiti nyata; hasilnya (spike-report-<tanggal>.json) ditempel ke
// docs/superpowers/spikes/2026-11-hardware-spike.md. Tidak pernah dijalankan otomatis terhadap jaringan:
// tes memakai server SSH palsu.
//
// Dua mode:
// - cek (bawaan): tidak merusak. Inject lewat `exec` per baris diuji dengan baris yang tak mengubah apa pun.
//   Semua tulis-uji (berkas di /temp router, berkas /tmp Ubiquiti) dibersihkan kembali. Satu-satunya efek
//   samping yang disengaja pada Ubiquiti: satu baris known_hosts untuk router ditambahkan di
//   /var/etc/persistent/.ssh/known_hosts, persis seperti skrip produksi.
// - `--run-script`: menjalankan skrip uji milik pemilik APA ADANYA pada satu perangkat, jadi dapat mengubah
//   perangkat (mis. reboot atau fwupdate), dan melaporkan cara tiap baris berakhir.
//
// Keamanan: kata sandi HANYA dari variabel lingkungan (SPIKE_ROUTER_PASSWORD, SPIKE_UBNT_PASSWORD,
// SPIKE_TARGET_PASSWORD), tidak pernah dari argumen CLI, dan tidak pernah masuk laporan atau keluaran
// (semuanya melewati maskSecrets). Pada `--run-script`, rahasia lain di keluaran perangkat hanya
// tersamar bila ditulis sebagai `password=...` di skrip atau diberikan lewat SPIKE_EXTRA_SECRET*.

import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Brand, secretForms } from '@countrylock/script-template';
import { Client, type SFTPWrapper, type Stats } from 'ssh2';
import { isMarkerLine, type LineEnd } from '../src/main/ssh/exec-outcome';
import { type HostKey, HostKeyError, probeHostKey } from '../src/main/ssh/host-key';
import {
  type InjectOptions,
  type InjectOutcome,
  type InjectProgress,
  maskSecrets,
  runInjectDetailed,
} from '../src/main/ssh/inject-session';
import { answerLoginPrompts, LOGIN_PROMPT_MESSAGE } from '../src/main/ssh/login-prompt';

export type CheckResult = 'ok' | 'timeout' | 'error';

export interface SpikeTarget {
  host: string;
  port?: number;
  username: string;
  password: string;
}

export interface SpikeEnv {
  router: SpikeTarget;
  /** Perangkat Ubiquiti; `routerHostFromDevice` = alamat router seperti terlihat DARI perangkat. */
  ubiquiti?: SpikeTarget & { routerHostFromDevice?: string };
  timeouts?: Partial<{ connectMs: number; perLineMs: number; commandMs: number }>;
  /**
   * Baris uji yang MEMAKAN WAKTU. `ok` hanya bila selesai sesudah `minElapsedMs`: baris yang selesai
   * seketika berarti hasilnya tidak menandai selesainya baris.
   * Bawaan: `:delay 2s` (RouterOS) dan `sleep 2` (BusyBox), `minElapsedMs` 1800.
   */
  probe?: Partial<{ routerLine: string; ubiquitiLine: string; minElapsedMs: number }>;
}

export interface SpikeReport {
  router: {
    /** Baris yang memakan waktu selesai berpenanda. */
    execOk: CheckResult;
    /** Perintah yang tak ada terbaca sebagai baris gagal. */
    execFailDetected: CheckResult;
    /** `:put "x";` lalu penanda ditempel APA ADANYA (pengirim membuang `;` itu): bahan gerbang §7 butir 5. */
    execTrailingSemicolon: CheckResult;
    sftpPut: boolean;
    sftpRename: boolean;
    sftpStat: boolean;
    hostKeyType: string;
    importBlocked: boolean | 'unknown';
    deviceMode: string;
  };
  ubiquiti?: {
    execOk: CheckResult;
    execFailDetected: CheckResult;
    /** Perintah yang membaca masukan selesai sendiri: stdin ditutup. */
    stdinClosed: CheckResult;
    scpFromRouter: boolean;
  };
  /** Cuplikan keluaran perangkat untuk diagnosis (sudah disamarkan, pendek). */
  notes: string[];
  meta: { generatedAt: string; node: string };
}

type UbiquitiReport = NonNullable<SpikeReport['ubiquiti']>;

const DEFAULT_TIMEOUTS = { connectMs: 10_000, perLineMs: 10_000, commandMs: 30_000 };
const DEFAULT_PROBE = {
  routerLine: ':delay 2s',
  ubiquitiLine: 'sleep 2',
  minElapsedMs: 1800,
};
const TEST_FILE = 'qc-spike.tmp';
const TEST_DIR = '/temp';
const TEST_SIZE = 1024;
const MISSING_COMMAND = '/qc-spike-tidak-ada';
const KNOWN_HOSTS = '/var/etc/persistent/.ssh/known_hosts';
const NOTE_MAX = 200;
const HOST_PATTERN = /^[A-Za-z0-9.:_-]+$/;
const USER_PATTERN = /^[A-Za-z0-9._@-]+$/;

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// ---- Pembantu ssh2 berbasis promise (satu sambungan untuk SFTP + exec) ----------------------

function connectClient(target: SpikeTarget, timeoutMs: number): Promise<Client> {
  return new Promise((resolveClient, rejectClient) => {
    const client = new Client();
    let settled = false;
    client.on('error', (error: Error) => {
      if (!settled) {
        settled = true;
        rejectClient(error);
      }
    });
    client.on('ready', () => {
      if (!settled) {
        settled = true;
        resolveClient(client);
      }
    });
    answerLoginPrompts(client, target.password, () => {
      if (settled) return;
      settled = true;
      client.destroy();
      rejectClient(new Error(LOGIN_PROMPT_MESSAGE));
    });
    client.connect({
      host: target.host,
      port: target.port ?? 22,
      username: target.username,
      password: target.password,
      tryKeyboard: true,
      readyTimeout: timeoutMs,
    });
  });
}

function openSftp(client: Client): Promise<SFTPWrapper> {
  return new Promise((done, fail) => {
    client.sftp((error, sftp) => (error ? fail(error) : done(sftp)));
  });
}

function sftpCall<T>(run: (cb: (error: Error | null | undefined, value?: T) => void) => void) {
  return new Promise<T>((done, fail) => {
    run((error, value) => (error ? fail(error) : done(value as T)));
  });
}

function writeRemote(sftp: SFTPWrapper, path: string, data: Buffer): Promise<void> {
  return sftpCall<void>((cb) => sftp.writeFile(path, data, (error) => cb(error)));
}
function renameRemote(sftp: SFTPWrapper, from: string, to: string): Promise<void> {
  return sftpCall<void>((cb) => sftp.rename(from, to, (error) => cb(error)));
}
function statRemote(sftp: SFTPWrapper, path: string): Promise<Stats> {
  return sftpCall<Stats>((cb) => sftp.stat(path, (error, stats) => cb(error, stats)));
}
function unlinkRemote(sftp: SFTPWrapper, path: string): Promise<void> {
  return sftpCall<void>((cb) => sftp.unlink(path, (error) => cb(error)));
}

/** Menjalankan satu perintah lewat exec-channel dan mengumpulkan stdout+stderr. */
function execRemote(client: Client, command: string, timeoutMs: number): Promise<string> {
  return new Promise((done, fail) => {
    const timer = setTimeout(() => fail(new Error('perintah melewati batas waktu')), timeoutMs);
    client.exec(command, (error, stream) => {
      if (error) {
        clearTimeout(timer);
        fail(error);
        return;
      }
      let output = '';
      stream.on('data', (chunk: Buffer) => {
        output += chunk.toString('utf8');
      });
      stream.stderr.on('data', (chunk: Buffer) => {
        output += chunk.toString('utf8');
      });
      stream.on('close', () => {
        clearTimeout(timer);
        done(output);
      });
      // Seperti pengirim inject: masukan langsung ditutup.
      stream.end();
    });
  });
}

// ---- Cek ---------------------------------------------------------------------------------------

interface Session {
  timeouts: typeof DEFAULT_TIMEOUTS;
  secrets: string[];
  note(message: string): void;
}

/** Satu inject; mengembalikan hasil, baris keluaran perangkat, dan lamanya sejak baris pertama dikirim. */
async function injectCheck(
  session: Session,
  target: SpikeTarget,
  driver: Brand,
  script: string,
  perLineMs: number,
): Promise<{ outcome: InjectOutcome; output: string[]; elapsedMs: number }> {
  const output: string[] = [];
  // Waktu dihitung sejak baris uji PERTAMA dikirim (`onLineSent`), jadi lamanya koneksi dan
  // autentikasi tidak menggelembungkan hasil.
  let firstLineSentAt = 0;
  const outcome = await runInjectDetailed({
    host: target.host,
    ...(target.port !== undefined ? { port: target.port } : {}),
    username: target.username,
    password: target.password,
    script,
    driver,
    secrets: session.secrets,
    timeouts: { connectMs: session.timeouts.connectMs, perLineMs },
    onLineSent: (index) => {
      if (index === 0) firstLineSentAt = Date.now();
    },
    onProgress: (p: InjectProgress) => {
      if (p.stage === 'running') output.push(p.message);
    },
  });
  const elapsedMs = firstLineSentAt === 0 ? 0 : Date.now() - firstLineSentAt;
  return { outcome, output, elapsedMs };
}

/** Satu baris uji yang harus berakhir dengan alasan `expected`, dan tidak lebih cepat dari `minElapsedMs`. */
async function lineCheck(
  session: Session,
  target: SpikeTarget,
  driver: Brand,
  check: { name: string; line: string; expected: InjectOutcome['reason']; minElapsedMs?: number },
): Promise<{ result: CheckResult; reason: InjectOutcome['reason'] }> {
  const { outcome, output, elapsedMs } = await injectCheck(
    session,
    target,
    driver,
    check.line,
    session.timeouts.perLineMs,
  );
  const where = `${check.name} (${driver}) pada ${target.host}`;
  const { reason } = outcome;
  if (reason !== check.expected) {
    session.note(
      `${where}: ${reason}, diharapkan ${check.expected}; keluaran terakhir: ${output.slice(-3).join(' | ') || '(kosong)'}`,
    );
    return { result: reason === 'timeout' ? 'timeout' : 'error', reason };
  }
  if (check.minElapsedMs !== undefined && elapsedMs < check.minElapsedMs) {
    session.note(
      `${where}: selesai dalam ${elapsedMs} ms, padahal baris uji butuh >= ${check.minElapsedMs} ms: hasil TIDAK menandai selesainya baris`,
    );
    return { result: 'error', reason };
  }
  return { result: 'ok', reason };
}

/** Mengirim `;;` yang terbentuk bila penanda ditempel tanpa membuang `;` di ujung baris. */
async function trailingSemicolonCheck(session: Session, client: Client): Promise<CheckResult> {
  const token = `__QC_INJECT_${randomBytes(4).toString('hex')}__`;
  const label = '";" di ujung baris lalu penanda';
  try {
    const output = await execRemote(
      client,
      `:put "x";; :put "${token}"`,
      session.timeouts.commandMs,
    );
    const seen = output.split(/[\r\n]/).some((line) => isMarkerLine(line, token));
    session.note(
      `${label}: penanda ${seen ? 'muncul' : 'TIDAK muncul'}; keluaran: ${output.replaceAll(token, '<penanda>').trim()}`,
    );
    return seen ? 'ok' : 'error';
  } catch (error) {
    session.note(`${label}: ${messageOf(error)}`);
    return 'timeout';
  }
}

function classifyImport(output: string): boolean | 'unknown' {
  if (/executed successfully|loaded successfully/i.test(output)) return false;
  if (/device-mode|not allowed|permission|denied/i.test(output)) return true;
  return 'unknown';
}

async function ubiquitiChecks(
  session: Session,
  ubnt: NonNullable<SpikeEnv['ubiquiti']>,
  context: {
    probe: typeof DEFAULT_PROBE;
    router: SpikeTarget;
    hostKey: HostKey | null;
    /** Berkas uji di router; `null` bila SFTP put/rename gagal. */
    testFile: string | null;
  },
): Promise<UbiquitiReport> {
  const report: UbiquitiReport = {
    execOk: 'error',
    execFailDetected: 'error',
    stdinClosed: 'error',
    scpFromRouter: false,
  };
  const first = await lineCheck(session, ubnt, 'ubiquiti', {
    name: 'execOk',
    line: context.probe.ubiquitiLine,
    expected: 'completed',
    minElapsedMs: context.probe.minElapsedMs,
  });
  report.execOk = first.result;
  // Login gagal atau perangkat mati: satu sambungan percobaan saja.
  if (['auth', 'connect', 'login-prompt'].includes(first.reason)) return report;
  const failing = await lineCheck(session, ubnt, 'ubiquiti', {
    name: 'execFailDetected',
    line: 'false',
    expected: 'line-failed',
  });
  report.execFailDetected = failing.result;
  const reading = await lineCheck(session, ubnt, 'ubiquiti', {
    name: 'stdinClosed',
    line: 'cat',
    expected: 'completed',
  });
  report.stdinClosed = reading.result;

  const { hostKey, router, testFile } = context;
  if (report.execOk !== 'ok') {
    session.note('scp dilewati: execOk di Ubiquiti tidak ok');
  } else if (hostKey?.type !== 'ssh-rsa') {
    session.note('scp dilewati: host key router bukan ssh-rsa');
  } else if (testFile === null) {
    session.note('scp dilewati: berkas uji tidak ada di router (SFTP put/rename gagal)');
  } else {
    // Meniru awal skrip produksi (known_hosts lalu scp), lalu mengukur ukuran hasil unduhan.
    const address = ubnt.routerHostFromDevice ?? router.host;
    const local = `/tmp/${TEST_FILE}`;
    const script = [
      'export HOME=/var/etc/persistent',
      `mkdir -p /var/etc/persistent/.ssh && touch ${KNOWN_HOSTS}`,
      `grep -q "${address} ssh-rsa" ${KNOWN_HOSTS} || echo ${address} ssh-rsa ${hostKey.base64} >> ${KNOWN_HOSTS}`,
      `scp ${router.username}@${address}:${testFile} ${local}`,
      `wc -c < ${local}`,
      `rm -f ${local}`,
    ].join('\n');
    const scp = await injectCheck(session, ubnt, 'ubiquiti', script, session.timeouts.commandMs);
    report.scpFromRouter =
      scp.outcome.ok && scp.output.some((line) => line.trim() === String(TEST_SIZE));
    if (!report.scpFromRouter) {
      session.note(
        `scp tidak menghasilkan ${TEST_SIZE} byte (${scp.outcome.reason}); keluaran: ${scp.output.slice(-3).join(' | ')}`,
      );
    }
    // Baris gagal menghentikan inject, jadi `rm` di skrip bisa tak sempat jalan.
    if (!scp.outcome.ok) {
      const removed = await injectCheck(
        session,
        ubnt,
        'ubiquiti',
        `rm -f ${local}`,
        session.timeouts.perLineMs,
      );
      if (!removed.outcome.ok) {
        session.note(`BERKAS UJI TERSISA di perangkat: ${local}; hapus manual`);
      }
    }
  }
  return report;
}

export async function runChecks(env: SpikeEnv): Promise<SpikeReport> {
  const timeouts = { ...DEFAULT_TIMEOUTS, ...env.timeouts };
  const probe = { ...DEFAULT_PROBE, ...env.probe };
  const secrets = [env.router.password, env.ubiquiti?.password ?? ''].filter((s) => s !== '');
  const notes: string[] = [];
  const session: Session = {
    timeouts,
    secrets,
    note: (message) => {
      notes.push(maskSecrets(message, secrets).replace(/\s+/g, ' ').slice(0, NOTE_MAX));
    },
  };

  const router: SpikeReport['router'] = {
    execOk: 'error',
    execFailDetected: 'error',
    execTrailingSemicolon: 'error',
    sftpPut: false,
    sftpRename: false,
    sftpStat: false,
    hostKeyType: 'unknown',
    importBlocked: 'unknown',
    deviceMode: 'unknown',
  };

  // 1. Host key sekaligus gerbang: kredensial salah atau router mati berhenti di sini (satu
  // sambungan percobaan, tanpa ulang; `tryKeyboard` dapat menghitung hingga dua kegagalan auth).
  let hostKey: HostKey | null = null;
  try {
    hostKey = await probeHostKey({
      host: env.router.host,
      ...(env.router.port !== undefined ? { port: env.router.port } : {}),
      username: env.router.username,
      password: env.router.password,
      timeoutMs: timeouts.connectMs,
    });
    router.hostKeyType = hostKey.type;
  } catch (error) {
    router.hostKeyType = `error:${error instanceof HostKeyError ? error.code : 'UNKNOWN'}`;
    session.note(`router ${env.router.host}: ${messageOf(error)}`);
  }

  const created = new Set<string>();
  let routerSftp: SFTPWrapper | null = null;
  let routerClient: Client | null = null;
  const finalPath = `${TEST_DIR}/${TEST_FILE}`;
  const partPath = `${finalPath}.part`;
  const rscPath = `${TEST_DIR}/qc-spike.rsc`;

  try {
    if (hostKey) {
      // 2-3. Inject lewat `exec`: baris yang lama selesai berpenanda, perintah tak ada terbaca gagal.
      const lasting = await lineCheck(session, env.router, 'mikrotik', {
        name: 'execOk',
        line: probe.routerLine,
        expected: 'completed',
        minElapsedMs: probe.minElapsedMs,
      });
      router.execOk = lasting.result;
      const missing = await lineCheck(session, env.router, 'mikrotik', {
        name: 'execFailDetected',
        line: MISSING_COMMAND,
        expected: 'line-failed',
      });
      router.execFailDetected = missing.result;

      // 4. SFTP put, rename, stat pada /temp/ dengan berkas uji 1 KB; lalu device-mode dan /import.
      try {
        routerClient = await connectClient(env.router, timeouts.connectMs);
        router.execTrailingSemicolon = await trailingSemicolonCheck(session, routerClient);
        try {
          routerSftp = await openSftp(routerClient);
        } catch (error) {
          session.note(`SFTP tidak dapat dibuka: ${messageOf(error)}`);
        }

        if (routerSftp) {
          // Sisa uji sebelumnya (mis. proses dihentikan Ctrl+C) tidak boleh menggagalkan rename
          // (SFTP v3 menolak rename ke nama yang sudah ada): bersihkan lebih dulu.
          for (const stale of [partPath, finalPath, rscPath]) {
            await unlinkRemote(routerSftp, stale).catch(() => {});
          }
          const payload = Buffer.alloc(TEST_SIZE, 0x51);
          try {
            await writeRemote(routerSftp, partPath, payload);
            created.add(partPath);
            router.sftpPut = true;
          } catch (error) {
            session.note(`SFTP put ke ${partPath} gagal: ${messageOf(error)}`);
          }
          if (router.sftpPut) {
            try {
              await renameRemote(routerSftp, partPath, finalPath);
              created.delete(partPath);
              created.add(finalPath);
              router.sftpRename = true;
            } catch (error) {
              session.note(`SFTP rename gagal: ${messageOf(error)}`);
            }
            // Info untuk sinkron §5 (mengganti berkas yang sudah ada): apakah rename menimpa?
            if (router.sftpRename) {
              try {
                await writeRemote(routerSftp, partPath, payload);
                created.add(partPath);
                await renameRemote(routerSftp, partPath, finalPath);
                created.delete(partPath);
                session.note('SFTP rename ke nama yang sudah ada: berhasil (menimpa)');
              } catch (error) {
                session.note(
                  `SFTP rename ke nama yang sudah ada: GAGAL (${messageOf(error)}); sinkron harus unlink dulu`,
                );
              }
            }
            try {
              const stats = await statRemote(routerSftp, router.sftpRename ? finalPath : partPath);
              router.sftpStat = stats.size === TEST_SIZE;
              if (!router.sftpStat)
                session.note(`SFTP stat: ukuran ${stats.size}, diharapkan ${TEST_SIZE}`);
            } catch (error) {
              session.note(`SFTP stat gagal: ${messageOf(error)}`);
            }
          }
        }

        // device-mode: apakah `/import` dibatasi.
        try {
          const out = await execRemote(
            routerClient,
            '/system device-mode print',
            timeouts.commandMs,
          );
          const mode = /^\s*mode:\s*(\S+)/m.exec(out);
          if (mode?.[1]) router.deviceMode = mode[1];
          else session.note(`device-mode tak terbaca: ${out.trim().slice(0, 120)}`);
        } catch (error) {
          session.note(`device-mode print gagal: ${messageOf(error)}`);
        }

        if (routerSftp) {
          try {
            await writeRemote(routerSftp, rscPath, Buffer.from('# qc-spike\n', 'utf8'));
            created.add(rscPath);
            const out = await execRemote(
              routerClient,
              `/import file-name=${rscPath.slice(1)}`,
              timeouts.commandMs,
            );
            router.importBlocked = classifyImport(out);
            if (router.importBlocked === 'unknown')
              session.note(`/import: ${out.trim().slice(0, 120)}`);
          } catch (error) {
            session.note(`uji /import gagal: ${messageOf(error)}`);
          }
        }
      } catch (error) {
        session.note(`sambungan SFTP/exec ke router gagal: ${messageOf(error)}`);
      }
    }

    // 5. Ubiquiti (berkas uji router masih ada agar `scp` dapat menariknya).
    let ubiquiti: SpikeReport['ubiquiti'];
    if (env.ubiquiti) {
      ubiquiti = await ubiquitiChecks(session, env.ubiquiti, {
        probe,
        router: env.router,
        hostKey,
        testFile: created.has(finalPath) ? finalPath : null,
      });
    }

    return {
      router,
      ...(ubiquiti ? { ubiquiti } : {}),
      notes,
      meta: { generatedAt: new Date().toISOString(), node: process.versions.node },
    };
  } finally {
    // 6. Bersihkan semua berkas uji, apa pun hasilnya.
    for (const path of created) {
      try {
        await (routerSftp
          ? unlinkRemote(routerSftp, path)
          : Promise.reject(new Error('SFTP tidak tersedia')));
      } catch (error) {
        session.note(`BERKAS UJI TERSISA di router: ${path} (${messageOf(error)}); hapus manual`);
      }
    }
    try {
      routerClient?.end();
    } catch {
      // Sudah tertutup.
    }
  }
}

// ---- Mode --run-script (alat gerbang spek 2026-12-05 §7) ---------------------------------------

export interface RunScriptEnv {
  scriptPath: string;
  driver: Brand;
  target: SpikeTarget;
  /** Nilai lain yang harus disamarkan, dari variabel lingkungan `SPIKE_EXTRA_SECRET*`. */
  extraSecrets: string[];
}

/** Satu rahasia per variabel, sehingga nilainya boleh memuat koma, spasi, atau tanda apa pun. */
const EXTRA_SECRET_PREFIX = 'SPIKE_EXTRA_SECRET';
const MASKING_LIMITS =
  'Yang disamarkan HANYA sandi target, nilai password=... di skrip uji, dan nilai variabel lingkungan ' +
  `${EXTRA_SECRET_PREFIX}* (satu rahasia per variabel, mis. ${EXTRA_SECRET_PREFIX}_2). Rahasia lain ` +
  'TIDAK disamarkan: periksa keluaran sebelum disalin atau dibagikan.';

function extraSecretsFrom(env: Readonly<Record<string, string | undefined>>): string[] {
  return Object.keys(env)
    .filter((name) => name.startsWith(EXTRA_SECRET_PREFIX))
    .sort()
    .map((name) => env[name] ?? '')
    .filter((value) => value !== '');
}

/** Sandi yang tertulis di skrip uji (`password=...`), mentah dan tanpa escape, agar ikut disamarkan. */
function passwordsInScript(script: string): string[] {
  const found: string[] = [];
  for (const match of script.matchAll(/password=(?:"((?:\\.|[^"\\])*)"|([^\s"]+))/g)) {
    const value = match[1] ?? match[2] ?? '';
    found.push(value, value.replace(/\\(.)/g, '$1'));
  }
  return found;
}

function describeEnd(end: LineEnd, markerSeen: boolean): string {
  // Penanda sudah terlihat tetapi `exec` tak pernah berakhir: bukan baris yang kehabisan waktu.
  if (end.kind === 'timeout' && markerSeen) {
    return 'kanal tidak ditutup perangkat, hasil dinilai dari penanda';
  }
  switch (end.kind) {
    case 'exit':
      return end.signal === null
        ? `kode keluar ${end.code ?? '(tidak ada)'}`
        : `sinyal ${end.signal}`;
    case 'closed':
      return 'putus (kanal/sambungan tertutup)';
    case 'keepalive-dead':
      return 'putus (keepalive)';
    case 'timeout':
      return 'batas waktu';
  }
}

/**
 * Menjalankan skrip uji lewat pengirim produksi (batas waktunya juga bawaan produksi) dan mencetak per baris
 * nomor sumber, cara berakhir, penanda, dan lama, lalu hasil akhir. Keluaran perangkat ikut dicetak;
 * perintahnya sendiri tidak. Keluaran diawali peringatan tentang batas penyamaran.
 */
export async function runScript(
  options: {
    target: SpikeTarget;
    driver: Brand;
    script: string;
    extraSecrets?: readonly string[];
    timeouts?: InjectOptions['timeouts'];
  },
  print: (line: string) => void,
): Promise<InjectOutcome> {
  const { target, driver, script, extraSecrets = [] } = options;
  // Tiap nilai juga disamarkan dalam bentuk sisipannya di skrip (escape dan kutip).
  const secrets = [target.password, ...passwordsInScript(script), ...extraSecrets].flatMap(
    secretForms,
  );
  print(
    `PERINGATAN: skrip dijalankan apa adanya dan DAPAT MENGUBAH perangkat; keluaran perangkat dicetak. ${MASKING_LIMITS} (${extraSecrets.length} rahasia tambahan diterima.)`,
  );
  const out = (line: string): void => print(maskSecrets(line, secrets));
  let last = '';
  const outcome = await runInjectDetailed({
    host: target.host,
    ...(target.port !== undefined ? { port: target.port } : {}),
    username: target.username,
    password: target.password,
    script,
    driver,
    secrets,
    ...(options.timeouts ? { timeouts: options.timeouts } : {}),
    onProgress: (p) => {
      last = p.message;
      if (p.stage === 'running' && !p.message.startsWith('> ')) out(`    | ${p.message}`);
    },
    onLineResult: (r) => {
      const marker = driver === 'mikrotik' ? ` | penanda ${r.markerSeen ? 'ya' : 'tidak'}` : '';
      out(
        `baris ${r.sourceLine}: ${describeEnd(r.end, r.markerSeen)}${marker} | ${r.elapsedMs} ms`,
      );
    },
  });
  const where = outcome.line === undefined ? '' : `, baris ${outcome.line}`;
  out(`Hasil: ${outcome.ok ? 'berhasil' : 'GAGAL'} (${outcome.reason}${where}): ${last}`);
  return outcome;
}

// ---- Gerbang dan CLI -----------------------------------------------------------------------------

/**
 * Cek yang harus lolos sebelum menjalankan skrip uji di perangkat. `execTrailingSemicolon` tidak ikut: ia
 * hanya bahan gerbang §7 butir 5. `/import` dan device-mode juga hanya catatan di laporan: rancangan ini
 * tidak memakainya (keputusan pemilik 2026-12-05, spek 2026-12-05 §7).
 */
export function gateVerdict(report: SpikeReport): { pass: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (report.router.execOk !== 'ok') reasons.push('execOk bukan ok');
  if (report.router.execFailDetected !== 'ok') reasons.push('execFailDetected bukan ok');
  if (!report.router.sftpPut) reasons.push('sftpPut gagal');
  if (!report.router.sftpRename) reasons.push('sftpRename gagal');
  const ubnt = report.ubiquiti;
  if (ubnt) {
    if (ubnt.execOk !== 'ok') reasons.push('Ubiquiti: execOk bukan ok');
    if (ubnt.execFailDetected !== 'ok') reasons.push('Ubiquiti: execFailDetected bukan ok');
    if (ubnt.stdinClosed !== 'ok') reasons.push('Ubiquiti: stdinClosed bukan ok');
    if (!ubnt.scpFromRouter) reasons.push('Ubiquiti: scp dari router gagal');
  }
  return { pass: reasons.length === 0, reasons };
}

export const USAGE = `Pemakaian (cek, tidak merusak):
  bun run --cwd desktop spike -- --router <ip> --router-user <pengguna> [--router-port <port>]
      [--ubnt <ip> --ubnt-user <pengguna> [--ubnt-port <port>] [--router-from-ubnt <ip>]]
Pemakaian (menjalankan skrip uji; DAPAT MENGUBAH perangkat):
  bun run --cwd desktop spike -- --run-script <berkas> --driver <mikrotik|ubiquiti>
      --target <ip> --target-user <pengguna> [--target-port <port>]
Kata sandi HANYA dari variabel lingkungan SPIKE_ROUTER_PASSWORD, SPIKE_UBNT_PASSWORD, dan
SPIKE_TARGET_PASSWORD. Sandi kosong (mis. router jump bawaan): jangan isi variabelnya dan tambahkan
--router-empty-password (atau --ubnt-empty-password, --target-empty-password). Di PowerShell
$env:X = '' menghapus variabel, sebab itu bendera ini ada.
PERINGATAN --run-script: ${MASKING_LIMITS}`;

// Bendera tanpa nilai: sandi kosong HARUS eksplisit karena `$env:X = ''` di PowerShell menghapus
// variabel (tidak dapat dibedakan dari "belum diatur"). Bendera ini bukan sandi dan bukan nilai.
const EMPTY_PASSWORD_FLAGS = new Set(['--router-empty-password', '--ubnt-empty-password']);
const RUN_SCRIPT_EMPTY_FLAGS = new Set(['--target-empty-password']);

const KNOWN_FLAGS = new Set([
  '--router',
  '--router-user',
  '--router-port',
  '--ubnt',
  '--ubnt-user',
  '--ubnt-port',
  '--router-from-ubnt',
]);
const RUN_SCRIPT_FLAGS = new Set([
  '--run-script',
  '--driver',
  '--target',
  '--target-user',
  '--target-port',
]);

function requireMatch(value: string, pattern: RegExp, flag: string): string {
  if (!pattern.test(value)) throw new Error(`Nilai ${flag} tidak valid`);
  return value;
}

function parsePort(value: string | undefined, flag: string): number | undefined {
  if (value === undefined) return undefined;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error(`Nilai ${flag} bukan port yang sah`);
  }
  return port;
}

/** Sandi dari env, atau kosong HANYA bila bendera eksplisit; keduanya sekaligus ditolak. */
function resolvePassword(
  fromEnv: string | undefined,
  explicitEmpty: boolean,
  envName: string,
  flag: string,
): string {
  if (explicitEmpty) {
    if (fromEnv)
      throw new Error(`${flag} tidak boleh dipakai bersama variabel ${envName} yang terisi`);
    return '';
  }
  if (!fromEnv) {
    throw new Error(`Variabel lingkungan ${envName} belum diatur (sandi kosong: pakai ${flag})`);
  }
  return fromEnv;
}

/** Memisahkan argumen menjadi nilai bendera dan bendera sandi kosong; sandi lewat argumen ditolak. */
function readFlags(
  argv: readonly string[],
  known: ReadonlySet<string>,
  emptyKnown: ReadonlySet<string>,
): { values: Map<string, string>; emptyFlags: Set<string> } {
  const values = new Map<string, string>();
  const emptyFlags = new Set<string>();
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] as string;
    const eq = arg.indexOf('=');
    const flag = eq === -1 ? arg : arg.slice(0, eq);
    if (emptyKnown.has(arg)) {
      emptyFlags.add(arg);
      continue;
    }
    if (/pass|pwd|secret/i.test(flag)) {
      throw new Error(
        'Kata sandi tidak boleh lewat argumen; pakai variabel lingkungan SPIKE_ROUTER_PASSWORD / SPIKE_UBNT_PASSWORD / SPIKE_TARGET_PASSWORD',
      );
    }
    if (!flag.startsWith('--')) throw new Error('Argumen posisional tidak dikenal');
    if (!known.has(flag)) throw new Error(`Argumen tidak dikenal: ${flag}`);
    const value = eq === -1 ? argv[++i] : arg.slice(eq + 1);
    if (value === undefined || value.startsWith('--'))
      throw new Error(`Argumen ${flag} butuh nilai`);
    values.set(flag, value);
  }
  return { values, emptyFlags };
}

export function parseRunScriptArgs(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
): RunScriptEnv {
  const { values, emptyFlags } = readFlags(argv, RUN_SCRIPT_FLAGS, RUN_SCRIPT_EMPTY_FLAGS);
  const required = (flag: string): string => {
    const value = values.get(flag);
    if (!value) throw new Error(`Argumen ${flag} wajib`);
    return value;
  };
  const scriptPath = required('--run-script');
  const driver = required('--driver');
  if (driver !== 'mikrotik' && driver !== 'ubiquiti') throw new Error('Nilai --driver tidak valid');
  const host = requireMatch(required('--target'), HOST_PATTERN, '--target');
  const username = requireMatch(required('--target-user'), USER_PATTERN, '--target-user');
  const port = parsePort(values.get('--target-port'), '--target-port');
  const password = resolvePassword(
    env.SPIKE_TARGET_PASSWORD,
    emptyFlags.has('--target-empty-password'),
    'SPIKE_TARGET_PASSWORD',
    '--target-empty-password',
  );
  return {
    scriptPath,
    driver,
    target: { host, ...(port !== undefined ? { port } : {}), username, password },
    extraSecrets: extraSecretsFrom(env),
  };
}

/** Mengurai argumen CLI; kata sandi hanya dibaca dari `env`, tidak pernah dari argumen. */
export function parseArgs(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
): SpikeEnv {
  const { values, emptyFlags } = readFlags(argv, KNOWN_FLAGS, EMPTY_PASSWORD_FLAGS);

  const routerHost = values.get('--router');
  const routerUser = values.get('--router-user');
  if (!routerHost) throw new Error('Argumen --router wajib');
  if (!routerUser) throw new Error('Argumen --router-user wajib');
  const routerPassword = resolvePassword(
    env.SPIKE_ROUTER_PASSWORD,
    emptyFlags.has('--router-empty-password'),
    'SPIKE_ROUTER_PASSWORD',
    '--router-empty-password',
  );

  const routerPort = parsePort(values.get('--router-port'), '--router-port');
  const result: SpikeEnv = {
    router: {
      host: requireMatch(routerHost, HOST_PATTERN, '--router'),
      ...(routerPort !== undefined ? { port: routerPort } : {}),
      username: requireMatch(routerUser, USER_PATTERN, '--router-user'),
      password: routerPassword,
    },
  };

  const ubntHost = values.get('--ubnt');
  if (ubntHost) {
    const ubntUser = values.get('--ubnt-user');
    if (!ubntUser) throw new Error('Argumen --ubnt-user wajib bila --ubnt dipakai');
    const ubntPassword = resolvePassword(
      env.SPIKE_UBNT_PASSWORD,
      emptyFlags.has('--ubnt-empty-password'),
      'SPIKE_UBNT_PASSWORD',
      '--ubnt-empty-password',
    );
    const ubntPort = parsePort(values.get('--ubnt-port'), '--ubnt-port');
    const fromDevice = values.get('--router-from-ubnt');
    result.ubiquiti = {
      host: requireMatch(ubntHost, HOST_PATTERN, '--ubnt'),
      ...(ubntPort !== undefined ? { port: ubntPort } : {}),
      username: requireMatch(ubntUser, USER_PATTERN, '--ubnt-user'),
      password: ubntPassword,
      ...(fromDevice
        ? { routerHostFromDevice: requireMatch(fromDevice, HOST_PATTERN, '--router-from-ubnt') }
        : {}),
    };
  } else if (
    emptyFlags.has('--ubnt-empty-password') ||
    values.has('--ubnt-user') ||
    values.has('--ubnt-port') ||
    values.has('--router-from-ubnt')
  ) {
    throw new Error('Argumen Ubiquiti butuh --ubnt');
  }
  return result;
}

/**
 * Akar `desktop/` dari lokasi berkas skrip: `desktop/spike/*.ts` (sumber) atau
 * `desktop/dist/spike/*.js` (hasil bundel). Laporan ditulis di sana, bukan di direktori kerja,
 * supaya selalu tertangkap `.gitignore` (desktop/spike-report-*.json).
 */
export function desktopRootFrom(scriptPath: string): string {
  const dir = dirname(resolve(scriptPath));
  const parent = dirname(dir);
  return basename(dir) === 'spike' && basename(parent) === 'dist' ? dirname(parent) : parent;
}

function argumentError(error: unknown): never {
  console.error(`Galat argumen: ${messageOf(error)}\n\n${USAGE}`);
  process.exit(2);
}

async function runScriptMain(argv: readonly string[]): Promise<void> {
  let request: RunScriptEnv;
  try {
    request = parseRunScriptArgs(argv, process.env);
  } catch (error) {
    argumentError(error);
  }
  const outcome = await runScript(
    {
      target: request.target,
      driver: request.driver,
      script: readFileSync(request.scriptPath, 'utf8'),
      extraSecrets: request.extraSecrets,
    },
    (line) => console.log(line),
  );
  process.exitCode = outcome.ok ? 0 : 1;
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  if (argv.some((arg) => arg === '--run-script' || arg.startsWith('--run-script='))) {
    await runScriptMain(argv);
    return;
  }
  let env: SpikeEnv;
  try {
    env = parseArgs(argv, process.env);
  } catch (error) {
    argumentError(error);
  }
  console.log('Menjalankan spike; ini dapat memakan satu-dua menit...');
  const report = await runChecks(env);
  const file = join(
    desktopRootFrom(fileURLToPath(import.meta.url)),
    `spike-report-${report.meta.generatedAt.slice(0, 10)}.json`,
  );
  const json = `${JSON.stringify(report, null, 2)}\n`;
  writeFileSync(file, json, 'utf8');
  console.log(json);
  console.log(`Laporan ditulis ke ${file} (tanpa kata sandi).`);
  const verdict = gateVerdict(report);
  console.log(
    verdict.pass
      ? 'GERBANG: cek harness lolos (butir lain gerbang spek 2026-12-05 §7 tetap harus dijalankan).'
      : `GERBANG: TIDAK lolos (${verdict.reasons.join('; ')}). Hentikan; perbarui spek bersama pemilik.`,
  );
}

// Berjalan sebagai CLI hanya bila berkas ini yang dieksekusi (bukan saat diimpor tes).
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch((error) => {
    console.error(`Spike gagal: ${messageOf(error)}`);
    process.exit(1);
  });
}
