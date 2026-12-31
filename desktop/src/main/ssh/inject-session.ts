// Eksekutor inject SSH (spek 2026-12-05 §5; perilaku lama: inventaris §3).
//
// Satu sambungan SSH per inject; satu perintah per `exec`, TANPA terminal (pty) dan dengan stdin langsung
// ditutup, berurutan: perintah berikutnya baru dikirim sesudah yang sebelumnya selesai. Tanpa terminal,
// perangkat tidak dapat menahan skrip dengan pertanyaan (mis. ganti sandi atau "continue connecting?").
// Tidak ada jalan cadangan ke terminal interaktif.
//
// Skrip dipecah `prepareInjectScript` sebelum menyambung; skrip yang ditolak tidak pernah dikirim sebagian.
// Hasil tiap baris diputuskan `judgeLine` dan baris gagal menghentikan inject. Kode keluar RouterOS tidak dipercaya,
// jadi tiap perintah Mikrotik diikuti `:put` penanda acak. Teks perangkat hanya masuk progres (tersamar),
// tidak pernah ke hasil akhir. Keluaran tidak didekode ANSI.

import { randomBytes } from 'node:crypto';
import { isPermissionDenied } from '@countrylock/device-info';
import type { Brand } from '@countrylock/script-template';
import {
  formatInjectIssue,
  type InjectCommand,
  type InjectLineIssue,
  isWholeScriptIssue,
  prepareInjectScript,
} from '@shared/countrylock-inject-lines';
import { Client, type ClientChannel } from 'ssh2';
import { isMarkerLine, judgeLine, type LineEnd } from './exec-outcome';
import { answerLoginPrompts, LOGIN_PROMPT_MESSAGE } from './login-prompt';
import { StreamMasker } from './stream-mask';

export type InjectStage =
  | 'connecting'
  | 'sending'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface InjectProgress {
  stage: InjectStage;
  message: string;
}

export interface InjectOptions {
  host: string;
  /** Bawaan 22. */
  port?: number;
  username: string;
  password: string;
  /** Skrip yang SUDAH dirender. */
  script: string;
  /** Cara inject menurut profil Merk. */
  driver: Brand;
  /**
   * Nilai rahasia tambahan yang disamarkan di progres. Pemanggil WAJIB meneruskan `plan.secrets` dari
   * `planInject` (countrylock): memuat kata sandi target/server beserta semua bentuk sisipannya di skrip
   * (escape Mikrotik/Ubiquiti, kutip tunggal), karena baris yang ditampilkan memuat bentuk TERESCAPE yang
   * tidak cocok dengan sandi mentah. Sandi sambungan (`password`) selalu ikut disamarkan otomatis.
   */
  secrets?: readonly string[];
  /** `closeGraceMs`: tenggang menunggu kanal ditutup sesudah hasil baris diketahui (bawaan `SETTLED_CLOSE_GRACE_MS`). */
  timeouts?: Partial<{
    connectMs: number;
    perLineMs: number;
    overallMs: number;
    closeGraceMs: number;
  }>;
  /**
   * Keepalive SSH: perangkat yang diam tanpa menutup sambungan dinyatakan putus. Bawaan: Ubiquiti 5000 ms x 3;
   * Mikrotik tanpa keepalive (spek §5.4).
   */
  keepalive?: { intervalMs: number; countMax: number };
  onProgress(p: InjectProgress): void;
  /** Dipanggil tepat sebelum tiap perintah dikirim (`lineIndex` = urutan perintah, mulai 0). */
  onLineSent?(lineIndex: number): void;
  /** Pengamat (harness gerbang): tanpa teks perangkat, aman dilog. */
  onLineResult?(r: {
    index: number;
    sourceLine: number;
    end: LineEnd;
    markerSeen: boolean;
    elapsedMs: number;
  }): void;
  signal?: AbortSignal;
}

export type InjectReason =
  | 'completed'
  | 'dropped-after-output'
  | 'timeout'
  | 'dropped'
  | 'auth'
  | 'connect'
  | 'cancelled'
  | 'error'
  | 'line-failed'
  | 'script-rejected'
  /** Perangkat meminta isian login yang sengaja tidak dijawab (mis. sandi baru). */
  | 'login-prompt';

