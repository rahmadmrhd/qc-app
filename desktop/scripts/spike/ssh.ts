// Pembungkus ssh2 untuk spike: baca host key saja, sesi exec, dan operasi SFTP berpromosi dengan batas waktu.
// RouterOS: exec selalu kode keluar 0 (galat hanya berupa teks) dan tak menjawab permintaan global, jadi tanpa
// keepalive.

import { createHash } from 'node:crypto';
import { Client, type ServerHostKeyAlgorithm, type SFTPWrapper, type Stats } from 'ssh2';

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

export interface SftpApi {
  mkdir(path: string): Promise<void>;
  rmdir(path: string): Promise<void>;
  unlink(path: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  stat(path: string): Promise<Stats>;
  readdir(path: string): Promise<{ filename: string; size: number; isDirectory: boolean }[]>;
  readFile(path: string): Promise<Buffer>;
  upload(path: string, data: Buffer, onProgress?: (bytes: number) => void): Promise<void>;
  /** Menunggu panggilan yang sudah kena batas waktu tetapi mungkin masih selesai di router (maks. `maxMs`). */
  settle(maxMs: number): Promise<void>;
}

export function sftpApi(sftp: SFTPWrapper, stallMs = 30_000): SftpApi {
  const rejecters = new Set<(error: Error) => void>();
  const underlyingCalls = new Set<Promise<void>>();
  let dead: Error | undefined;
  const kill = (why: string): void => {
    dead ??= new Error(why);
    for (const reject of rejecters) reject(dead);
    rejecters.clear();
  };
  sftp.on('close', () => kill('sesi SFTP terputus'));
  sftp.on('end', () => kill('sesi SFTP terputus'));
  sftp.on('error', (error: Error) => kill(`sesi SFTP galat: ${error.message}`));

  /** Satu panggilan dengan batas waktu; sesi putus = gagal seketika, bukan menunggu batas waktu. */
  const call = <T>(
    label: string,
    start: (done: (error: Error | null | undefined, value?: T) => void) => void,
  ): Promise<T> => {
    if (dead) return Promise.reject(dead);
    return new Promise<T>((resolve, reject) => {
      let settled = false;
      const fail = (error: Error): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        rejecters.delete(fail);
        reject(error);
      };
      const timer = setTimeout(
        () => fail(new Error(`SFTP ${label} macet lebih dari ${stallMs} ms`)),
        stallMs,
      );
      rejecters.add(fail);
      const underlying = new Promise<void>((done) => {
        start((error, value) => {
          done();
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          rejecters.delete(fail);
          if (error) reject(error);
          else resolve(value as T);
        });
      });
      underlyingCalls.add(underlying);
      void underlying.finally(() => underlyingCalls.delete(underlying));
    });
  };

  return {
    mkdir: (path) => call<void>(`mkdir ${path}`, (done) => sftp.mkdir(path, (e) => done(e))),
    rmdir: (path) => call<void>(`rmdir ${path}`, (done) => sftp.rmdir(path, (e) => done(e))),
    unlink: (path) => call<void>(`unlink ${path}`, (done) => sftp.unlink(path, (e) => done(e))),
    rename: (from, to) =>
      call<void>(`rename ${from}`, (done) => sftp.rename(from, to, (e) => done(e))),
    stat: (path) => call<Stats>(`stat ${path}`, (done) => sftp.stat(path, (e, s) => done(e, s))),
    readdir: async (path) => {
      const list = await call<{ filename: string; attrs: Stats }[]>(`readdir ${path}`, (done) =>
        sftp.readdir(path, (e, l) => done(e, l)),
      );
      return list.map((entry) => ({
        filename: entry.filename,
        size: entry.attrs.size,
        isDirectory: entry.attrs.isDirectory(),
      }));
    },
    readFile: (path) =>
      call<Buffer>(`baca ${path}`, (done) => sftp.readFile(path, (e, data) => done(e, data))),
    upload: (path, data, onProgress) => {
      if (dead) return Promise.reject(dead);
      return new Promise<void>((resolve, reject) => {
        rejecters.add(reject);
        uploadBuffer(sftp, path, data, stallMs, onProgress).then(
          () => {
            rejecters.delete(reject);
            resolve();
          },
          (error: unknown) => {
            rejecters.delete(reject);
            reject(error);
          },
        );
      });
    },
    settle: async (maxMs) => {
      if (dead || underlyingCalls.size === 0) return;
      await Promise.race([
        Promise.allSettled([...underlyingCalls]),
        new Promise((resolve) => setTimeout(resolve, maxMs)),
      ]);
    },
  };
}

/** Unggah buffer lewat write stream; macet tanpa kemajuan `stallMs` = galat. */
export function uploadBuffer(
  sftp: SFTPWrapper,
  remote: string,
  data: Buffer,
  stallMs: number,
  onProgress?: (bytes: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const stream = sftp.createWriteStream(remote, { flags: 'w' });
    let settled = false;
    let lastProgress = Date.now();
    let offset = 0;
    let ended = false;
    const chunk = 32 * 1024;
    const finish = (error?: Error): void => {
      if (settled) return;
      settled = true;
      clearInterval(timer);
      if (error) {
        stream.destroy();
        reject(error);
      } else {
        resolve();
      }
    };
    const timer = setInterval(
      () => {
        if (Date.now() - lastProgress > stallMs) {
          finish(new Error(`unggah ${remote} macet: tak ada kemajuan ${stallMs} ms`));
        }
      },
      Math.min(1000, Math.max(50, Math.floor(stallMs / 4))),
    );
    stream.on('error', (error: Error) => finish(error));
    stream.on('close', () =>
      finish(
        ended ? undefined : new Error(`unggah ${remote} terhenti: sesi putus sebelum selesai`),
      ),
    );
    const pump = (): void => {
      while (offset < data.length) {
        const next = data.subarray(offset, Math.min(offset + chunk, data.length));
        offset += next.length;
        lastProgress = Date.now();
        onProgress?.(offset);
        if (!stream.write(next)) {
          stream.once('drain', pump);
          return;
        }
      }
      ended = true;
      stream.end();
    };
    pump();
  });
}
