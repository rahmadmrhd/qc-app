// Kredensial perangkat target yang SUDAH TERBUKTI berhasil, diingat antar sesi agar operator tak mengetik ulang
// (keputusan pemilik 2026-12-28). Pola `router/router-credential-store.ts`: hanya di proses utama, di disk selalu
// terenkripsi (`safeStorage`); enkripsi tak tersedia = hanya di memori. Kunci = serial; host dipakai memilih kandidat
// karena serial belum diketahui sebelum login.

import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { RouterCredentialCrypto } from '../router/router-credential-store';

export interface RememberedCredential {
  serial: string;
  host: string;
  username: string;
  password: string;
}

export interface RememberedCredentials {
  /** Terbaru dulu, paling banyak `PER_HOST_MAX` agar perangkat tidak dihujani percobaan login. */
  forHost(host: string): RememberedCredential[];
  add(entry: RememberedCredential): void;
  /** Membuang semua entri dengan pasangan itu; melempar bila sandinya tak bisa dibuang dari disk. */
  remove(username: string, password: string): void;
}

export const REMEMBERED_MAX = 200;
export const PER_HOST_MAX = 5;

const isEntry = (value: unknown): value is RememberedCredential => {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return ['serial', 'host', 'username', 'password'].every((key) => typeof v[key] === 'string');
};

export function createRememberedCredentials(
  file: string,
  crypto: RouterCredentialCrypto | null,
): RememberedCredentials {
  let entries: RememberedCredential[] = [];
  if (crypto) {
    try {
      const { data } = JSON.parse(readFileSync(file, 'utf8')) as { data: string };
      const parsed: unknown = JSON.parse(crypto.decrypt(Buffer.from(data, 'base64')));
      if (Array.isArray(parsed)) entries = parsed.filter(isEntry);
    } catch {
      // Berkas tak ada, rusak, atau tak dapat didekripsi: anggap kosong.
    }
  }
  /** `false` = tak tersimpan; tetap di memori, tidak pernah ditulis polos. */
  const persist = (cipher: RouterCredentialCrypto): boolean => {
    try {
      const data = cipher.encrypt(JSON.stringify(entries)).toString('base64');
      mkdirSync(dirname(file), { recursive: true });
      const temp = `${file}.${process.pid}.tmp`;
      writeFileSync(temp, `${JSON.stringify({ v: 1, data })}\n`, 'utf8');
      renameSync(temp, file);
      return true;
    } catch {
      return false;
    }
  };

  return {
    forHost: (host) => entries.filter((e) => e.host === host).slice(0, PER_HOST_MAX),
    add(entry) {
      const [first] = entries;
      if (first && JSON.stringify(first) === JSON.stringify(entry)) return;
      entries = [entry, ...entries.filter((e) => e.serial !== entry.serial)].slice(
        0,
        REMEMBERED_MAX,
      );
      if (crypto) persist(crypto);
    },
    remove(username, password) {
      const kept = entries.filter((e) => e.username !== username || e.password !== password);
      if (kept.length === entries.length) return;
      entries = kept;
      // Tulis ulang gagal: buang berkasnya, daripada sandi yang dihapus muncul lagi.
      if (crypto && !persist(crypto)) rmSync(file, { force: true });
    },
  };
}
