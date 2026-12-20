/** Driver penyimpanan berkas: `drive` (Google Drive) atau `local` (disk server, `FILES_DIR`). */
export type FileStorage = 'drive' | 'local';

/** Rentang byte (indeks mulai dan akhir, KEDUANYA termasuk, seperti header `Range: bytes=a-b`). */
export interface FileRange {
  start: number;
  end: number;
}

export interface PutOptions {
  /** Drive: tipe isi (bawaan `application/octet-stream`). Lokal: diabaikan (tipe selalu dari kolom `mime`). */
  mime?: string;
  /** Ukuran yang diharapkan; tidak sama dengan byte yang tertulis = galat dan tidak ada berkas tersisa (lokal). */
  size?: number;
  /** Lokal: MD5 heksadesimal yang diharapkan dari byte yang tertulis; beda = galat SEBELUM berkas diberi nama akhir. */
  md5?: string;
}

export interface StoredFile {
  /** Penunjuk yang disimpan pemanggil: lokal = kunci itu sendiri, Drive = id berkas Drive. */
  ref: string;
  size: number;
  /** Hanya Drive (MD5 hasil hitung Drive). */
  md5?: string;
}

export interface FileRead {
  /** Tipe isi bila driver mengetahuinya (Drive); lokal tidak menyimpannya (pemanggil memakai kolom `mime`). */
  mime?: string;
  /** Ukuran SELURUH berkas (bukan hanya rentang yang dialirkan). */
  size: number;
  /** Rentang yang benar-benar dialirkan bila diminta `range` (akhir sudah dijepit ke ukuran berkas). */
  range?: FileRange;
  body: ReadableStream<Uint8Array>;
}

export interface DeleteOptions {
  /** Hanya Drive: hapus PERMANEN (`deleteFile`); bawaan ke sampah (`trashFile`). Lokal selalu permanen. */
  permanent?: boolean;
}

/**
 * Satu antarmuka untuk dua penyimpanan berkas (spek penyimpanan berkas lokal 2026-12-20 §3.1). `put(key, ...)`:
 * lokal = `key` adalah id berkas (ULID) atau sha256 blob dan menjadi `ref`; Drive = `key` hanya nama berkas dan `ref`
 * adalah id yang diberikan Drive. Semua metode lain menerima `ref`.
 */
export interface FileStore {
  readonly storage: FileStorage;
  put(
    key: string,
    data: Uint8Array | ReadableStream<Uint8Array>,
    options?: PutOptions,
  ): Promise<StoredFile>;
  /** `null` bila berkas tidak ada. Rentang yang tak sah = galat (pemanggil memeriksa ukuran lebih dulu). */
  get(ref: string, range?: FileRange): Promise<FileRead | null>;
  /** Aman bila berkas sudah tidak ada. */
  delete(ref: string, options?: DeleteOptions): Promise<void>;
  exists(ref: string): Promise<boolean>;
}

export interface DiskSpace {
  totalBytes: number;
  freeBytes: number;
}

/** Driver lokal: tambahan yang hanya bermakna untuk disk server. */
export interface LocalFileStore extends FileStore {
  readonly storage: 'local';
  /** Akar penyimpanan (`FILES_DIR`). */
  readonly root: string;
  /** Jalur hasil resize `derived/<id>/<lebar>.webp`; `id` harus ULID dan `width` bilangan bulat positif. */
  derivedPath(id: string, width: number): string;
  /** Menulis hasil resize secara atomik (`.partial` lalu rename). Menimpa bila sudah ada. */
  putDerived(id: string, width: number, bytes: Uint8Array): Promise<void>;
  /** Hasil resize tersimpan; `null` bila belum dibuat. */
  getDerived(id: string, width: number): Promise<Uint8Array | null>;
  /** Membuang semua hasil resize satu berkas (tanpa menyentuh berkas aslinya); aman bila tak ada. */
  deleteDerived(id: string): Promise<void>;
  /** Semua blob (`blobs/<xx>/<sha256>`) beserta waktu ubah terakhirnya (epoch ms); untuk penyapu yatim. */
  listBlobs(): Promise<{ sha256: string; modifiedAt: number }[]>;
  /** Sisa ruang filesystem tempat `root` berada (folder dibuat bila belum ada). */
  diskSpace(): Promise<DiskSpace>;
}
