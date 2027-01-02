// Kolam kredensial tambahan bersama di proses utama (spek ruang kerja 2026-12-07 §5.10, jembatan v17). SATU kolam dipakai
// mesin Multi (lewat `credentialStore`) dan jalur Tunggal (`device.readInfo`/`inject.run` tanpa kredensial dari renderer).
// `onChange`/`count` ke renderer hanya jumlah. `credentialList`/`credentialUpdate` (Task 15, `ipc.ts`) MEMUAT sandi ASLI
// apa adanya ke/dari renderer (keputusan pemilik produk 2026-12-07, membalik rancangan awal "sandi tak pernah keluar
// dari proses utama" — kolam ini bukan rahasia akun, operator boleh melihat dan menyunting sandi router/perangkat
// yang tersimpan); hanya `candidateCredentials`/jalur percobaan inject yang tetap tak pernah mengirim sandi ke renderer.
//
// Penyapuan entri kedaluwarsa (30 menit sejak terakhir dipakai) dikerjakan mesin Multi (loop pembersihannya hidup selama
// kolam berisi, juga saat batch tak berjalan). Jalur Tunggal tidak pernah memakai entri yang sudah lewat masa (`candidates`
// menyaringnya) dan tidak menghapus apa pun, jadi tak ada pembuangan di bawah kaki mesin Multi (pegangan perangkatnya).
//
// "Held" PER-ID (butir 71, klarifikasi 2026-12-08): HANYA entri kredensial yang SEDANG DIPEGANG perangkat yang
// sedang diproses saat itu ditolak ubah/hapus; entri lain di kolam (termasuk saat ADA batch Multi berjalan) tetap
// bisa diubah/dihapus kapan pun. Dua sumber "held":
// 1. Mesin Multi: `engine.ts` mengirim himpunan id yang benar-benar dipegangnya (`heldIds()` internal) ke
//    `store.count({held})` dan `store.prune(held)`. `store` di sini menangkap `held` dari kedua panggilan itu
//    (`lastMultiHeld`). Sejak spek OCR Scan (2027-01-01), `engine.ts` juga melaporkan keadaan baris dan mencoba
//    alternatif huruf mirip lewat `addScan`, `report`, dan `nextAlternative` pada kolam yang sama; pembungkus
//    di sini memancarkan `notify(true)` bila keadaan berubah.
// 2. Jalur Tunggal: `ipc.ts` memanggil `holdSingleAttempt(id)`/`releaseSingleAttempt()` di sekeliling SETIAP
//    percobaan kredensial (satu per waktu, berurutan — bukan paralel), jadi tepat satu id (atau tak ada) yang
//    dipegang pada satu waktu.

import {
  type AlternativeCandidate,
  CREDENTIAL_TTL_MS,
  type CredentialSource,
  type CredentialStore,
  candidateCredentials,
  createCredentialStore,
  type QueuedCredential,
  type RowState,
  type ScanEntry,
  type ScanOutcome,
} from '@countrylock/credentials/pool';

export interface CredentialAttempt {
  /** 0 = kredensial bawaan profil Merk; >= 1 = entri antrean. */
  id: number;
  username: string;
  password: string;
}

export interface CredentialListItem extends CredentialAttempt {
  source?: CredentialSource;
  state?: RowState;
  serial?: string;
  altIndex?: number;
  altTotal?: number;
  original?: string;
  rejected?: string[];
}

export interface CredentialPoolDeps {
  now(): number;
  /** Dipanggil bila jumlah entri berlaku berubah; hanya jumlah, tanpa sandi. */
  onChange?(status: { count: number }): void;
}

