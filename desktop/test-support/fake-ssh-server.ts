// Server SSH palsu untuk tes (bukan produk): meniru cukup banyak perilaku `exec` BusyBox/dropbear dan
// RouterOS (serta SFTP) agar eksekutor inject dan harness spike dapat dites tanpa perangkat nyata. Perilaku
// `exec` mengikuti uji perangkat nyata (spek 2026-12-05 §3); asumsi tiruan lain dapat meleset dari
// perangkat sungguhan, dan spike di perangkat nyata yang menentukan. Permintaan shell ditolak kecuali
// `interactiveShell` dinyalakan (tes terminal).

import { generateKeyPairSync } from 'node:crypto';
import {
  type AuthContext,
  type KeyboardAuthContext,
  Server,
  type ServerChannel,
  type SFTPWrapper,
  utils,
} from 'ssh2';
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
  /** Terima shell interaktif: banner, gema ketikan, dan `exit\r` menutup kanal. */
  interactiveShell?: boolean;
  /** Jenis kunci host (bawaan 'rsa'). */
  hostKeyType?: FakeHostKeyType;
  /** RouterOS: keluaran `/system device-mode print` dan apakah `/import` diblokir (spike T9). */
  deviceMode?: { mode: string; importBlocked?: boolean };
  /** `true` = pembukaan kanal sesi ditolak. */
  rejectSession?(): boolean;
  /** Perintah exec-channel (kunci = teks perintah persis) -> keluaran; didahulukan dari bawaan. */
  execMap?: Record<string, string>;
  /** Hasil buatan untuk satu `exec`; didahulukan dari `execMap` dan emulasi bawaan. */
  exec?(command: string): FakeExecResult | undefined;
  /** Dipanggil untuk tiap perintah exec-channel yang diterima. */
  onExec?(command: string): void;
  /** Seperti `onExec`, beserta apakah sesi itu meminta terminal (pty). */
  onExecRequest?(info: { command: string; ptyRequested: boolean }): void;
  /** Login hanya lewat keyboard-interactive: tiap unsur = satu putaran berisi teks pertanyaannya. */
  keyboardPrompts?: string[][];
  /** Login kata sandi yang benar dijawab dengan permintaan sandi baru. */
  requestPasswordChange?: boolean;
  /** Dipanggil untuk tiap jawaban keyboard-interactive atau sandi baru yang diterima server. */
  onAuthAnswer?(answers: string[]): void;
  /** BusyBox: sumber berkas untuk `scp <u>@<h>:<jauh> <lokal>`; undefined = berkas tak ada. */
  scpSource?(remotePath: string): Buffer | undefined;
  /**
   * Apakah permintaan global (termasuk `keepalive@openssh.com`) dibalas. Bawaan: tidak untuk RouterOS (uji perangkat
   * 2026-12-05: RouterOS 7.22.2 tidak pernah membalas), ya untuk BusyBox.
   */
  answersGlobalRequests?: boolean;
}

