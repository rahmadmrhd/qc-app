import type { ClFileDto, SaveClFileInput } from '@shared/contract';
import { api } from '@/lib/api';
import { baseNameOf, type FileArea } from './file-tree';
import { uploadBinary } from './upload-chunks';
import type { StagedFile, UploadPlanRow } from './upload-stage';

export interface SaveStagedOptions {
  signal: AbortSignal;
  /** Bagian yang sudah terkirim, 0..1 (hanya unggahan bertahap). */
  onProgress: (fraction: number) => void;
}

/**
 * Mengirim satu baris daftar unggah menurut rencananya. Router jump: berkas dari komputer dikirim apa adanya (byte demi
 * byte, spek §7.6); isi yang ditulis atau disunting dikirim sebagai teks. Komputer: skrip teks tanpa BOM, karena skrip
 * dikirim ke perangkat baris demi baris. Timpa membawa revisi yang ditimpa; biner yang ada tetap biner.
 */
export async function saveStagedFile(
  item: StagedFile,
  row: UploadPlanRow,
  area: FileArea,
  { signal, onProgress }: SaveStagedOptions,
): Promise<ClFileDto> {
  const replaced = row.action === 'overwrite' ? row.existing : null;
  const upload = (file: File) =>
    uploadBinary(file, row.target, {
      signal,
      // Timpa membawa berkas dan revisi yang dilihat; selain itu berkas baru yang tak boleh menimpa apa pun.
      ...(replaced === null
        ? { baseSeq: 0 }
        : { replaceFileId: replaced.id, baseSeq: replaced.headRev }),
      onProgress: (sent, total) => onProgress(sent / total),
    });
  if (area === 'router' && item.file !== null) return upload(item.file);
  if (item.text === null) throw new Error('Area Komputer hanya berisi teks');
  const text = area === 'computer' ? item.text.replace(/^\uFEFF/, '') : item.text;
  if (replaced?.kind === 'binary') return upload(new File([text], baseNameOf(row.target)));

  const role = replaced?.role ?? (area === 'router' ? 'router' : 'script');
  const input: SaveClFileInput =
    replaced === null
      ? {
          path: row.target,
          role,
          text,
          message: area === 'router' ? 'Berkas dibuat' : 'Skrip dibuat',
        }
      : {
          path: row.target,
          role,
          text,
          message: 'Diganti lewat unggah',
          baseSeq: replaced.headRev,
          expectedUpdatedAt: replaced.updatedAt,
        };
  return api('clFiles.save', input);
}
