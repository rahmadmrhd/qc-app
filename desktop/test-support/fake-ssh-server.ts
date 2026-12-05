// Server SSH palsu untuk tes (bukan produk): meniru cukup banyak perilaku `exec` dan shell
// interaktif BusyBox/dropbear dan RouterOS agar eksekutor inject dan harness spike dapat dites tanpa
// perangkat nyata. Perilaku `exec` mengikuti uji perangkat nyata (spek 2026-12-05 §3); asumsi tiruan
// lain dapat meleset dari perangkat sungguhan, dan spike di perangkat nyata yang menentukan.

import { generateKeyPairSync } from 'node:crypto';
import { Server, type ServerChannel, type SFTPWrapper, utils } from 'ssh2';
import { runBusybox } from './fake-busybox';

export type FakeShell = 'busybox' | 'routeros';
export type FakeHostKeyType = 'rsa' | 'ed25519';

export interface FakeExecResult {
  stdout?: string;
  stderr?: string;
  /** Bawaan 0. `null` = kirim exit bersinyal (`signal` wajib) atau, dengan `end: 'no-exit'`, tanpa exit. */
  code?: number | null;
  signal?: string;
  delayMs?: number;
  /** `normal` (exit lalu tutup), `no-exit` (tutup kanal tanpa exit), `drop` (putuskan sambungan), `hang` (tidak pernah selesai). */
  end?: 'normal' | 'no-exit' | 'drop' | 'hang';
  /** Tahan keluaran sampai klien menutup stdin (EOF). */
  waitStdinEof?: boolean;
}

export interface FakeSshServerOptions {
  username: string;
  password: string;
  shell: FakeShell;
  /** Dipanggil untuk tiap baris masukan yang DITERIMA (termasuk baris penanda), saat diterima. */
  onLine?(line: string): void;
  /**
   * Putuskan koneksi tepat setelah baris skrip ke-N diterima (baris penanda tidak dihitung;
   * echo baris itu sudah terkirim). 0 = putus segera setelah shell dibuka, tanpa keluaran apa pun.
   */
  dropAfterLine?: number;
  /** Jenis kunci host (bawaan 'rsa'). */
  hostKeyType?: FakeHostKeyType;
  /** RouterOS: keluaran `/system device-mode print` dan apakah `/import` diblokir (spike T9). */
  deviceMode?: { mode: string; importBlocked?: boolean };
  /** Perintah exec-channel (kunci = teks perintah persis) -> keluaran; didahulukan dari bawaan. */
  execMap?: Record<string, string>;
  /** Hasil buatan untuk satu `exec`; didahulukan dari `execMap` dan emulasi bawaan. */
  exec?(command: string): FakeExecResult | undefined;
  /** Dipanggil untuk tiap perintah exec-channel yang diterima. */
  onExec?(command: string): void;
  /** Seperti `onExec`, beserta apakah sesi itu meminta terminal (pty). */
  onExecRequest?(info: { command: string; ptyRequested: boolean }): void;
  /** Simulasi konsol yang menggambar ulang ketikan: echo tiap baris tampil dua kali. */
  echoTwice?: boolean;
  /** Teks yang dikirim segera setelah shell dibuka (banner/prompt; perangkat nyata selalu punya). */
  banner?: string;
  /** Tunda pembukaan shell (ms): perangkat yang lambat menyiapkan pty/banner. */
  shellOpenDelayMs?: number;
  /** Permintaan shell tak pernah dibalas (diterima pun ditolak pun tidak): perangkat yang macet. */
  ignoreShell?: boolean;
  /** Dipanggil saat permintaan shell tiba. */
  onShellRequest?(): void;
  /**
   * Bungkus echo baris SKRIP (bukan penanda) dengan `\r\n` tiap N karakter, seperti terminal lebar
   * terbatas; menguji penyamaran sandi yang terbelah baris.
   */
  wrapEchoAt?: number;
  /**
   * Kirim echo baris SKRIP dalam potongan N karakter dengan jeda antar potongan (tiap potongan
   * tiba sebagai peristiwa data terpisah); menguji penyamaran sandi yang terbelah antar potongan.
   */
  echoChunkSize?: number;
  /** BusyBox: sumber berkas untuk `scp <u>@<h>:<jauh> <lokal>`; undefined = berkas tak ada. */
  scpSource?(remotePath: string): Buffer | undefined;
}

