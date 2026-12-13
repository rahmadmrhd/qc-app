import type { ClFileDto } from '@shared/contract';

/**
 * Keterangan "dipakai oleh" untuk berkas router: firmware (Merk / kode) yang skripnya merujuk `/temp/<jalur berkas>`,
 * langsung atau lewat berkas teks router. Hanya untuk berkas role `router` (server tidak mengisi `usedBy` untuk berkas
 * lain); kosong berarti berkas itu tidak ikut bundel (spek 2026-12-05 §5.8).
 */
export function UsedBy({ file }: { file: Pick<ClFileDto, 'role' | 'usedBy'> }) {
  if (file.role !== 'router' || file.usedBy === undefined) return null;
  return (
    <span className="text-xs text-muted-foreground">
      {file.usedBy.length === 0
        ? 'Tidak ikut bundel: belum dirujuk skrip atau berkas router yang dipakai'
        : `Dipakai oleh: ${file.usedBy.join(', ')}`}
    </span>
  );
}
