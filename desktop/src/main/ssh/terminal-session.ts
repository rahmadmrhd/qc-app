// Satu sesi terminal SSH (spek 2026-12-30). SATU-SATUNYA berkas yang boleh membuka `shell` (dijaga
// `no-interactive-shell.test.ts`); jalur inject tetap `exec` tanpa terminal (spek 2026-12-05). Opsi sambungan
// sama dengan `inject-session.ts` agar perangkat lama tersambung.

import { Socket } from 'node:net';
import { isPermissionDenied } from '@countrylock/device-info';
import { Client, type ClientChannel } from 'ssh2';
import { answerLoginPrompts } from './login-prompt';

export type TerminalFailure = 'auth-failed' | 'unreachable' | 'login-prompt';

export interface TerminalSessionOptions {
  host: string;
  /** Bawaan 22. */
  port?: number;
  username: string;
  password: string;
  cols: number;
  rows: number;
  /** Batas sampai shell terbuka. */
  connectMs?: number;
  /** Hanya Ubiquiti: RouterOS tak membalas keepalive, sehingga sesi sehat akan terputus. */
  keepalive?: boolean;
  signal: AbortSignal;
  onData(data: Uint8Array): void;
  /** Sesi yang sudah terbuka berakhir bukan karena `close()`. */
  onEnd(): void;
}

export interface TerminalSession {
  write(data: string): void;
  resize(cols: number, rows: number): void;
  close(): void;
}

export type TerminalOpenResult =
  | { ok: true; session: TerminalSession }
  | { ok: false; reason: TerminalFailure };

/** Tidak pernah melempar, dan hasilnya tidak memuat teks galat (dapat berisi data perangkat). */
export function openTerminalSession(opts: TerminalSessionOptions): Promise<TerminalOpenResult> {
  const connectMs = opts.connectMs ?? 10_000;
  return new Promise((resolve) => {
    const client = new Client();
    // TCP keepalive: RouterOS tak membalas keepalive SSH, jadi sambungan yang mati diam-diam ketahuan dari soketnya.
    const sock = new Socket();
    sock.once('connect', () => sock.setKeepAlive(true, 10_000));
    let channel: ClientChannel | null = null;
    let settled = false;
    let closedByUs = false;

    const fail = (reason: TerminalFailure): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      opts.signal.removeEventListener('abort', onAbort);
      client.destroy();
      sock.destroy();
      resolve({ ok: false, reason });
    };
    const ended = (): void => {
      if (!settled) {
        fail('unreachable');
        return;
      }
      // Sambungan yang gagal dibuka juga memancarkan `close`: itu bukan akhir sesi.
      if (closedByUs || channel === null) return;
      closedByUs = true;
      client.destroy();
      opts.onEnd();
    };
    const onAbort = (): void => fail('unreachable');
    // `shell` dapat tak pernah memanggil balik, jadi batas waktu mencakup seluruh pembukaan.
    const timer = setTimeout(() => fail('unreachable'), connectMs + 1_000);

    client.on('error', (error: Error & { level?: string }) => {
      if (settled) {
        ended();
        return;
      }
      const auth =
        error.level === 'client-authentication' || isPermissionDenied(error.message ?? '');
      fail(auth ? 'auth-failed' : 'unreachable');
    });
    client.on('close', ended);
    client.on('end', ended);
    answerLoginPrompts(client, opts.password, () => fail('login-prompt'));
    client.on('ready', () => {
      if (settled) return;
      client.shell(
        { term: 'xterm-256color', cols: opts.cols, rows: opts.rows },
        (error, stream) => {
          if (error) {
            fail('unreachable');
            return;
          }
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          opts.signal.removeEventListener('abort', onAbort);
          channel = stream;
          // Salinan: Buffer ssh2 dapat berbagi memori dengan data lain.
          const forward = (chunk: Buffer): void => {
            if (!closedByUs) opts.onData(new Uint8Array(chunk));
          };
          stream.on('data', forward);
          stream.stderr.on('data', forward);
          stream.on('error', () => {});
          stream.on('close', ended);
          resolve({
            ok: true,
            session: {
              write: (data) => {
                if (!closedByUs) channel?.write(data);
              },
              resize: (cols, rows) => {
                if (!closedByUs) channel?.setWindow(rows, cols, 0, 0);
              },
              close: () => {
                closedByUs = true;
                client.destroy();
              },
            },
          });
        },
      );
    });

    if (opts.signal.aborted) {
      fail('unreachable');
      return;
    }
    opts.signal.addEventListener('abort', onAbort, { once: true });
    try {
      // ssh2 tidak menyambungkan soket titipan; ia hanya menunggu `connect` dari soket yang sedang menyambung.
      sock.connect({ host: opts.host, port: opts.port ?? 22 });
      client.connect({
        sock,
        host: opts.host,
        port: opts.port ?? 22,
        username: opts.username,
        password: opts.password,
        tryKeyboard: true,
        readyTimeout: connectMs,
        ...(opts.keepalive ? { keepaliveInterval: 5_000, keepaliveCountMax: 3 } : {}),
      });
    } catch {
      fail('unreachable');
    }
  });
}