export interface InjectOutcome {
  ok: boolean;
  /** Kanal baris pertama ditolak: skrip pasti belum menyentuh perangkat. */
  untouched?: true;
  reason: InjectReason;
  /** Baris skrip sumber terkait (gagal, putus, batas waktu, ditolak, atau putus-sukses). */
  line?: number;
}

/**
 * Sesudah hasil baris diketahui (kode keluar diterima, atau penanda Mikrotik terlihat) kanal hanya diberi waktu
 * sebentar untuk menyerahkan sisa keluaran dan menutup diri; perangkat yang tak menutupnya tidak boleh membuat
 * baris menunggu sampai batas per baris, apalagi menghabiskan batas total.
 */
const SETTLED_CLOSE_GRACE_MS = 2_000;
const DEFAULT_TIMEOUTS = {
  connectMs: 10_000,
  perLineMs: 120_000,
  overallMs: 300_000,
  closeGraceMs: SETTLED_CLOSE_GRACE_MS,
};
/**
 * Keepalive hanya untuk Ubiquiti. RouterOS tidak pernah membalasnya, juga saat diam (uji perangkat 2026-12-05),
 * sehingga memasangnya memutus sambungan sehat sesudah sekitar 20 dtk; di sana yang membatasi adalah batas waktu.
 */
const UBIQUITI_KEEPALIVE = { intervalMs: 5_000, countMax: 3 };
/** Selang periksa (inventaris §3.2); peristiwa membangunkan loop lebih cepat. */
const POLL_MS = 100;
/** Sesudah sambungan tertutup: tunggu singkat agar kanal sempat menyerahkan sisa keluarannya. */
const CHANNEL_CLOSE_GRACE_MS = 500;
/** Baris stdout yang lebih panjang dari ini bukan penanda dan tidak disimpan. */
const MARKER_LINE_MAX = 4096;