export interface FakeSshServer {
  port: number;
  /** Blob kunci publik host (format kawat SSH) dalam base64, seperti isi known_hosts. */
  hostKeyBase64: string;
  /** Berkas yang diunggah lewat SFTP (kunci = jalur SFTP, mis. `/temp/x.rsc`). */
  files: Map<string, Buffer>;
  /** Berkas lokal shell BusyBox hasil `scp` (kunci = jalur lokal). */
  localFiles: Map<string, Buffer>;
  /** Jumlah sambungan klien yang masih terbuka. */
  openConnections(): number;
  /** Jumlah permintaan pty di sesi mana pun. */
  ptyRequests(): number;
  /** Memutus semua sambungan klien dari sisi server. */
  dropConnections(): void;
  close(): Promise<void>;
}

interface HostKey {
  pem: string;
  base64: string;
}

// Kunci dibangkitkan saat tes berjalan (tidak ada kunci di repo) dan dipakai ulang per proses.
const hostKeys = new Map<FakeHostKeyType, HostKey>();

function hostKeyFor(type: FakeHostKeyType): HostKey {
  const cached = hostKeys.get(type);
  if (cached) return cached;
  const pem =
    type === 'rsa'
      ? generateKeyPairSync('rsa', {
          modulusLength: 2048,
          privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
          publicKeyEncoding: { type: 'spki', format: 'pem' },
        }).privateKey
      : // ssh2 hanya membaca ed25519 berformat OpenSSH, yang tak dapat diekspor oleh node:crypto.
        utils.generateKeyPairSync('ed25519').private;
  const parsed = utils.parseKey(pem);
  if (parsed instanceof Error) throw parsed;
  const key = (Array.isArray(parsed) ? parsed[0] : parsed) as { getPublicSSH(): Buffer };
  const entry = { pem, base64: key.getPublicSSH().toString('base64') };
  hostKeys.set(type, entry);
  return entry;
}

const SENTINEL_LINE = /^(echo|:put) __QC_INJECT_[0-9a-f]{8}__$/;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface ExecContext {
  shell: FakeShell;
  localFiles: Map<string, Buffer>;
  scpSource: FakeSshServerOptions['scpSource'];
}

/** Eksekusi satu baris pada shell tiruan; mengembalikan keluaran (tanpa echo ketikan). */
async function execute(ctx: ExecContext, line: string): Promise<string> {
  // `sleep <ms>`: perintah lama yang menahan shell; tipikal `scp`/`fwupdate` pada perangkat nyata.
  const sleep = /^sleep (\d+)$/.exec(line);
  if (sleep) {
    await delay(Number(sleep[1]));
    return '';
  }
  // RouterOS: `:delay 2s` / `:delay 500ms` menahan skrip (sintaks perangkat nyata).
  const routerDelay = ctx.shell === 'routeros' ? /^:delay (\d+)(ms|s)?$/.exec(line) : null;
  if (routerDelay) {
    await delay(Number(routerDelay[1]) * (routerDelay[2] === 'ms' ? 1 : 1000));
    return '';
  }
  if (ctx.shell === 'busybox') {
    const echo = /^echo (.*)$/.exec(line);
    if (echo) return `${echo[1]}\r\n`;
    const scp = /^scp \S+@\S+:(\S+) (\S+)$/.exec(line);
    if (scp) {
      const data = ctx.scpSource?.(scp[1] as string);
      if (!data) return `scp: ${scp[1]}: No such file or directory\r\n`;
      ctx.localFiles.set(scp[2] as string, data);
      return '';
    }
    const wc = /^wc -c < (\S+)$/.exec(line);
    if (wc) {
      const data = ctx.localFiles.get(wc[1] as string);
      return data ? `${data.length}\r\n` : `sh: can't open '${wc[1]}'\r\n`;
    }
    const rm = /^rm -f (\S+)$/.exec(line);
    if (rm) ctx.localFiles.delete(rm[1] as string);
    return '';
  }
  const put = /^:put (.*)$/.exec(line);
  if (put) return `${put[1]}\r\n`;
  if (line.startsWith(':') || line.startsWith('/')) return '';
  const word = line.split(/\s+/)[0] ?? '';
  return `bad command name ${word} (line 1 column 1)\r\n`;
}

