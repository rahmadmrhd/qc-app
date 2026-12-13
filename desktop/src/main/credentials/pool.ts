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
// "Held" PER-ID (butir 71, klarifikasi 2026-12-08; MENGGANTIKAN judgment call kasar Task 15 di atas): HANYA entri
// kredensial yang SEDANG DIPEGANG perangkat yang sedang diproses saat itu ditolak ubah/hapus; entri lain di kolam
// (termasuk saat ADA batch Multi berjalan) tetap bisa diubah/dihapus kapan pun. Dua sumber "held", TANPA menyentuh
// `countrylock/src/multi/engine.ts` (N2 tetap berlaku):
// 1. Mesin Multi: `engine.ts` SUDAH mengirim himpunan id yang benar-benar dipegangnya sendiri (`heldIds()` internal)
//    ke `store.count({held})` (tiap `snapshot()`, sering selama batch berjalan) dan `store.prune(held)` (tiap
//    `CREDENTIAL_SWEEP_MS` = 60 dtk, BAHKAN saat tak ada batch — lihat paragraf di atas). `store` di sini
//    MENANGKAP `held` dari kedua panggilan itu (`lastMultiHeld`) alih-alih menghitungnya sendiri: tanpa perlu
//    akses baru ke `engine.ts`, hanya basi paling lama ~60 dtk setelah batch berhenti (dapat diterima; jauh lebih
//    akurat daripada "SEMUA id selama ADA batch Multi apa pun").
// 2. Jalur Tunggal: `ipc.ts` memanggil `holdSingleAttempt(id)`/`releaseSingleAttempt()` di sekeliling SETIAP
//    percobaan kredensial (satu per waktu, berurutan — bukan paralel), jadi tepat satu id (atau tak ada) yang
//    dipegang pada satu waktu.

import {
  type CredentialStore,
  candidateCredentials,
  createCredentialStore,
} from '@countrylock/credentials/pool';

export interface CredentialAttempt {
  /** 0 = kredensial bawaan profil Merk; >= 1 = entri antrean. */
  id: number;
  username: string;
  password: string;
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
  /**
   * Entri antrean yang masih berlaku (TTL sudah disaring, sama dengan `count()`) untuk `credentials.list` (Task 15).
   * Sandi ASLI apa adanya (keputusan pemilik produk 2026-12-07) — TIDAK seperti `onChange`/`count` yang hanya jumlah.
   */
  list(): CredentialAttempt[];
  /**
   * Mengganti username/password entri ber-`id` (Task 15). `false` bila `id` tak ada, sedang dipegang PER-ID (butir
   * 71: oleh mesin Multi atau percobaan Tunggal yang berjalan), atau `c` kosong. Sandi ASLI dari renderer apa adanya.
   */
  update(id: number, c: { username: string; password: string }): boolean;
  /** Membuang entri ber-`id` (Task 15). `false` bila `id` tak ada atau sedang dipegang PER-ID (butir 71). */
  remove(id: number): boolean;
  /**
   * Jalur Tunggal (butir 71): tandai `id` sedang dicoba — ditolak ubah/hapus sampai `releaseSingleAttempt()`.
   * Panggilan berikutnya menggantikan `id` yang ditandai sebelumnya (satu percobaan per waktu, berurutan).
   */
  holdSingleAttempt(id: number): void;
  /** Lepas penandaan `holdSingleAttempt` (dipanggil `finally` tiap percobaan, bukan di akhir seluruh permintaan). */
  releaseSingleAttempt(): void;
}

export function createCredentialPool(deps: CredentialPoolDeps): CredentialPool {
  const inner = createCredentialStore(deps.now);
  let lastCount = 0;
  // Himpunan id TERAKHIR yang dikirim mesin Multi sendiri ke `store.count`/`store.prune` (lihat komentar atas
  // berkas ini, butir 71) — ditangkap, bukan dihitung ulang, agar `engine.ts` tak tersentuh (N2).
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
    // `candidateCredentials(null, ...)` sudah menyaring TTL dan mengembalikan bentuk {id,username,password} persis.
    list: () => candidateCredentials(null, inner, deps.now()),
    update: (id, c) => store.update(id, c, deps.now(), heldIds()),
    remove: (id) => store.remove(id, heldIds()),
    holdSingleAttempt(id) {
      singleAttemptId = id;
    },
    releaseSingleAttempt() {
      singleAttemptId = null;
    },
  };
}
