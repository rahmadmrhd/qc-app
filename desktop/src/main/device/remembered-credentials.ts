// Kredensial perangkat target yang SUDAH TERBUKTI berhasil, diingat antar sesi agar operator tak mengetik ulang
// (keputusan pemilik 2026-12-28). Pola `router/router-credential-store.ts`: hanya di proses utama, di disk selalu
// terenkripsi (`safeStorage`); enkripsi tak tersedia = hanya di memori. Kunci = serial. Serial belum diketahui sebelum
// login, jadi kandidat dipilih menurut MAC (tabel ARP komputer), lalu interface router (mode Tunggal, alamat perangkat
// selalu sama) atau alamat (Multi).

import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { isDirectTarget } from '@countrylock/router';
import type { ClSettings } from '@shared/countrylock-bundle';
import type { RouterCredentialCrypto } from '../router/router-credential-store';

export interface RememberedCredential {
  serial: string;
  host: string;
  /** Interface router tempat perangkat terpasang; hanya diketahui di mode Tunggal. */
  port?: string;
  /** MAC perangkat menurut tabel ARP komputer. */
  mac?: string;
  username: string;
  password: string;
}

export interface RememberedCredentials {
  /**
   * `mac` cocok: hanya yang terbaru milik perangkat itu. Selain itu menurut `port` bila diberikan, atau alamat: terbaru
   * dulu, paling banyak `PER_HOST_MAX` agar perangkat tidak dihujani percobaan login.
   */
  forHost(host: string, port?: string, mac?: string): RememberedCredential[];
  add(entry: RememberedCredential): void;
  /** Perangkat yang tercatat memakai pasangan itu, terbaru dulu. */
  devicesOf(username: string, password: string): { serial: string; mac?: string }[];
  /** Membuang semua entri dengan pasangan itu; melempar bila sandinya tak bisa dibuang dari disk. */
  remove(username: string, password: string): void;
}

export const REMEMBERED_MAX = 200;
export const PER_HOST_MAX = 5;

/** MAC perangkat di `host`; `undefined` = tak diketahui, atau alamat lewat NAT (yang menjawab ARP adalah router). */
export async function deviceMac(
  settings: ClSettings | null | undefined,
  host: string,
  arp: ((ip: string) => Promise<string | null>) | undefined,
): Promise<string | undefined> {
  if (!settings || !arp || !isDirectTarget(settings, host)) return undefined;
  return (await arp(host)) ?? undefined;
}

const isEntry = (value: unknown): value is RememberedCredential => {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  if (['port', 'mac'].some((key) => v[key] !== undefined && typeof v[key] !== 'string'))
    return false;
  return ['serial', 'host', 'username', 'password'].every((key) => typeof v[key] === 'string');
};

export function createRememberedCredentials(
  file: string,
  crypto: RouterCredentialCrypto | null,
  /** Isi berubah (bukan sekadar urutan): daftar kredensial di layar perlu dimuat ulang. */
  onChange?: () => void,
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
    forHost(host, port, mac) {
      const own = mac ? entries.find((e) => e.mac === mac) : undefined;
      if (own) return [own];
      return (
        entries
          // Alamat selalu ikut disaring: `port` datang dari renderer, jadi tak boleh mengarahkan sandi ke host lain.
          .filter((e) => e.host === host && (!port || e.port === port))
          .slice(0, PER_HOST_MAX)
      );
    },
    add(input) {
      // Pembacaan tanpa interface (Multi) atau tanpa MAC tidak menghapus yang sudah diingat.
      const previous = entries.find((e) => e.serial === input.serial);
      const port = input.port ?? previous?.port;
      const mac = input.mac ?? previous?.mac;
      const entry = { ...input, ...(port ? { port } : {}), ...(mac ? { mac } : {}) };
      const [first] = entries;
      if (first && JSON.stringify(first) === JSON.stringify(entry)) return;
      entries = [entry, ...entries.filter((e) => e.serial !== entry.serial)].slice(
        0,
        REMEMBERED_MAX,
      );
      if (crypto) persist(crypto);
      if (JSON.stringify(previous) !== JSON.stringify(entry)) onChange?.();
    },
    devicesOf(username, password) {
      return entries
        .filter((e) => e.username === username && e.password === password)
        .map(({ serial, mac }) => ({ serial, ...(mac ? { mac } : {}) }));
    },
    remove(username, password) {
      const kept = entries.filter((e) => e.username !== username || e.password !== password);
      if (kept.length === entries.length) return;
      entries = kept;
      // Tulis ulang gagal: buang berkasnya, daripada sandi yang dihapus muncul lagi.
      if (crypto && !persist(crypto)) rmSync(file, { force: true });
      onChange?.();
    },
  };
}