export interface FakeSshServer {
  port: number;
  /** Blob kunci publik host (format kawat SSH) dalam base64, seperti isi known_hosts. */
  hostKeyBase64: string;
  /** Berkas yang diunggah lewat SFTP (kunci = jalur SFTP, mis. `/temp/x.rsc`). */
  files: Map<string, Buffer>;
  /** Folder yang ada (bawaan akar dan `/temp`); menulis ke folder lain ditolak. */
  folders: Set<string>;
  /** Berkas pada perangkat BusyBox, mis. hasil `scp` (kunci = jalur). */
  localFiles: Map<string, Buffer>;
  /** Jumlah sambungan klien yang masih terbuka. */
  openConnections(): number;
  /** Jumlah permintaan pty di sesi mana pun. */
  ptyRequests(): number;
  /** Ukuran terminal yang diterima, berurutan: saat pty lalu tiap `window-change`. */
  windowSizes: Array<{ cols: number; rows: number; term?: string }>;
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

// Yang dikenal tiruan RouterOS; selain ini = `bad command name`, seperti perintah tak ada di perangkat.
const ROUTER_COMMANDS: ReadonlySet<string> = new Set(
  ':delay :do :for :foreach :global :if :local :log :put :set :while'.split(' '),
);
const ROUTER_MENUS: ReadonlySet<string> = new Set(
  'certificate file import interface ip ipv6 log ppp queue quit routing system tool user'.split(
    ' ',
  ),
);

/** Pecah pada `;` di luar kutip dan di luar kurung (blok `{ }` tetap satu pernyataan). */
function routerStatements(line: string): string[] {
  const statements: string[] = [];
  let current = '';
  let quoted = false;
  let depth = 0;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line.charAt(i);
    if (quoted && ch === '\\') {
      i += 1;
      current += ch + line.charAt(i);
      continue;
    }
    if (ch === '"') quoted = !quoted;
    else if (!quoted && '{[('.includes(ch)) depth += 1;
    else if (!quoted && '}])'.includes(ch)) depth -= 1;
    if (ch === ';' && !quoted && depth === 0) {
      statements.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  statements.push(current);
  return statements.map((statement) => statement.trim()).filter((statement) => statement !== '');
}

const unquote = (value: string): string => /^"(.*)"$/.exec(value)?.[1] ?? value;

/** Satu pernyataan RouterOS; `variables` hanya hidup selama satu `exec`. */
async function routerOsStatement(
  statement: string,
  variables: Map<string, string>,
): Promise<{ output: string; failed: boolean }> {
  const [word = '', name = ''] = statement.split(/\s+/);
  const known = word.startsWith('/')
    ? ROUTER_MENUS.has(word.slice(1).split('/')[0] ?? '')
    : ROUTER_COMMANDS.has(word);
  if (!known) {
    const [shown, column] = word.startsWith('/') ? [word.slice(1), 2] : [word, 1];
    return { output: `bad command name ${shown} (line 1 column ${column})\r\n`, failed: true };
  }
  const rest = statement.slice(word.length).trim();
  if (word === ':delay') {
    // `:delay 2s` / `:delay 500ms` menahan perintah (sintaks perangkat nyata).
    const wait = /^(\d+)(ms|s)?$/.exec(rest);
    const ms = Number(wait?.[1] ?? 0) * (wait?.[2] === 'ms' ? 1 : 1000);
    await new Promise((resolve) => setTimeout(resolve, ms).unref());
  }
  if (word === ':local' || word === ':global' || word === ':set') {
    variables.set(name, unquote(rest.slice(name.length).trim()));
  }
  if (word !== ':put') return { output: '', failed: false };
  const variable = /^\$(\w+)$/.exec(rest);
  const value = variable ? (variables.get(variable[1] as string) ?? '') : unquote(rest);
  return { output: `${value}\r\n`, failed: false };
}

/** Perintah RouterOS tanpa penanda yang dipakai harness spike (`device-mode`, `/import`). */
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

/**
 * Emulasi bawaan `exec` RouterOS (spek 2026-12-05 §3.1): kode keluar selalu 0 dan galat hanya berupa
 * teks. Pada `<perintah>; :put "<penanda>"`, pernyataan dijalankan berurutan dan berhenti pada galat
 * pertama, sehingga penanda tampil hanya bila semuanya berhasil.
 */
async function routerOsExec(
  opts: FakeSshServerOptions,
  files: Map<string, Buffer>,
  command: string,
): Promise<FakeExecResult> {
  const marked = MARKED_COMMAND.exec(command);
  if (!marked) return { stdout: execRouterOs(opts, files, command) };
  const variables = new Map<string, string>();
  let output = '';
  for (const statement of routerStatements(marked[1] as string)) {
    const ran = await routerOsStatement(statement, variables);
    output += ran.output;
    if (ran.failed) return { stdout: output };
  }
  return { stdout: `${output}${marked[2]}\r\n` };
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
function serveSftp(sftp: SFTPWrapper, files: Map<string, Buffer>, folders: Set<string>): void {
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
      if (!folders.has(filename.slice(0, filename.lastIndexOf('/')))) {
        sftp.status(reqid, STATUS_CODE.NO_SUCH_FILE);
        return;
      }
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
    // RouterOS 7.22.2 MENIMPA nama yang sudah ada (spek induk §5.11), beda dari SFTP v3 baku.
    files.delete(oldPath);
    files.set(newPath, data);
    sftp.status(reqid, STATUS_CODE.OK);
  });
  sftp.on('MKDIR', (reqid, path) => {
    folders.add(path);
    sftp.status(reqid, STATUS_CODE.OK);
  });
  sftp.on('REMOVE', (reqid, path) => {
    sftp.status(reqid, files.delete(path) ? STATUS_CODE.OK : STATUS_CODE.NO_SUCH_FILE);
  });
  sftp.on('REALPATH', (reqid, path) => {
    sftp.name(reqid, [{ filename: path, longname: path, attrs: attrsOf(Buffer.alloc(0)) }]);
  });
}

/** Putaran pertanyaan keyboard-interactive; diterima bila setiap putaran berisian dijawab kata sandi. */
function askKeyboard(opts: FakeSshServerOptions, ctx: KeyboardAuthContext): void {
  let correct = true;
  const ask = (index: number): void => {
    const round = opts.keyboardPrompts?.[index];
    if (!round) {
      if (correct) ctx.accept();
      else ctx.reject(['keyboard-interactive']);
      return;
    }
    ctx.prompt(
      round.map((prompt) => ({ prompt, echo: false })),
      (answers) => {
        // Klien memutus tanpa menjawab.
        if (!Array.isArray(answers)) return;
        opts.onAuthAnswer?.(answers);
        if (round.length > 0 && answers.join('\n') !== opts.password) correct = false;
        ask(index + 1);
      },
    );
  };
  ask(0);
}

function authenticate(opts: FakeSshServerOptions, ctx: AuthContext): void {
  const known = ctx.username === opts.username;
  if (opts.keyboardPrompts) {
    if (known && ctx.method === 'keyboard-interactive') askKeyboard(opts, ctx);
    else ctx.reject(['keyboard-interactive']);
    return;
  }
  if (!known || ctx.method !== 'password' || ctx.password !== opts.password) {
    ctx.reject(['password']);
    return;
  }
  if (opts.requestPasswordChange) {
    ctx.requestChange('New password:', (answer) => {
      opts.onAuthAnswer?.([String(answer)]);
      ctx.accept();
    });
    return;
  }
  ctx.accept();
}

/** Membuang permintaan global tanpa balasan; hanya lewat penangan internal `ssh2` per sambungan. */
function ignoreGlobalRequests(conn: unknown): void {
  const protocol = (conn as { _protocol?: { _handlers?: Record<string, unknown> } })._protocol;
  if (!protocol?._handlers) throw new Error('server palsu: penangan ssh2 tidak ditemukan');
  protocol._handlers.GLOBAL_REQUEST = () => {};
}

export function startFakeSshServer(opts: FakeSshServerOptions): Promise<FakeSshServer> {
  const hostKey = hostKeyFor(opts.hostKeyType ?? 'rsa');
  const files = new Map<string, Buffer>();
  const folders = new Set(['', '/temp']);
  const localFiles = new Map<string, Buffer>();
  const busybox = { localFiles, scpSource: opts.scpSource };
  const connections = new Set<{ end(): void }>();
  let ptyCount = 0;
  const windowSizes: FakeSshServer['windowSizes'] = [];

  const execResult = async (command: string): Promise<FakeExecResult> => {
    const custom = opts.exec?.(command);
    if (custom) return custom;
    const mapped = opts.execMap?.[command];
    if (mapped !== undefined) return { stdout: mapped };
    return opts.shell === 'routeros'
      ? routerOsExec(opts, files, command)
      : runBusybox(busybox, command);
  };

  const server = new Server({ hostKeys: [hostKey.pem] }, (conn) => {
    if (!(opts.answersGlobalRequests ?? opts.shell !== 'routeros')) ignoreGlobalRequests(conn);
    connections.add(conn);
    conn.on('error', () => {});
    conn.on('close', () => connections.delete(conn));
    conn.on('authentication', (ctx) => authenticate(opts, ctx));
    conn.on('ready', () => {
      conn.on('session', (acceptSession, rejectSession) => {
        if (opts.rejectSession?.()) {
          rejectSession?.();
          return;
        }
        const session = acceptSession();
        let ptyRequested = false;
        session.on('window-change', (accept, _reject, info) => {
          windowSizes.push({ cols: info.cols, rows: info.rows });
          accept?.();
        });
        if (opts.interactiveShell) {
          session.on('shell', (accept) => {
            const stream = accept();
            stream.on('error', () => {});
            stream.write('selamat datang\r\n> ');
            stream.on('data', (chunk: Buffer) => {
              if (chunk.toString() === 'exit\r') {
                stream.exit(0);
                stream.end();
              } else stream.write(chunk);
            });
          });
        }
        session.on('pty', (accept, _reject, info) => {
          windowSizes.push({ cols: info.cols, rows: info.rows, term: info.term });
          ptyRequested = true;
          ptyCount += 1;
          accept?.();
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
        session.on('sftp', (accept) => serveSftp(accept(), files, folders));
      });
    });
  });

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
        folders,
        localFiles,
        openConnections: () => connections.size,
        ptyRequests: () => ptyCount,
        windowSizes,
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