/** Perintah satu-kali (exec-channel) RouterOS yang dipakai harness spike. */
function execRouterOs(
  opts: FakeSshServerOptions,
  files: Map<string, Buffer>,
  command: string,
): string {
  if (command === '/system device-mode print') {
    return opts.deviceMode
      ? `  mode: ${opts.deviceMode.mode}\r\n`
      : 'bad command name device-mode (line 1 column 9)\r\n';
  }
  const imported = /^\/import file-name=(\S+)$/.exec(command);
  if (imported) {
    if (opts.deviceMode?.importBlocked) {
      return 'failure: import is not allowed by device-mode\r\n';
    }
    return files.has(`/${imported[1]}`)
      ? 'Script file loaded and executed successfully\r\n'
      : 'failure: no such file\r\n';
  }
  return `bad command name ${command.split(/\s+/)[0] ?? ''} (line 1 column 1)\r\n`;
}

const MARKED_COMMAND = /^([\s\S]*); :put "(__QC_INJECT_[0-9a-f]{8}__)"$/;
const ROUTER_ERROR =
  /^(bad command name|syntax error|expected end of command|failure:|no such item)/;

/** Keluaran satu perintah RouterOS pada `exec` baru (tanpa variabel dari `exec` sebelumnya). */
async function routerOsLine(ctx: ExecContext, line: string): Promise<string> {
  const put = /^:put (.*)$/.exec(line);
  if (!put) return execute(ctx, line);
  const value = put[1] as string;
  if (/^\$\w+$/.test(value)) return '\r\n';
  return `${/^"(.*)"$/.exec(value)?.[1] ?? value}\r\n`;
}

/**
 * Emulasi bawaan `exec` RouterOS (spek 2026-12-05 §3.1): kode keluar selalu 0 dan galat hanya berupa
 * teks. Pada `<perintah>; :put "<penanda>"`, penanda tampil hanya bila perintahnya berhasil.
 */
async function routerOsExec(
  ctx: ExecContext,
  opts: FakeSshServerOptions,
  files: Map<string, Buffer>,
  command: string,
): Promise<FakeExecResult> {
  const marked = MARKED_COMMAND.exec(command);
  if (!marked) return { stdout: execRouterOs(opts, files, command) };
  const output = await routerOsLine(ctx, marked[1] as string);
  return { stdout: ROUTER_ERROR.test(output) ? output : `${output}${marked[2]}\r\n` };
}

/** Menyampaikan hasil `exec` ke klien menurut `result.end`. */
async function serveExec(
  stream: ServerChannel,
  result: FakeExecResult,
  stdinClosed: Promise<void>,
  hangUp: () => void,
): Promise<void> {
  if (result.waitStdinEof) await stdinClosed;
  // Tanpa menahan proses tes: perintah lama boleh ditinggalkan saat sambungan sudah putus.
  if (result.delayMs) await new Promise((resolve) => setTimeout(resolve, result.delayMs).unref());
  if (result.stdout) stream.write(result.stdout);
  if (result.stderr) stream.stderr.write(result.stderr);
  const end = result.end ?? 'normal';
  if (end === 'hang') return;
  if (end === 'drop') {
    hangUp();
    return;
  }
  if (end === 'normal') {
    if (result.signal) stream.exit(result.signal);
    else if (result.code !== null) stream.exit(result.code ?? 0);
  }
  stream.end();
}

