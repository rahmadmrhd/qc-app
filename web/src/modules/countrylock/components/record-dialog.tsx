import type { DesktopCatalogDto } from '@shared/desktop-catalog';
import { QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { memo, useMemo, useRef } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { RecordPage } from '@/modules/serial/components/record-page';
import type { DraftControl } from '@/modules/serial/lib/draft';
import { OfflineCatalogQueryClient } from '../lib/catalog-options';

/** Klien query yang jatuh ke katalog offline tersinkron saat server tak terjangkau. */
function useCatalogClient(catalog: DesktopCatalogDto | null) {
  const parentClient = useQueryClient();
  const catalogRef = useRef<DesktopCatalogDto | null>(catalog);
  catalogRef.current = catalog;
  const hasCatalog = catalog !== null;
  return useMemo(
    () =>
      hasCatalog
        ? new OfflineCatalogQueryClient(parentClient, () => catalogRef.current)
        : parentClient,
    [parentClient, hasCatalog],
  );
}

/**
 * Daftar draft dari form Catat Serial (komponen dan aksi yang sama) untuk tab Draft Serial. Di-`memo`: halaman Country
 * Lock dirender ulang tiap ping.
 */
export const DraftRecordList = memo(function DraftRecordList({
  rows,
  replace,
  saveFailed,
  proof,
  catalog,
  active,
}: DraftControl & { catalog: DesktopCatalogDto | null; active: boolean }) {
  const client = useCatalogClient(catalog);
  return (
    <QueryClientProvider client={client}>
      <RecordPage listOnly hideTitle active={active} draft={{ rows, replace, saveFailed, proof }} />
    </QueryClientProvider>
  );
});

/**
 * Form Catat Serial Number dalam dialog (keputusan pemilik 2026-11-19): komponen yang sama dengan halaman web, tetapi tabel
 * miliknya adalah draft desktop (`draft`), jadi menutup dialog tidak membuang apa pun. Daftar draft yang sama juga tampil
 * di tab "Draft Serial" panel bawah halaman Country Lock.
 *
 * Antrean foto bukti milik pemilik draft (`draft.proof`), jadi menutup dialog tidak membatalkan unggahan.
 */
export function RecordDialog({
  open,
  onOpenChange,
  draft,
  catalog = null,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  draft: DraftControl;
  /** Potret katalog offline tersinkron (termasuk definisi Form QC); `null` = belum tersinkron, tanpa fallback offline. */
  catalog?: DesktopCatalogDto | null;
}) {
  const client = useCatalogClient(catalog);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="full-on-phone" className="h-[calc(100dvh-2rem)] sm:max-w-6xl">
        <DialogHeader>
          <DialogTitle>Catat Serial Number</DialogTitle>
          <DialogDescription>
            Serial hasil inject sudah masuk ke tabel di bawah dan tidak dapat diubah. Tambahkan
            serial lain bila perlu, lalu Simpan untuk mengunggahnya ke Daftar Serial Number.
          </DialogDescription>
        </DialogHeader>
        {/* Semua baris tersimpan = dialog menutup sendiri; bila ada yang gagal, dialog tetap terbuka untuk diperbaiki. */}
        <QueryClientProvider client={client}>
          <RecordPage hideTitle draft={draft} onAllSaved={() => onOpenChange(false)} />
        </QueryClientProvider>
      </DialogContent>
    </Dialog>
  );
}