export interface CredentialPool {
  /** Pemegang kolam yang disuntikkan ke mesin Multi (perubahan lewat jalur mana pun ikut memancarkan `onChange`). */
  readonly store: CredentialStore;
  /** Jumlah entri yang masih berlaku. */
  count(): number;
  /** Urutan coba: bawaan (bila ada) lalu entri antrean yang belum kedaluwarsa, urut penambahan. */
  candidates(base: { username: string; password: string } | null): CredentialAttempt[];
  /** Menyegarkan masa berlaku entri antrean yang baru dipakai berhasil (ID 0 diabaikan). */
  touch(id: number): void;
  /** Menambah hasil scan OCR ke kolam bersama. */
  addScan(entry: ScanEntry): { outcome: ScanOutcome; id: number };
  /** Melaporkan keadaan percobaan satu baris tanpa memblokir promosi sukses oleh `held`. */
  report(
    id: number,
    password: string,
    result: 'trying' | 'rejected' | 'success' | 'released',
    serial?: string,
    username?: string,
  ): boolean;
  /** Alternatif huruf mirip berikutnya lintas baris, melewati pasangan di `tried`. */
  nextAlternative(tried: ReadonlySet<string>): AlternativeCandidate | null;
  /**
   * Entri antrean yang masih berlaku (TTL sudah disaring, sama dengan `count()`) untuk `credentials.list` (Task 15).
   * Sandi ASLI apa adanya (keputusan pemilik produk 2026-12-07) — TIDAK seperti `onChange`/`count` yang hanya jumlah.
   */
  list(): CredentialListItem[];
  /**
   * Mengganti username/password entri ber-`id` (Task 15). `false` bila `id` tak ada, sedang dipegang PER-ID (butir
   * 71: oleh mesin Multi atau percobaan Tunggal yang berjalan), atau `c` kosong. Sandi ASLI dari renderer apa adanya.
   */
  update(id: number, c: { username: string; password: string }): boolean;
  /** Membuang entri ber-`id` (Task 15). `false` bila `id` tak ada atau sedang dipegang PER-ID (butir 71). */
  remove(id: number): boolean;
  /** Semua pasangan milik entri `id` (utama, asli, alternatif, ditolak); kosong bila tak ada. */
  pairs(id: number): Array<{ username: string; password: string }>;
  /**
   * Jalur Tunggal (butir 71): tandai `id` sedang dicoba — ditolak ubah/hapus sampai `releaseSingleAttempt()`.
   * Panggilan berikutnya menggantikan `id` yang ditandai sebelumnya (satu percobaan per waktu, berurutan).
   */
  holdSingleAttempt(id: number): void;
  /** Lepas penandaan `holdSingleAttempt` (dipanggil `finally` tiap percobaan, bukan di akhir seluruh permintaan). */
  releaseSingleAttempt(): void;
}

function toListItem(e: QueuedCredential): CredentialListItem {
  const item: CredentialListItem = { id: e.id, username: e.username, password: e.password };
  if (e.source !== undefined) item.source = e.source;
  if (e.state !== undefined) item.state = e.state;
  if (e.successSerial !== undefined && e.successSerial !== '') item.serial = e.successSerial;
  if (e.altIndex !== undefined && e.altIndex > 0) item.altIndex = e.altIndex;
  const altTotal = e.alternatives?.length ?? 0;
  if (altTotal > 0) item.altTotal = altTotal;
  if (e.original !== undefined && e.original !== '') item.original = e.original;
  if (e.rejected?.length) item.rejected = e.rejected;
  return item;
}