/** SFTP dalam memori: cukup untuk put (open/write/close), rename, stat, dan hapus. */
function serveSftp(sftp: SFTPWrapper, files: Map<string, Buffer>): void {
  const { OPEN_MODE, STATUS_CODE } = utils.sftp;
  const handles = new Map<string, string>();
  let counter = 0;
  const attrsOf = (data: Buffer) => ({
    mode: 0o100644,
    uid: 0,
    gid: 0,
    size: data.length,
    atime: 0,
    mtime: 0,
  });

  sftp.on('OPEN', (reqid, filename, flags) => {
    if ((flags & OPEN_MODE.WRITE) !== 0) {
      if ((flags & OPEN_MODE.TRUNC) !== 0 || !files.has(filename)) {
        files.set(filename, Buffer.alloc(0));
      }
    } else if (!files.has(filename)) {
      sftp.status(reqid, STATUS_CODE.NO_SUCH_FILE);
      return;
    }
    counter += 1;
    handles.set(String(counter), filename);
    sftp.handle(reqid, Buffer.from(String(counter)));
  });
  sftp.on('WRITE', (reqid, handle, offset, data) => {
    const path = handles.get(handle.toString());
    if (path === undefined) {
      sftp.status(reqid, STATUS_CODE.FAILURE);
      return;
    }
    const current = files.get(path) ?? Buffer.alloc(0);
    const next = Buffer.alloc(Math.max(current.length, offset + data.length));
    current.copy(next);
    data.copy(next, offset);
    files.set(path, next);
    sftp.status(reqid, STATUS_CODE.OK);
  });
  sftp.on('READ', (reqid, handle, offset, length) => {
    const path = handles.get(handle.toString());
    const data = path === undefined ? undefined : files.get(path);
    if (!data || offset >= data.length) {
      sftp.status(reqid, STATUS_CODE.EOF);
      return;
    }
    sftp.data(reqid, data.subarray(offset, offset + length));
  });
  sftp.on('CLOSE', (reqid, handle) => {
    handles.delete(handle.toString());
    sftp.status(reqid, STATUS_CODE.OK);
  });
  const stat = (reqid: number, path: string) => {
    const data = files.get(path);
    if (data) sftp.attrs(reqid, attrsOf(data));
    else sftp.status(reqid, STATUS_CODE.NO_SUCH_FILE);
  };
  sftp.on('STAT', stat);
  sftp.on('LSTAT', stat);
  sftp.on('FSTAT', (reqid, handle) => stat(reqid, handles.get(handle.toString()) ?? ''));
  sftp.on('RENAME', (reqid, oldPath, newPath) => {
    const data = files.get(oldPath);
    if (!data) {
      sftp.status(reqid, STATUS_CODE.NO_SUCH_FILE);
      return;
    }
    // SFTP v3 baku: rename ke nama yang sudah ada gagal (bukan menimpa).
    if (files.has(newPath)) {
      sftp.status(reqid, STATUS_CODE.FAILURE);
      return;
    }
    files.delete(oldPath);
    files.set(newPath, data);
    sftp.status(reqid, STATUS_CODE.OK);
  });
  sftp.on('REMOVE', (reqid, path) => {
    sftp.status(reqid, files.delete(path) ? STATUS_CODE.OK : STATUS_CODE.NO_SUCH_FILE);
  });
  sftp.on('REALPATH', (reqid, path) => {
    sftp.name(reqid, [{ filename: path, longname: path, attrs: attrsOf(Buffer.alloc(0)) }]);
  });
}

