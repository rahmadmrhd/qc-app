// Kolam kredensial tambahan bersama di proses utama (spek ruang kerja 2026-12-07 §5.10, jembatan v17). SATU kolam dipakai
// mesin Multi (lewat `credentialStore`) dan jalur Tunggal (`device.readInfo`/`inject.run` tanpa kredensial dari renderer).
// Sandi hanya hidup di sini: ke renderer hanya jumlah entri (`onChange`/`count`), tak pernah isi, ID, atau sandi.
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
}

export function createCredentialPool(deps: CredentialPoolDeps): CredentialPool {
  const inner = createCredentialStore(deps.now);
  let lastCount = 0;

  const notify = (): void => {
    const count = inner.count({ now: deps.now() });
    if (count === lastCount) return;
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
  };
}
