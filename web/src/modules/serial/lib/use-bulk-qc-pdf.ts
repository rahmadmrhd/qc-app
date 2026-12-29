import { useState } from 'react';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { describeError } from '@/lib/api/describe-error';
import { saveFileDownload } from '@/modules/qrcode/lib/download';
import { printPdfBlob } from './use-qc-result-actions';

/** Semua PDF (berisi foto) dan gabungannya ditahan di memori peramban, jadi jumlahnya dibatasi. */
export const BULK_PDF_MAX = 50;
const PROGRESS_TOAST_ID = 'bulk-qc-pdf';

export interface BulkPdfTarget {
  /** Id hasil Form QC (`serialQcResults.pdf`). */
  id: string;
  serial: string;
}

export interface MergedPdf {
  bytes: Uint8Array | null;
  merged: number;
  /** Serial yang PDF-nya tak dapat diambil atau dibaca; sisanya tetap digabung. */
  failed: string[];
  error: unknown;
}

/** Mengambil PDF satu per satu lalu menggabungkannya menurut urutan `targets`. `pdf-lib` dimuat hanya saat dipakai. */
export async function mergeQcPdfs(
  targets: readonly BulkPdfTarget[],
  onProgress?: (done: number) => void,
): Promise<MergedPdf> {
  const { PDFDocument } = await import('pdf-lib');
  const out = await PDFDocument.create();
  const failed: string[] = [];
  let error: unknown = null;
  for (const [index, target] of targets.entries()) {
    onProgress?.(index);
    try {
      const file = await api('serialQcResults.pdf', { id: target.id });
      const source = await PDFDocument.load(file.bytes);
      for (const page of await out.copyPages(source, source.getPageIndices())) out.addPage(page);
    } catch (cause) {
      failed.push(target.serial);
      error = cause;
    }
  }
  const merged = targets.length - failed.length;
  return { bytes: merged > 0 ? await out.save() : null, merged, failed, error };
}

/** Cetak atau unduh PDF hasil QC banyak serial sekaligus sebagai SATU berkas gabungan. */
export function useBulkQcPdf() {
  const [busy, setBusy] = useState<'print' | 'download' | null>(null);
  async function run(kind: 'print' | 'download', targets: readonly BulkPdfTarget[]) {
    if (busy !== null || targets.length === 0 || targets.length > BULK_PDF_MAX) return;
    setBusy(kind);
    try {
      const result = await mergeQcPdfs(targets, (done) =>
        toast.loading(`Menyiapkan PDF ${done + 1}/${targets.length}…`, { id: PROGRESS_TOAST_ID }),
      );
      if (!result.bytes) {
        toast.error(describeError(result.error));
        return;
      }
      if (kind === 'print') {
        printPdfBlob(new Blob([result.bytes as BlobPart], { type: 'application/pdf' }));
      } else {
        saveFileDownload({
          bytes: result.bytes,
          mime: 'application/pdf',
          filename: `hasil-qc-${result.merged}-serial.pdf`,
        });
      }
      if (result.failed.length > 0) {
        toast.warning(`${result.failed.length} PDF tidak ikut: ${result.failed.join(', ')}`);
      }
    } catch (error) {
      toast.error(describeError(error));
    } finally {
      toast.dismiss(PROGRESS_TOAST_ID);
      setBusy(null);
    }
  }
  return { busy, run };
}
