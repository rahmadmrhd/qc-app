/** Berkas yang dipilih atau dijatuhkan beserta folder relatifnya di dalam pilihan ('' = lepas, tanpa folder). */
export interface PickedFile {
  file: File;
  folder: string;
}

export interface DroppedFiles {
  files: PickedFile[];
  /** Ada entri yang tak dapat dibaca peramban. */
  failed: boolean;
  /** Batas `ENTRY_LIMIT` tercapai dan masih ada entri yang tidak dibaca. */
  truncated: boolean;
}

/** Bagian `FileSystemEntry` yang dipakai; dipersempit agar pembacaan folder dapat diuji tanpa peramban. */
export interface EntryLike {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  file?: (ok: (file: File) => void, fail?: (error: unknown) => void) => void;
  createReader?: () => {
    readEntries: (ok: (entries: EntryLike[]) => void, fail?: (error: unknown) => void) => void;
  };
}

/** Batas pembacaan satu gelombang: pelindung bila yang dijatuhkan folder raksasa. */
export const ENTRY_LIMIT = 1000;

const join = (folder: string, name: string): string => (folder === '' ? name : `${folder}/${name}`);

/** Membaca entri seret-lepas secara rekursif, mempertahankan susunan foldernya. */
export async function readEntryTree(
  entries: readonly EntryLike[],
  limit = ENTRY_LIMIT,
): Promise<DroppedFiles> {
  const files: PickedFile[] = [];
  let failed = false;
  let truncated = false;
  const walk = async (entry: EntryLike, folder: string): Promise<void> => {
    if (files.length >= limit) {
      truncated = true;
      return;
    }
    try {
      if (entry.isFile) {
        const file = await new Promise<File>((resolve, reject) => {
          if (entry.file) entry.file(resolve, reject);
          else reject(new Error('Entri berkas tanpa isi'));
        });
        files.push({ file, folder });
        return;
      }
      const reader = entry.createReader?.();
      if (!reader) return;
      // `readEntries` memberi isi bertahap (Chrome: 100 per panggilan) sampai gelombang kosong.
      for (;;) {
        const batch = await new Promise<EntryLike[]>((resolve, reject) =>
          reader.readEntries(resolve, reject),
        );
        if (batch.length === 0) break;
        if (files.length >= limit) {
          truncated = true;
          break;
        }
        for (const child of batch) await walk(child, join(folder, entry.name));
      }
    } catch {
      failed = true;
    }
  };
  for (const entry of entries) await walk(entry, '');
  return { files, failed, truncated };
}

/**
 * Isi sebuah peristiwa `drop`, folder ikut dibaca. Entri diambil SEKARANG (sinkron): peramban mengosongkan
 * `DataTransfer` begitu penangannya selesai. Tanpa `webkitGetAsEntry` hanya berkas lepas yang terbaca.
 */
export function readDropped(transfer: DataTransfer): Promise<DroppedFiles> {
  const entries = Array.from(transfer.items ?? [])
    .map((item) => item.webkitGetAsEntry?.() as EntryLike | null | undefined)
    .filter((entry): entry is EntryLike => entry !== null && entry !== undefined);
  if (entries.length > 0) return readEntryTree(entries);
  return Promise.resolve({
    files: pickedFromFiles(Array.from(transfer.files)),
    failed: false,
    truncated: false,
  });
}

/** Hasil `<input type="file">`: pilihan folder membawa jalurnya di `webkitRelativePath`. */
export function pickedFromFiles(files: readonly File[]): PickedFile[] {
  return files.map((file) => {
    const relative = file.webkitRelativePath ?? '';
    const slash = relative.lastIndexOf('/');
    return { file, folder: slash < 0 ? '' : relative.slice(0, slash) };
  });
}
