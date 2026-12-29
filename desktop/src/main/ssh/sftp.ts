// Operasi SFTP ssh2 berpromosi: tiap panggilan punya batas waktu dan sesi yang putus menggagalkan yang tertunda.

import type { SFTPWrapper, Stats } from 'ssh2';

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