export function createCredentialPool(deps: CredentialPoolDeps): CredentialPool {
  const inner = createCredentialStore(deps.now);
  let lastCount = 0;
  // Himpunan id TERAKHIR yang dikirim mesin Multi sendiri ke `store.count`/`store.prune`.
  let lastMultiHeld: ReadonlySet<number> = new Set();
  // Id yang sedang dicoba jalur Tunggal (butir 71); `null` = tak ada percobaan berjalan.
  let singleAttemptId: number | null = null;

  // `force`: panggil `onChange` walau `count` yang dihitung tak berubah (Task 15: `update` tak menambah/mengurangi
  // entri, dan `remove` atas entri yang SUDAH kedaluwarsa juga tak mengubah hitungan — renderer tetap perlu tahu
  // daftarnya berubah agar `credentials.list()` dimuat ulang).
  const notify = (force = false): void => {
    const count = inner.count({ now: deps.now() });
    if (!force && count === lastCount) return;
    lastCount = count;
    deps.onChange?.({ count });
  };

  // Pembungkus: setiap perubahan lewat jalur mana pun (mesin Multi, jalur Tunggal) memancarkan jumlah baru.
  const store: CredentialStore = {
    add(c, now) {
      const id = inner.add(c, now);
      notify();
      return id;
    },
    addScan(entry, now) {
      const before = inner.entries();
      const res = inner.addScan(entry, now);
      if (res.outcome === 'added' || res.outcome === 'replaced') {
        notify(true);
      } else if (res.outcome === 'exists') {
        const prev = before.find((e) => e.id === res.id);
        const curr = inner.entries().find((e) => e.id === res.id);
        if (JSON.stringify(prev?.alternatives ?? []) !== JSON.stringify(curr?.alternatives ?? [])) {
          notify(true);
        }
      }
      return res;
    },
    report(id, password, result, serial, username) {
      const changed = inner.report(id, password, result, serial, username);
      if (changed) notify(true);
      return changed;
    },
    nextAlternative: (tried, now) => inner.nextAlternative(tried, now),
    entries: () => inner.entries(),
    touch(id, now) {
      inner.touch(id, now);
      notify();
    },
    touchMany(ids, now) {
      inner.touchMany(ids, now);
      notify();
    },
    prune(held, now) {
      lastMultiHeld = held;
      const changed = inner.prune(held, now);
      if (changed) notify();
      return changed;
    },
    retain(keep) {
      inner.retain(keep);
      notify();
    },
    count: (opts) => {
      if (opts?.held) lastMultiHeld = opts.held;
      return inner.count(opts);
    },
    clear() {
      inner.clear();
      notify();
    },
    remove(id, held) {
      const removed = inner.remove(id, held);
      if (removed) notify(true);
      return removed;
    },
    update(id, c, now, held) {
      const updated = inner.update(id, c, now, held);
      if (updated) notify(true);
      return updated;
    },
  };

  // Himpunan held PER-ID (butir 71): mesin Multi (ditangkap di atas) ditambah percobaan Tunggal yang berjalan
  // (bila ada). Entri lain di kolam tetap bebas diubah/dihapus, termasuk saat ADA batch Multi berjalan.
  const heldIds = (): ReadonlySet<number> => {
    if (singleAttemptId === null) return lastMultiHeld;
    return new Set([...lastMultiHeld, singleAttemptId]);
  };

  return {
    store,
    count: () => inner.count({ now: deps.now() }),
    // Entri yang sudah lewat masa tak ikut dicoba.
    candidates: (base) => candidateCredentials(base, inner, deps.now()),
    touch(id) {
      if (id <= 0) return;
      store.touch(id, deps.now());
    },
    addScan: (entry) => store.addScan(entry, deps.now()),
    report: (id, password, result, serial, username) =>
      store.report(id, password, result, serial, username),
    nextAlternative: (tried) => store.nextAlternative(tried, deps.now()),
    list: () => {
      const now = deps.now();
      return inner
        .entries()
        .filter((e) => !(e.usedAt <= now && now - e.usedAt >= CREDENTIAL_TTL_MS))
        .map(toListItem);
    },
    update: (id, c) => store.update(id, c, deps.now(), heldIds()),
    remove: (id) => store.remove(id, heldIds()),
    pairs(id) {
      const e = inner.entries().find((entry) => entry.id === id);
      if (!e) return [];
      const passwords = [e.password, ...(e.alternatives ?? []), ...(e.rejected ?? [])];
      if (e.original !== undefined) passwords.push(e.original);
      return [...new Set(passwords)].map((password) => ({ username: e.username, password }));
    },
    holdSingleAttempt(id) {
      singleAttemptId = id;
    },
    releaseSingleAttempt() {
      singleAttemptId = null;
    },
  };
}
