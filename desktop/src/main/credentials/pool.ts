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
  /**
   * Ada perangkat APA PUN yang memegang kredensial antrean saat ini (batch Multi berjalan — perangkat Menunggu/Ping/
   * FetchingInfo sudah memegang `credentialId`-nya walau belum diantrekan/inject — ATAU inject Tunggal berjalan).
   * Dipakai "held" oleh `update`/`remove` (Task 15): tanpa ini SEMUA entri diperlakukan tak dipegang (kosong), cocok
   * untuk tes yang tak peduli penjagaan ini. Bawaan: `() => false`.
   */
  busy?(): boolean;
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
   * Mengganti username/password entri ber-`id` (Task 15). `false` bila `id` tak ada, sedang dipegang (`deps.busy()`),
   * atau `c` kosong. Sandi ASLI dari renderer apa adanya.
   */
  update(id: number, c: { username: string; password: string }): boolean;
  /** Membuang entri ber-`id` (Task 15). `false` bila `id` tak ada atau sedang dipegang (`deps.busy()`). */
  remove(id: number): boolean;
}

export function createCredentialPool(deps: CredentialPoolDeps): CredentialPool {
  const inner = createCredentialStore(deps.now);
  let lastCount = 0;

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
      const changed = inner.prune(held, now);
      if (changed) notify();
      return changed;
    },
    retain(keep) {
      inner.retain(keep);
      notify();
    },
    count: (opts) => inner.count(opts),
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

  // Semua id antrean saat ini "held" bila `deps.busy()`: tanpa akses per-perangkat ke id yang sedang dicoba (mesin
  // Multi, `countrylock/src/multi/engine.ts`, sengaja tidak disentuh — N2), ini lebih kasar daripada per-id tetapi
  // aman ke arah yang benar (menolak ubah/hapus, bukan mengizinkannya) selagi percobaan mana pun bisa memakai
  // kredensial mana pun di antrean.
  const heldIds = (): ReadonlySet<number> =>
    deps.busy?.() ? new Set(inner.entries().map((e) => e.id)) : new Set();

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
  };
}
