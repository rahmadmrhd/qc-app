// Spike sekali-pakai fase 4 (spek bundel 2026-11-28 §5.5-5.8, §7 butir 4, §8): membuktikan dugaan bertanda [Spike]
// di router jump asli (MikroTik RouterOS v7). Dijalankan PEMILIK, bukan otomatis. Panduan: PANDUAN.md.
//
//   bun run --cwd desktop scripts/spike/router-jump-spike.ts -- --router 192.168.88.2 --empty-password --stages A
//
// Tahap A hanya membaca. Tahap B dan C menulis lalu menghapus objek/berkas bernama `qcspike-<runid>`, dengan
// cadangan konfigurasi lebih dulu dan konfirmasi `YA`. Sandi router TIDAK PERNAH ditulis ke layar, laporan,
// argumen proses, atau riwayat.

import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { ArgsError, HELP_TEXT, parseArgs, type SpikeArgs } from './args';
import { Cleanup, installSignalCleanup, type SignalTarget } from './cleanup';
import {
  type Ctx,
  DEFAULT_TIMING,
  type Io,
  makeSshAccess,
  scanLeftovers,
  sleepMs,
  sweepLeftovers,
  sweepRun,
  type Timing,
} from './common';
import { redactText } from './redact';
import { Report, type StepRecord } from './report';
import { RestClient } from './rest';
import { runStageA } from './stage-a';
import { runStageB } from './stage-b';
import { runStageC } from './stage-c';

const DEFAULT_OUT_ROOT = 'D:\\Project\\qc-backup\\spike-fase-4';

export interface RunDeps {
  io: Io;
  env?: NodeJS.ProcessEnv;
  now?: () => Date;
  runId?: string;
  getAdapterMac?: (name: string) => Promise<string | undefined>;
  timing?: Partial<Timing>;
  signalTarget?: SignalTarget;
  exit?: (code: number) => void;
  restTimeoutMs?: number;
}