/** Ganti tiap kemunculan rahasia dengan `****` (yang terpanjang lebih dahulu; rahasia kosong diabaikan). */
export function maskSecrets(text: string, secrets: readonly string[]): string {
  const ordered = [...new Set(secrets.filter((s) => s.length > 0))].sort(
    (a, b) => b.length - a.length,
  );
  let out = text;
  for (const secret of ordered) out = out.split(secret).join('****');
  return out;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Memanggil pengamat milik pemanggil; galatnya tidak boleh menjatuhkan sesi. */
function observe(call: () => void): void {
  try {
    call();
  } catch {
    // Diabaikan.
  }
}

/** Mencari baris stdout MENTAH yang sama dengan penanda (penyamaran tidak ikut menentukan hasil). */
function markerWatcher(token: string) {
  let partial = '';
  let tooLong = false;
  let seen = false;
  const endLine = (): void => {
    if (!tooLong && isMarkerLine(partial, token)) seen = true;
    partial = '';
    tooLong = false;
  };
  return {
    push(text: string): void {
      text.split(/[\r\n]/).forEach((part, index) => {
        if (index > 0) endLine();
        if (tooLong) return;
        partial += part;
        if (partial.length > MARKER_LINE_MAX) {
          tooLong = true;
          partial = '';
        }
      });
    },
    /** Baris penanda utuh sudah terlihat. */
    get seen(): boolean {
      return seen;
    },
    /** Kanal selesai: sisa tanpa akhir baris juga satu baris. */
    finish(): boolean {
      endLine();
      return seen;
    },
  };
}

/** Satu aliran keluaran (stdout atau stderr) satu `exec`: disamarkan lalu diteruskan per baris. */
function outputRelay(secrets: readonly string[], forward: (line: string) => void) {
  const decoder = new TextDecoder('utf-8');
  const masker = new StreamMasker(secrets);
  const send = (lines: readonly string[]): void => {
    for (const line of lines) forward(line);
  };
  return {
    push(chunk: Buffer): string {
      const text = decoder.decode(chunk, { stream: true });
      send(masker.push(text));
      return text;
    },
    /**
     * `complete`: perintah selesai sendiri, jadi sisa tanpa akhir baris adalah baris utuh. Bila
     * terpotong, sisa itu dibuang: dapat berupa awalan sandi yang belum dapat dikenali.
     */
    end(complete: boolean): void {
      if (complete) send(masker.push('\n'));
      send(masker.flush());
    },
  };
}

/** Keluaran mentah baris reboot target untuk penilai; yang terlalu panjang dianggap bukan bentuk yang dikenali. */
function rawOutput() {
  let out = '';
  let err = '';
  let tooLong = false;
  const add = (current: string, text: string): string => {
    if (tooLong || out.length + err.length + text.length > MARKER_LINE_MAX) {
      tooLong = true;
      return '';
    }
    return current + text;
  };
  return {
    stdout(text: string): void {
      out = add(out, text);
    },
    stderr(text: string): void {
      err = add(err, text);
    },
    value: (): string => (tooLong ? '' : `${out}\n${err}`),
  };
}

/** Keadaan satu `exec`. */
interface Exec {
  /** Terisi = perangkat menerima perintahnya: baris itu benar-benar berjalan. */
  channel: ClientChannel | null;
  refused: Error | null;
  exit: LineEnd | null;
  closed: boolean;
  /** Baris sudah diputuskan: peristiwa yang datang belakangan diabaikan. */
  done: boolean;
}

type LineRun =
  | 'cancelled'
  /** Sambungan sudah tertutup saat `exec` dipanggil: perintahnya tidak terkirim. */
  | 'unsent'
  /** `exec` ditolak selagi sambungan hidup. */
  | { refused: string; unopened: boolean }
  | { end: LineEnd; accepted: boolean; markerSeen: boolean; rebootOutput: string | undefined };

/**
 * Seperti `runInject`, tetapi mengembalikan juga alasan hasil dan baris terkait.
 *
 * Selalu selesai dalam waktu terbatas: mesin Multi menahan slot inject sampai promise ini selesai (keputusan pemilik
 * 2026-12-03). Setiap tahap yang menunggu perangkat harus lewat `waitUntil` (batas waktu DAN pembatalan).
 */
export async function runInjectDetailed(opts: InjectOptions): Promise<InjectOutcome> {
  const limits = { ...DEFAULT_TIMEOUTS, ...opts.timeouts };
  const keepalive = opts.keepalive ?? (opts.driver === 'ubiquiti' ? UBIQUITI_KEEPALIVE : null);
  const secrets = [opts.password, ...(opts.secrets ?? [])];

  // `premasked`: pesan sudah melewati StreamMasker (jangan disamarkan ulang).
  const emit = (stage: InjectStage, message: string, premasked = false): void => {
    observe(() =>
      opts.onProgress({ stage, message: premasked ? message : maskSecrets(message, secrets) }),
    );
  };
  const finish = (
    ok: boolean,
    reason: InjectReason,
    stage: InjectStage,
    message: string,
    line?: number,
  ): InjectOutcome => {
    emit(stage, message);
    return { ok, reason, ...(line === undefined ? {} : { line }) };
  };
  const cancelledOutcome = () => finish(false, 'cancelled', 'cancelled', 'Dibatalkan.');

  // 0. Skrip diperiksa utuh sebelum menyambung: perangkat tidak boleh berhenti setengah jalan.
  const prepared = prepareInjectScript(opts.script, opts.driver);
  if (!prepared.ok) {
    const issue = prepared.issues[0] as InjectLineIssue;
    // Temuan tentang seluruh skrip (mis. tanpa perintah) tidak menunjuk baris mana pun.
    const line = isWholeScriptIssue(issue) ? undefined : issue.line;
    return finish(false, 'script-rejected', 'failed', formatInjectIssue(issue), line);
  }

  // Keadaan bersama untuk pendengar peristiwa dan loop utama.
  let cancelled = false;
  let connected = false;
  let closed = false;
  let keepaliveDead = false;
  let lastError = null as (Error & { level?: string }) | null;
  let wake: (() => void) | null = null;
  const nudge = (): void => {
    const fn = wake;
    wake = null;
    fn?.();
  };
  const markClosed = (): void => {
    closed = true;
    nudge();
  };

  const client = new Client();
  // Pendengar 'error' wajib ada sepanjang hidup klien; tanpa itu galat soket menjatuhkan proses.
  client.on('error', (error: Error & { level?: string }) => {
    lastError = error;
    // Sesudah tersambung, `client-timeout` hanya datang dari keepalive; sebelumnya batas jabat tangan.
    if (connected && error.level === 'client-timeout') keepaliveDead = true;
    markClosed();
  });
  client.on('close', markClosed);
  client.on('end', markClosed);
  client.on('ready', () => {
    connected = true;
    nudge();
  });
  // Perangkat tertentu hanya menawarkan keyboard-interactive; hanya pertanyaan sandi biasa yang dijawab.
  let loginRefused = false;
  answerLoginPrompts(client, opts.password, () => {
    loginRefused = true;
    nudge();
  });

  // Pembatalan hanya menyalakan bendera (tidak pernah dilempar atau diteruskan ke promise lain),
  // supaya tidak ada pengecualian yang lolos ke luar (inventaris §3.4).
  const onAbort = (): void => {
    cancelled = true;
    nudge();
  };
  if (opts.signal?.aborted) cancelled = true;
  else opts.signal?.addEventListener('abort', onAbort, { once: true });

  type Wait = 'ok' | 'timeout' | 'cancelled';
  const waitUntil = async (condition: () => boolean, deadline: number): Promise<Wait> => {
    for (;;) {
      if (cancelled) return 'cancelled';
      if (condition()) return 'ok';
      const remaining = deadline - Date.now();
      if (remaining <= 0) return 'timeout';
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, Math.min(POLL_MS, remaining));
        wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      wake = null;
    }
  };
  const nextTurn = () => new Promise<void>((resolve) => setImmediate(resolve));

  /** Mengirim satu perintah lewat `exec` dan menunggu bagaimana ia berakhir. */
  const runLine = async (command: InjectCommand, deadline: number): Promise<LineRun> => {
    const token =
      opts.driver === 'mikrotik' ? `__QC_INJECT_${randomBytes(4).toString('hex')}__` : null;
    const text = token === null ? command.send : `${command.send}; :put "${token}"`;
    const marker = token === null ? null : markerWatcher(token);
    const forward = (raw: string): void => {
      let line = raw.trim();
      if (token !== null) {
        if (isMarkerLine(line, token)) return;
        // Perangkat dapat menggemakan perintah di dalam pesan galat: penandanya tidak ditampilkan.
        line = line.replaceAll(`; :put "${token}"`, '').replaceAll(token, '').trim();
      }
      if (line !== '') emit('running', line, true);
    };
    const stdout = outputRelay(secrets, forward);
    const stderr = outputRelay(secrets, forward);
    const raw = command.rebootTarget ? rawOutput() : null;
    const exec: Exec = { channel: null, refused: null, exit: null, closed: false, done: false };

    const onChannel = (error: Error | undefined, channel: ClientChannel): void => {
      if (exec.done) {
        // Dibalas sesudah baris ditinggalkan.
        if (!error) channel.close();
        return;
      }
      if (error) {
        exec.refused = error;
        nudge();
        return;
      }
      exec.channel = channel;
      const closeChannel = (): void => {
        exec.closed = true;
        nudge();
      };
      channel.on('data', (chunk: Buffer) => {
        if (exec.done) return;
        // Selalu diteruskan ke progres; penanda (Mikrotik) dicari pada teks mentahnya.
        const text = stdout.push(chunk);
        marker?.push(text);
        raw?.stdout(text);
      });
      channel.stderr.on('data', (chunk: Buffer) => {
        if (exec.done) return;
        const text = stderr.push(chunk);
        raw?.stderr(text);
      });
      channel.on('exit', (code: number | null, signal?: string) => {
        exec.exit = { kind: 'exit', code: code ?? null, signal: signal ?? null };
        nudge();
      });
      channel.on('close', closeChannel);
      channel.on('error', (channelError: Error) => {
        lastError ??= channelError;
        closeChannel();
      });
      channel.stderr.on('error', () => {});
      // Masukan ditutup: perintah yang bertanya langsung mendapat akhir berkas, bukan menggantung.
      channel.end();
    };

    /** Baris selesai atau ditinggalkan: keluaran yang tertahan dikeluarkan, sisanya diabaikan. */
    const leave = (complete: boolean): void => {
      exec.done = true;
      stdout.end(complete);
      stderr.end(complete);
      if (exec.channel !== null && !exec.closed) observe(() => exec.channel?.close());
    };
    const cancel = (): LineRun => {
      leave(false);
      return 'cancelled';
    };

    try {
      // Tanpa opsi: tanpa pty.
      client.exec(text, onChannel);
    } catch {
      // `Not connected`.
      return 'unsent';
    }

    const ended = (): boolean => exec.closed || exec.refused !== null || closed;
    // Hasil sudah diketahui: kode keluar diterima, atau penanda terlihat (`:put` itu hanya jalan sesudah
    // perintahnya berhasil, jadi tak ada galat yang dapat menyusulnya).
    const settled = (): boolean => exec.exit !== null || marker?.seen === true;
    const waited = await waitUntil(() => ended() || settled(), deadline);
    if (waited === 'cancelled') return cancel();
    if (!ended() && settled()) {
      const grace = Math.min(deadline, Date.now() + limits.closeGraceMs);
      if ((await waitUntil(ended, grace)) === 'cancelled') return cancel();
    }
    if (exec.refused !== null && !closed) {
      await nextTurn();
      if (!closed) {
        // `reason` numerik = CHANNEL_OPEN_FAILURE dari perangkat: kanalnya tak pernah terbuka, perintah pasti tak jalan.
        const unopened = typeof (exec.refused as { reason?: unknown }).reason === 'number';
        return { refused: exec.refused.message, unopened };
      }
    }
    // Sambungan tertutup: kanal masih akan menyerahkan sisa keluarannya.
    if (closed && exec.channel !== null) {
      const drained = await waitUntil(() => exec.closed, Date.now() + CHANNEL_CLOSE_GRACE_MS);
      if (drained === 'cancelled') return cancel();
    }
    await nextTurn();

    // Kode keluar yang sudah diterima tetap berlaku, apa pun yang terjadi sesudahnya.
    const end: LineEnd =
      exec.exit ??
      (keepaliveDead
        ? { kind: 'keepalive-dead' }
        : closed || exec.closed
          ? { kind: 'closed' }
          : { kind: 'timeout' });
    leave(exec.exit !== null && exec.closed);
    return {
      end,
      accepted: exec.channel !== null,
      markerSeen: marker?.finish() ?? false,
      rebootOutput: raw?.value(),
    };
  };

  /** Sesi dibatalkan atau perangkat berhenti menjawab: sambungan diputus paksa, tanpa menunggu perangkat. */
  let abandoned = false;
  const errorDetail = (): string => (lastError ? ` (${lastError.message})` : '');
  const droppedOutcome = (line: number): InjectOutcome => {
    abandoned = true;
    return finish(
      false,
      'dropped',
      'failed',
      `Gagal: koneksi terputus pada baris ${line}, sebelum skrip selesai${errorDetail()}.`,
      line,
    );
  };
  // Gagal di antara dua perintah: hasilnya tanpa nomor baris, dan pesannya hanya menyebut baris yang sudah berjalan.
  const droppedBetween = (done: number | undefined): InjectOutcome => {
    abandoned = true;
    const where =
      done === undefined
        ? 'sebelum perintah pertama dikirim'
        : `sesudah baris ${done} selesai, sebelum perintah berikutnya dikirim`;
    return finish(false, 'dropped', 'failed', `Gagal: koneksi terputus ${where}${errorDetail()}.`);
  };
  const outOfTime = (done: number | undefined): InjectOutcome => {
    abandoned = true;
    const where =
      done === undefined
        ? 'sebelum perintah pertama dikirim'
        : `sesudah baris ${done} selesai; perintah berikutnya tidak dikirim`;
    return finish(false, 'timeout', 'failed', `Gagal: batas waktu total habis ${where}.`);
  };
  const timeoutOutcome = (line: number): InjectOutcome => {
    abandoned = true;
    return finish(
      false,
      'timeout',
      'failed',
      `Gagal: timeout menunggu penyelesaian baris ${line}.`,
      line,
    );
  };

  try {
    if (cancelled) return cancelledOutcome();

    // 1. Menghubungkan. Host key diterima otomatis (jaringan lokal; spek §6.3), jadi tanpa hostVerifier.
    emit('connecting', `Menghubungkan ke ${opts.host}...`);
    client.connect({
      host: opts.host,
      port: opts.port ?? 22,
      username: opts.username,
      password: opts.password,
      tryKeyboard: true,
      readyTimeout: limits.connectMs,
      ...(keepalive === null
        ? {}
        : { keepaliveInterval: keepalive.intervalMs, keepaliveCountMax: keepalive.countMax }),
    });
    const connectWait = await waitUntil(
      () => connected || closed || loginRefused,
      Date.now() + limits.connectMs + 1_000,
    );
    if (connectWait === 'cancelled') return cancelledOutcome();
    // Sambungan diputus paksa di `finally`, tanpa menjawab.
    if (loginRefused) {
      return finish(false, 'login-prompt', 'failed', `Gagal: ${LOGIN_PROMPT_MESSAGE}.`);
    }
    if (connectWait === 'timeout') {
      return finish(false, 'connect', 'failed', 'Gagal: timeout menghubungkan ke perangkat.');
    }
    if (!connected) {
      // Alasan `auth` hanya ditentukan di tahap ini: sesudahnya "Permission denied" berasal dari perintah.
      const auth =
        lastError?.level === 'client-authentication' ||
        isPermissionDenied(lastError?.message ?? '');
      return finish(
        false,
        auth ? 'auth' : 'connect',
        'failed',
        auth
          ? 'Gagal: Permission denied!!!'
          : lastError
            ? `Gagal: ${lastError.message}`
            : 'Gagal: tidak dapat terhubung ke perangkat.',
      );
    }

    emit('sending', 'Mengirim script...');

    // 2. Satu `exec` per perintah.
    const overallDeadline = Date.now() + limits.overallMs;
    let completedLine: number | undefined;
    for (const [index, command] of prepared.commands.entries()) {
      const line = command.sourceLine;
      if (cancelled) return cancelledOutcome();
      if (closed) return droppedBetween(completedLine);
      if (Date.now() >= overallDeadline) return outOfTime(completedLine);

      emit('running', `> ${command.display}`);
      observe(() => opts.onLineSent?.(index));
      const sentAt = Date.now();
      const run = await runLine(command, Math.min(sentAt + limits.perLineMs, overallDeadline));
      if (run === 'cancelled') return cancelledOutcome();
      if (run === 'unsent') return droppedBetween(completedLine);
      if ('refused' in run) {
        const outcome = finish(
          false,
          'error',
          'failed',
          `Gagal: perangkat menolak menjalankan baris ${line} (${run.refused}).`,
          line,
        );
        return index === 0 && run.unopened ? { ...outcome, untouched: true } : outcome;
      }
      const { end, accepted, markerSeen, rebootOutput } = run;
      observe(() =>
        opts.onLineResult?.({
          index,
          sourceLine: line,
          end,
          markerSeen,
          elapsedMs: Date.now() - sentAt,
        }),
      );

      const verdict = judgeLine({
        driver: opts.driver,
        end,
        markerSeen,
        ...(rebootOutput === undefined ? {} : { rebootOutput }),
      });
      if (verdict === 'ok') {
        if (rebootOutput !== undefined && !markerSeen) {
          emit(
            'running',
            `Target memutus sambungan karena reboot; baris ${line} dianggap berhasil.`,
          );
        }
        completedLine = line;
        continue;
      }
      if (verdict === 'timeout') return timeoutOutcome(line);
      if (verdict === 'failed') {
        return finish(
          false,
          'line-failed',
          'failed',
          `Gagal: perangkat gagal menjalankan baris ${line}.`,
          line,
        );
      }
      // Putus: sukses hanya bila terjadi selagi perintah terakhir berjalan (reboot atau fwupdate).
      if (!accepted || index !== prepared.commands.length - 1) return droppedOutcome(line);
      abandoned = true;
      return finish(
        true,
        'dropped-after-output',
        'completed',
        'Selesai (koneksi terputus saat baris terakhir berjalan - kemungkinan perangkat reboot).',
        line,
      );
    }

    return finish(true, 'completed', 'completed', 'Selesai.');
  } catch (error) {
    // Pembatalan tidak pernah sampai di sini sebagai pengecualian; ini hanya galat tak terduga.
    abandoned = true;
    return finish(false, 'error', 'failed', `Gagal: ${errorMessage(error)}`);
  } finally {
    opts.signal?.removeEventListener('abort', onAbort);
    observe(() => {
      if (connected && !cancelled && !abandoned) client.end();
      else client.destroy();
    });
  }
}

/** Mengembalikan true bila skrip dianggap sukses; tidak pernah melempar (termasuk saat dibatalkan). */
export async function runInject(opts: InjectOptions): Promise<boolean> {
  return (await runInjectDetailed(opts)).ok;
}
