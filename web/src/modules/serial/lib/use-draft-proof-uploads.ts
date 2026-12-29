import { SERIAL_PROOF_LIMITS } from '@shared/serials';
import { useCallback, useMemo, useRef, useState } from 'react';
import { useUnsavedChanges } from '@/app/pwa/unsaved-changes';
import type { BackgroundUploads } from '@/components/file-dialog/use-background-uploads';
import { clearOutcome, type RowsUpdate } from './draft';
import { type ProofSession, useProofSinks, useProofUploads } from './use-proof-uploads';

export interface DraftProofUploads {
  uploads: BackgroundUploads;
  /** Antrean yang sama untuk dialog pemegang foto (penerima dipasang lewat `attach`). */
  session: ProofSession;
  /** Tampilan yang sedang menyimpan draft ini (tokennya), atau `null`. Tampilan lain ikut terkunci. */
  saver: object | null;
  /** Mengambil kunci simpan; `false` = tampilan lain (juga yang sudah dilepas) masih menyimpan. */
  lockSave(token: object): boolean;
  unlockSave(token: object): void;
}

/**
 * Antrean unggah foto bukti milik satu draft: dipasang di pemilik draft (halaman Country Lock, atau `RecordPage` sendiri di
 * web), bukan di tampilannya, supaya melepas tampilan tak membatalkan unggahan. Foto selesai menempel ke baris pemiliknya
 * (`clientId`); pemilik yang bukan baris (dialog) diteruskan ke penerimanya.
 */
export function useDraftProofUploads(update: (change: RowsUpdate) => void): DraftProofUploads {
  const sinks = useProofSinks();
  const uploads = useProofUploads({
    onAdd: (owner, photo) => {
      let outcome: 'added' | 'full' | 'no-row' = 'no-row';
      update((rows) => {
        const target = rows.find((row) => row.clientId === owner);
        if (!target) return rows;
        // Baris penuh: hasil dibuang di server oleh hook.
        if (target.proofPhotos.length >= SERIAL_PROOF_LIMITS.perEntryMax) {
          outcome = 'full';
          return rows;
        }
        outcome = 'added';
        return rows.map((row) =>
          row.clientId === owner
            ? { ...clearOutcome(row), proofPhotos: [...row.proofPhotos, photo] }
            : row,
        );
      });
      // `outcome` ditulis di dalam updater (dijalankan sinkron), tak terlihat analisis tipe.
      if ((outcome as string) === 'no-row') return sinks.deliver(owner, photo) ?? false;
      return (outcome as string) === 'added';
    },
  });
  // Berjalan sudah terhitung penulisan (`runBusy` di antrean); yang gagal = isian yang belum beres.
  useUnsavedChanges(uploads.hasFailed);
  const [saver, setSaver] = useState<object | null>(null);
  const saverRef = useRef<object | null>(null);
  const lockSave = useCallback((token: object) => {
    // Juga menolak token yang sama: klik Simpan kedua tak boleh berbagi (lalu melepas) kunci yang pertama.
    if (saverRef.current !== null) return false;
    saverRef.current = token;
    setSaver(token);
    return true;
  }, []);
  const unlockSave = useCallback((token: object) => {
    if (saverRef.current !== token) return;
    saverRef.current = null;
    setSaver(null);
  }, []);
  return useMemo(
    () => ({
      uploads,
      session: { uploads, attach: sinks.attach },
      saver,
      lockSave,
      unlockSave,
    }),
    [uploads, sinks, saver, lockSave, unlockSave],
  );
}