// Dengan detik: dua run dalam satu menit (mis. tahap A lalu B,C) tidak boleh berbagi folder dan menimpa laporan.
function stamp(date: Date): string {
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`;
}

function sanitizedArgs(args: SpikeArgs): Record<string, unknown> {
  return {
    router: args.router,
    user: args.user,
    tanpaSandi: args.emptyPassword,
    tahap: args.stages,
    adapter: args.adapter ?? null,
    restPort: args.restPort,
    sshPort: args.sshPort,
    bigMb: args.bigMb,
    yes: args.yes,
    cleanupOnly: args.cleanupOnly,
  };
}

/** Kode keluar: 0 selesai, 1 galat argumen/fatal, 2 ada sisa objek uji di router, 3 dibatalkan pengguna. */
export async function runSpike(argv: readonly string[], deps: RunDeps): Promise<number> {
  const { io } = deps;
  let args: SpikeArgs;
  try {
    args = parseArgs(argv);
  } catch (error) {
    if (error instanceof ArgsError) {
      io.err(`Argumen salah: ${error.message}`);
      io.err('Lihat bantuan: --help');
      return 1;
    }
    throw error;
  }
  if (args.help) {
    io.out(HELP_TEXT);
    return 0;
  }

  // Sandi: --empty-password, env (dibaca sekali lalu dibuang), atau prompt tersembunyi.
  const env = deps.env ?? process.env;
  let password = '';
  if (!args.emptyPassword) {
    const fromEnv = env.SPIKE_ROUTER_PASSWORD;
    if (fromEnv !== undefined && fromEnv !== '') {
      password = fromEnv;
      delete env.SPIKE_ROUTER_PASSWORD;
    } else {
      password = await io.promptSecret(`Sandi router untuk pengguna ${args.user}: `);
    }
    if (password === '') {
      io.err('Sandi kosong. Untuk router tanpa sandi pakai --empty-password.');
      return 1;
    }
  } else if (env.SPIKE_ROUTER_PASSWORD !== undefined) {
    delete env.SPIKE_ROUTER_PASSWORD;
  }

  const secrets = password === '' ? [] : [password];
  const log = (message: string): void => io.out(redactText(message, { secrets, maxString: 4000 }));

  const now = (deps.now ?? (() => new Date()))();
  const runId = deps.runId ?? randomBytes(3).toString('hex');
  const outDir = args.out ?? `${DEFAULT_OUT_ROOT}\\hasil-${stamp(now)}`;
  const wantsWrite = args.stages.some((s) => s === 'B' || s === 'C') || args.cleanupOnly;

  const cleanup = new Cleanup();
  const report = new Report({
    isAborted: () => cleanup.isClosed,
    runId,
    startedAt: now.toISOString(),
    args: sanitizedArgs(args),
    outDir,
    redact: { secrets },
    onStep: (record: StepRecord) => {
      const status = record.status ? ` [HTTP ${record.status}]` : '';
      log(
        `  ${record.ok ? 'ok   ' : 'GAGAL'} ${record.stage}: ${record.name}${status} (${record.ms} ms)${record.ok || !record.note ? '' : ` -- ${record.note}`}`,
      );
    },
  });

  report.setFinding(
    'setup-awal',
    'tak terukur',
    'belum diuji: tahap D (urutan setup dari pabrik) tidak ada di skrip ini',
  );
  report.setFinding(
    'persistensi-temp',
    'tak terukur',
    'belum diuji: reboot router dilarang di skrip ini; uji manual terpisah bila perlu',
  );

  const timing: Timing = { ...DEFAULT_TIMING, ...deps.timing };
  const rest = new RestClient({
    host: args.router,
    port: args.restPort,
    user: args.user,
    password,
    timeoutMs: deps.restTimeoutMs,
  });
  const sshTarget = { host: args.router, port: args.sshPort, user: args.user, password };
  const base = {
    args,
    report,
    rest,
    cleanup,
    runId,
    io,
    timing,
    sshTarget,
    getAdapterMac: deps.getAdapterMac,
    sleep: sleepMs,
    log,
  };
  const access = makeSshAccess(() => ctx);
  const ctx: Ctx = { ...base, ...access };

  try {
    mkdirSync(outDir, { recursive: true });
  } catch (error) {
    io.err(
      `Folder hasil tidak bisa dibuat (${outDir}): ${error instanceof Error ? error.message : String(error)}. Pakai --out <folder lain>.`,
    );
    return 1;
  }

  log(`Spike router jump, run id ${runId}, router ${args.router}, hasil di ${outDir}`);

  let confirmed = true;
  if (wantsWrite && !args.yes) {
    confirmed = await io.confirm(
      args.cleanupOnly
        ? `Pembersihan akan MENGHAPUS objek/berkas berawalan "qcspike" di router ${args.router}.\nKetik YA untuk lanjut: `
        : `Tahap ${args.stages.filter((s) => s !== 'A').join('+')} akan MENULIS ke router ${args.router}: menambah objek uji "qcspike-${runId}" (bridge, alamat 10.255.254.1/30, pool, NAT nonaktif, skrip penanda, berkas di /temp), lalu menghapusnya lagi. Tidak mengubah objek yang sudah ada dan tidak me-reboot. Cadangan konfigurasi diambil lebih dulu.\nKetik YA untuk lanjut: `,
    );
  }

  const signals = installSignalCleanup(
    deps.signalTarget ?? process,
    cleanup,
    log,
    deps.exit ?? ((code) => process.exit(code)),
    {
      // 1) putus sesi SSH (unggahan berhenti), 2) tunggu REST terbang, bersihkan, sapu, pindai akhir.
      abort: () => ctx.abortSsh(),
      finish: async () => {
        await rest.whenIdle(12_000);
        const scan = await sweepRun(rest, runId, { includeBackup: true, log });
        if (scan.leftovers.length === 0 && scan.unreadable.length === 0) {
          cleanup.forgive();
          log('Pemeriksaan akhir: router BERSIH dari qcspike* (run ini).');
        } else {
          log('PERINGATAN: masih ada sisa qcspike* di router. Hapus manual (nama persis):');
          for (const l of scan.leftovers) log(`  ${l.manual}`);
        }
      },
      beforeExit: () => {
        report.note(
          'Run dihentikan oleh sinyal (Ctrl+C); hasil tahap yang belum selesai tidak lengkap.',
        );
        report.save();
      },
    },
  );
  let exitCode = 0;
  try {
    if (!confirmed) {
      report.note('Konfirmasi ditolak: tahap B/C dan pembersihan tidak dijalankan.');
      log('Konfirmasi tidak diberikan: tidak ada yang ditulis ke router.');
      exitCode = 3;
      if (args.stages.includes('A') && !args.cleanupOnly) {
        await runStageA(ctx);
        exitCode = 3;
      }
    } else if (args.cleanupOnly) {
      log('Membersihkan sisa objek/berkas qcspike*...');
      const after = await sweepLeftovers(ctx);
      report.setFact('B', 'cleanupOnly', {
        sisa: after.leftovers.map((l) => l.label),
        tidakTerbaca: after.unreadable,
      });
      if (after.leftovers.length > 0 || after.unreadable.length > 0) {
        log('Masih ada sisa atau router tidak terbaca sepenuhnya. Hapus manual:');
        for (const l of after.leftovers) log(`  ${l.manual}`);
        exitCode = 2;
      } else {
        log('BERSIH (tidak ada sisa qcspike*).');
      }
    } else {
      for (const stage of args.stages) {
        log(`== Tahap ${stage} ==`);
        try {
          if (stage === 'A') await runStageA(ctx);
          else if (stage === 'B') await runStageB(ctx);
          else await runStageC(ctx);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          log(`Tahap ${stage} berhenti karena galat tak terduga: ${message}`);
          report.note(`Tahap ${stage} berhenti karena galat tak terduga: ${message}`);
          exitCode = Math.max(exitCode, 1);
        }
        report.save();
      }
    }
  } finally {
    let failures = await cleanup.run();
    ctx.closeSsh();
    if (wantsWrite && confirmed && !args.cleanupOnly) {
      // Sapuan cadangan terakhir (termasuk cadangan di router); bukti bersih dari pemindaian menggugurkan galat SFTP.
      await rest.whenIdle(12_000);
      const swept = await sweepRun(rest, runId, { includeBackup: true, log });
      if (swept.leftovers.length === 0 && swept.unreadable.length === 0) {
        cleanup.forgive();
        failures = failures.filter((f) => f.label.includes('/temp buatan spike'));
      }
    }
    if (failures.length > 0)
      log(
        `Pembersihan akhir: ${failures.length} butir gagal (${failures.map((f) => f.label).join('; ')}).`,
      );
    if (wantsWrite && confirmed && !args.cleanupOnly) {
      const scan = await scanLeftovers(rest);
      if (scan.leftovers.length > 0 || scan.unreadable.length > 0) {
        log('PERINGATAN: masih ada sisa qcspike* di router. Hapus manual (nama persis):');
        for (const l of scan.leftovers) log(`  ${l.manual}`);
        if (scan.unreadable.length > 0) log(`  (tidak terbaca: ${scan.unreadable.join(', ')})`);
        report.note(
          `Sisa di router setelah run: ${scan.leftovers.map((l) => l.label).join('; ') || '(tidak terbaca penuh)'}`,
        );
        exitCode = Math.max(exitCode, 2);
      } else {
        log('Pemeriksaan akhir: router BERSIH dari qcspike*.');
        report.note('Pemeriksaan akhir: router bersih dari qcspike*.');
      }
    }
    report.save();
    signals.uninstall();
    if (await signals.whenDone()) exitCode = 130;
  }
  log(`Selesai. Hasil di: ${outDir}`);
  log('Kirimkan laporan.md, laporan.json, dan folder mentah (subfolder "mentah").');
  log(
    'JANGAN kirim subfolder "backup": cadangan konfigurasi itu untuk pemulihan lokal dan dapat memuat rahasia tertanam. Simpan di komputer ini saja.',
  );
  return exitCode;
}

// ---- IO nyata (hanya dipakai saat dijalankan langsung) ----

function readLine(prompt: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stderr, terminal: false });
    process.stderr.write(prompt);
    rl.once('line', (line) => {
      // resolve lebih dulu: rl.close() memicu 'close' yang akan menyelesaikan dengan teks kosong.
      resolve(line);
      rl.close();
    });
    rl.once('close', () => resolve(''));
  });
}

/** Ketikan tersembunyi (tanpa echo) pada terminal sungguhan; bila stdin bukan terminal, membaca satu baris. */
function readHidden(prompt: string): Promise<string> {
  const stdin = process.stdin;
  if (!stdin.isTTY || typeof stdin.setRawMode !== 'function') return readLine(prompt);
  return new Promise((resolve) => {
    process.stderr.write(prompt);
    let value = '';
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    const onData = (chunk: string): void => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off('data', onData);
          process.stderr.write('\n');
          resolve(value);
          return;
        }
        if (ch === '\u0003') {
          stdin.setRawMode(false);
          process.stderr.write('\n');
          process.exit(130);
        }
        if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1);
        else value += ch;
      }
    };
    stdin.on('data', onData);
  });
}

export function realIo(): Io {
  return {
    out: (message) => console.log(message),
    err: (message) => console.error(message),
    confirm: async (question) => (await readLine(question)).trim() === 'YA',
    promptSecret: readHidden,
  };
}

if (import.meta.main) {
  runSpike(process.argv.slice(2), { io: realIo() }).then(
    (code) => process.exit(code),
    (error: unknown) => {
      console.error(`Galat fatal: ${error instanceof Error ? error.message : String(error)}`);
      process.exit(1);
    },
  );
}
