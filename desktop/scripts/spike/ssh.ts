// Pembungkus ssh2 untuk spike: baca host key saja, sesi exec, dan operasi SFTP berpromosi dengan batas waktu.
// RouterOS: exec selalu kode keluar 0 (galat hanya berupa teks) dan tak menjawab permintaan global, jadi tanpa
// keepalive.

import { createHash } from 'node:crypto';
import { Client, type ServerHostKeyAlgorithm, type SFTPWrapper } from 'ssh2';

/** Urutan algoritma host key yang sama dengan `src/main/ssh/host-key.ts` (RSA lebih dulu), agar probe melihat yang akan dilihat produksi. */
export const HOST_KEY_ALGORITHMS: ServerHostKeyAlgorithm[] = [
  'rsa-sha2-512',
  'rsa-sha2-256',
  'ssh-rsa',
  'ssh-ed25519',
  'ecdsa-sha2-nistp256',
  'ecdsa-sha2-nistp384',
  'ecdsa-sha2-nistp521',
];

export interface HostKeyInfo {
  /** Nama algoritma kunci host, mis. `ssh-rsa`. */
  algoritma: string;
  /** SHA-256 heksadesimal berpemisah titik dua (sengaja bukan base64 agar lolos penyamaran). */
  sidikJari: string;
}

export function hostKeyInfo(blob: Buffer): HostKeyInfo {
  const length = blob.length >= 4 ? blob.readUInt32BE(0) : 0;
  const algoritma =
    blob.length >= 4 + length ? blob.subarray(4, 4 + length).toString('ascii') : '?';
  const hex = createHash('sha256').update(blob).digest('hex');
  return { algoritma, sidikJari: hex.match(/../g)?.join(':') ?? hex };
}

export interface SshTarget {
  host: string;
  port: number;
  user: string;
  password: string;
  connectTimeoutMs?: number;
}

/** Sambung hanya untuk membaca host key lalu putus (tanpa mengirim kredensial). */
export function probeHostKey(
  target: Pick<SshTarget, 'host' | 'port' | 'connectTimeoutMs'>,
): Promise<HostKeyInfo> {
  return new Promise((resolve, reject) => {
    const client = new Client();
    let seen: HostKeyInfo | undefined;
    let settled = false;
    const done = (fn: () => void): void => {
      if (settled) return;
      settled = true;
      client.end();
      fn();
    };
    client.on('error', (error) => {
      if (seen) done(() => resolve(seen as HostKeyInfo));
      else done(() => reject(error));
    });
    client.on('close', () => {
      if (seen) done(() => resolve(seen as HostKeyInfo));
      else done(() => reject(new Error('sambungan ditutup sebelum host key diterima')));
    });
    client.connect({
      host: target.host,
      port: target.port,
      username: 'spike-probe',
      readyTimeout: target.connectTimeoutMs ?? 10_000,
      algorithms: { serverHostKey: HOST_KEY_ALGORITHMS },
      hostVerifier: (key: Buffer) => {
        seen = hostKeyInfo(key);
        return false;
      },
    });
  });
}

export interface SshSession {
  client: Client;
  hostKey: HostKeyInfo;
  close(): void;
  /** Memutus paksa (membatalkan unggahan yang sedang berjalan). */
  destroy(): void;
}

/** Sambung dan login; host key dicatat, dan bila `expectedFingerprint` diberikan harus sama (kalau tidak: gagal). */
export function connectSsh(target: SshTarget, expectedFingerprint?: string): Promise<SshSession> {
  return new Promise((resolve, reject) => {
    const client = new Client();
    let hostKey: HostKeyInfo | undefined;
    let mismatch = false;
    client.on('ready', () => {
      resolve({
        client,
        hostKey: hostKey as HostKeyInfo,
        close: () => client.end(),
        destroy: () => client.destroy(),
      });
    });
    client.on('error', (error) => {
      reject(
        mismatch ? new Error('sidik jari host key beda dari tahap A: sambungan dibatalkan') : error,
      );
    });
    client.connect({
      host: target.host,
      port: target.port,
      username: target.user,
      password: target.password,
      tryKeyboard: true,
      readyTimeout: target.connectTimeoutMs ?? 10_000,
      algorithms: { serverHostKey: HOST_KEY_ALGORITHMS },
      hostVerifier: (key: Buffer) => {
        hostKey = hostKeyInfo(key);
        if (expectedFingerprint !== undefined && hostKey.sidikJari !== expectedFingerprint) {
          mismatch = true;
          return false;
        }
        return true;
      },
    });
    client.on('keyboard-interactive', (_name, _instructions, _lang, prompts, finish) => {
      finish(prompts.map(() => target.password));
    });
  });
}

export interface ExecResult {
  stdout: string;
  stderr: string;
  code: number | null;
  ms: number;
}

export function sshExec(
  session: SshSession,
  command: string,
  timeoutMs = 20_000,
): Promise<ExecResult> {
  return new Promise((resolve, reject) => {
    const t0 = performance.now();
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error(`perintah exec melewati ${timeoutMs} ms`));
    }, timeoutMs);
    session.client.exec(command, (error, stream) => {
      if (error) {
        clearTimeout(timer);
        settled = true;
        reject(error);
        return;
      }
      let stdout = '';
      let stderr = '';
      let code: number | null = null;
      stream.on('data', (chunk: Buffer) => {
        stdout += chunk.toString('utf8');
      });
      stream.stderr.on('data', (chunk: Buffer) => {
        stderr += chunk.toString('utf8');
      });
      stream.on('exit', (exitCode: number | null) => {
        code = exitCode;
      });
      stream.on('close', () => {
        clearTimeout(timer);
        if (settled) return;
        settled = true;
        resolve({ stdout, stderr, code, ms: Math.round(performance.now() - t0) });
      });
    });
  });
}

/** Teks galat RouterOS pada exec (kode keluar tak berguna). */
export function execFailure(output: string): string | undefined {
  const m =
    /(failure:[^\r\n]*|bad command name[^\r\n]*|expected[^\r\n]*|syntax error[^\r\n]*|no such item[^\r\n]*)/i.exec(
      output,
    );
  return m?.[1];
}

export function openSftp(session: SshSession): Promise<SFTPWrapper> {
  return new Promise((resolve, reject) => {
    session.client.sftp((error, sftp) => (error ? reject(error) : resolve(sftp)));
  });
}

export { type SftpApi, sftpApi, uploadBuffer } from '../../src/main/ssh/sftp';
