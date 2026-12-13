// Penyimpanan lokal sandi router jump (langkah 4, rotasi kredensial): "sandi terakhir TERBUKTI bekerja" per
// identitas router, dikunci identitas router (dipakai Task 3, bukan modul ini). Pola PERSIS
// `auth/token-store.ts`: sandi hanya hidup di proses utama (tidak pernah ke renderer, log, atau galat); di disk
// selalu terenkripsi (`safeStorage` Electron, disuntik lewat `crypto`); bila enkripsi tak tersedia
// (`crypto === null`) sandi hanya di memori dan tidak menulis disk sama sekali.
// BEDA dari `token-store.ts`: peta BANYAK identitas (bukan satu token tunggal; `set` menulis SELURUH peta ke
// berkas, bukan satu entri), dan TANPA kedaluwarsa (sandi "terbukti bekerja" tak basi dengan sendirinya seperti
// token sesi, jadi tanpa parameter `now`).

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export interface RouterCredentialEntry {
  password: string;
  at: string;
}

export interface RouterCredentialStore {
  get(identity: string): RouterCredentialEntry | null;
  set(identity: string, value: RouterCredentialEntry): void;
}

/** Bentuk `safeStorage` yang dipakai; mudah ditiru di tes. Bentuknya sama persis dengan `TokenCrypto`
 *  (`auth/token-store.ts`) tetapi tiruan TERPISAH agar modul ini tak bergantung pada modul `auth/`. */
export interface RouterCredentialCrypto {
  encrypt(plain: string): Buffer;
  decrypt(data: Buffer): string;
}

type CredentialMap = Record<string, RouterCredentialEntry>;

function isCredentialEntry(value: unknown): value is RouterCredentialEntry {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return typeof v.password === 'string' && typeof v.at === 'string';
}

/** Membaca peta identitas->kredensial dari JSON yang sudah didekripsi. Gagal apa pun (bentuk bukan objek,
 *  array, atau salah satu entrinya tak sah) -> peta kosong, bukan error atau peta sebagian.
 *  Dibangun dengan `Object.fromEntries` (Minor #7, perbaikan final putaran whole-branch: menggantikan spread
 *  berulang `map = { ...map, ... }` di dalam loop, yang menyalin SELURUH peta tiap iterasi -- O(n^2) untuk n
 *  entri), BUKAN `map[identity] = ...`: `identity` adalah string dari router (tak dipercaya bentuknya), dan
 *  assignment bracket ke objek biasa dengan identity persis `"__proto__"` bisa mengganti prototipe objeknya
 *  sungguhan lewat setter warisan `Object.prototype.__proto__`. `Object.fromEntries` (seperti properti computed
 *  di dalam literal objek) memakai `CreateDataPropertyOrThrow` secara internal -- selalu membuat properti data
 *  biasa lewat SATU penyalinan di akhir, tanpa pernah memicu setter warisan, apa pun nama key-nya (Minor #6:
 *  lihat tes `__proto__` di `router-credential-store.test.ts`). */
function parseCredentialMap(value: unknown): CredentialMap {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  const entries: Array<[string, RouterCredentialEntry]> = [];
  for (const [identity, entry] of Object.entries(value)) {
    if (!isCredentialEntry(entry)) return {};
    entries.push([identity, { password: entry.password, at: entry.at }]);
  }
  return Object.fromEntries(entries);
}

export function createRouterCredentialStore(
  file: string,
  crypto: RouterCredentialCrypto | null,
): RouterCredentialStore {
  let current: CredentialMap = {};

  if (crypto) {
    try {
      const wrapper = JSON.parse(readFileSync(file, 'utf8')) as { data?: unknown };
      if (typeof wrapper.data === 'string') {
        const plain = crypto.decrypt(Buffer.from(wrapper.data, 'base64'));
        current = parseCredentialMap(JSON.parse(plain));
      }
    } catch {
      // Berkas tak ada, rusak, atau tak dapat didekripsi (mis. profil OS lain): anggap kosong.
      current = {};
    }
  }

  return {
    get(identity) {
      // `Object.hasOwn` (bukan truthy-check `current[identity]` langsung): untuk identity `"__proto__"` yang
      // BELUM pernah di-`set()`, `current[identity]` membaca properti warisan `Object.prototype.__proto__`
      // (objek prototipe itu sendiri, truthy) alih-alih `undefined` -- `hasOwn` memeriksa properti milik
      // SENDIRI saja, jadi identity yang tak pernah tersimpan selalu dibaca sebagai "tak ada", apa pun namanya.
      if (!Object.hasOwn(current, identity)) return null;
      const value = current[identity];
      return isCredentialEntry(value) ? { ...value } : null;
    },
    set(identity, value) {
      current = { ...current, [identity]: { password: value.password, at: value.at } };
      if (!crypto) return;
      try {
        const data = crypto.encrypt(JSON.stringify(current)).toString('base64');
        mkdirSync(dirname(file), { recursive: true });
        const temp = `${file}.${process.pid}.tmp`;
        writeFileSync(temp, `${JSON.stringify({ v: 1, data })}\n`, 'utf8');
        renameSync(temp, file);
      } catch {
        // Enkripsi/tulis gagal: sandi tetap di memori saja, tidak pernah ditulis polos.
      }
    },
  };
}