export function startFakeSshServer(opts: FakeSshServerOptions): Promise<FakeSshServer> {
  const hostKey = hostKeyFor(opts.hostKeyType ?? 'rsa');
  const files = new Map<string, Buffer>();
  const localFiles = new Map<string, Buffer>();
  const execContext: ExecContext = { shell: opts.shell, localFiles, scpSource: opts.scpSource };
  const connections = new Set<{ end(): void }>();
  let ptyCount = 0;

  const execResult = async (command: string): Promise<FakeExecResult> => {
    const custom = opts.exec?.(command);
    if (custom) return custom;
    const mapped = opts.execMap?.[command];
    if (mapped !== undefined) return { stdout: mapped };
    return opts.shell === 'routeros'
      ? routerOsExec(execContext, opts, files, command)
      : runBusybox(execContext, command);
  };

  const server = new Server({ hostKeys: [hostKey.pem] }, (conn) => {
    connections.add(conn);
    conn.on('error', () => {});
    conn.on('close', () => connections.delete(conn));
    conn.on('authentication', (ctx) => {
      if (
        ctx.method === 'password' &&
        ctx.username === opts.username &&
        ctx.password === opts.password
      ) {
        ctx.accept();
      } else {
        ctx.reject(['password']);
      }
    });
    conn.on('ready', () => {
      conn.on('session', (acceptSession) => {
        const session = acceptSession();
        let ptyRequested = false;
        session.on('pty', (accept) => {
          ptyRequested = true;
          ptyCount += 1;
          accept?.();
        });
        session.on('shell', (accept) => {
          opts.onShellRequest?.();
          if (opts.ignoreShell) return;
          const open = () => runShell(accept(), () => conn.end());
          if (opts.shellOpenDelayMs) setTimeout(open, opts.shellOpenDelayMs);
          else open();
        });
        session.on('exec', (accept, _reject, info) => {
          const stream = accept();
          const stdinClosed = new Promise<void>((resolve) => {
            stream.once('end', () => resolve());
          });
          stream.on('error', () => {});
          // Aliran harus mengalir agar EOF stdin dari klien teramati.
          stream.resume();
          opts.onExec?.(info.command);
          opts.onExecRequest?.({ command: info.command, ptyRequested });
          void execResult(info.command).then((result) =>
            serveExec(stream, result, stdinClosed, () => conn.end()),
          );
        });
        session.on('sftp', (accept) => serveSftp(accept(), files));
      });
    });
  });

  function runShell(
    stream: NodeJS.ReadWriteStream & { end(): void; writable: boolean },
    hangUp: () => void,
  ): void {
    let dead = false;
    // Semua tulisan lewat satu rantai agar urutan (echo, potongan berjeda, keluaran) terjaga.
    let chain: Promise<void> = Promise.resolve();
    const enqueue = (task: () => void | Promise<void>) => {
      chain = chain.then(task);
    };
    const die = () => {
      dead = true;
    };
    stream.on('close', die);
    stream.on('error', die);
    const send = (text: string) => {
      enqueue(() => {
        if (!dead && text) stream.write(text);
      });
    };
    const sendInPieces = (text: string, size: number) => {
      enqueue(async () => {
        for (let at = 0; at < text.length && !dead; at += size) {
          stream.write(text.slice(at, at + size));
          await delay(25);
        }
      });
    };
    let halted = false;
    const dropNow = () => {
      halted = true;
      enqueue(() => {
        dead = true;
        stream.end();
        hangUp();
      });
    };
    if (opts.banner) send(opts.banner);
    if (opts.dropAfterLine === 0) {
      dropNow();
      return;
    }
    const echoOf = (line: string): string => {
      const width = opts.wrapEchoAt;
      if (!width || SENTINEL_LINE.test(line)) return `${line}\r\n`;
      const chunks: string[] = [];
      for (let at = 0; at < line.length; at += width) chunks.push(line.slice(at, at + width));
      return `${chunks.join('\r\n')}\r\n`;
    };

    let inbuf = '';
    let scriptLines = 0;
    const queue: string[] = [];
    let draining = false;

    const drain = async () => {
      if (draining) return;
      draining = true;
      while (!dead && !halted && queue.length > 0) {
        const line = queue.shift() as string;
        send(await execute(execContext, line));
      }
      draining = false;
    };

    stream.on('data', (chunk: Buffer) => {
      inbuf += chunk.toString('utf8');
      for (;;) {
        const match = /[\r\n]/.exec(inbuf);
        if (!match || dead || halted) break;
        const line = inbuf.slice(0, match.index);
        inbuf = inbuf.slice(match.index + 1);
        if (line.trim() === '') continue;
        // Echo pty: ketikan tampil segera, sebelum perintah dieksekusi.
        if (opts.echoChunkSize && !SENTINEL_LINE.test(line)) {
          sendInPieces(echoOf(line), opts.echoChunkSize);
        } else {
          send(echoOf(line));
        }
        if (opts.echoTwice) send(echoOf(line));
        opts.onLine?.(line);
        if (!SENTINEL_LINE.test(line)) {
          scriptLines += 1;
          if (opts.dropAfterLine === scriptLines) {
            dropNow();
            return;
          }
        }
        queue.push(line);
      }
      void drain();
    });
  }

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        reject(new Error('server palsu tidak mendapat port'));
        return;
      }
      resolve({
        port: address.port,
        hostKeyBase64: hostKey.base64,
        files,
        localFiles,
        openConnections: () => connections.size,
        ptyRequests: () => ptyCount,
        dropConnections: () => {
          for (const conn of connections) conn.end();
        },
        close: () =>
          new Promise<void>((done) => {
            for (const conn of connections) conn.end();
            server.close(() => done());
          }),
      });
    });
  });
}
