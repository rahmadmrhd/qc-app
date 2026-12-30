import { useEffect, useRef } from 'react';
import { toast } from 'sonner';
import type { BackgroundUploads } from '@/components/file-dialog/use-background-uploads';
import type { StagingRow } from '@/modules/serial/lib/draft';

/**
 * Inject ulang dapat memberi baris `clientId` baru, sedangkan unggahan foto dikunci ke `clientId` lama: tanpa dibatalkan,
 * foto selesai hilang diam-diam dan yang gagal menahan Simpan tanpa baris untuk membuangnya.
 */
export function useDropDetachedUploads(
  rows: readonly Pick<StagingRow, 'clientId' | 'serial'>[],
  uploads: {
    entries: readonly Pick<BackgroundUploads['entries'][number], 'owner'>[];
    cancelOwner: BackgroundUploads['cancelOwner'];
  },
): void {
  const previousRef = useRef(rows);
  useEffect(() => {
    const previous = previousRef.current;
    previousRef.current = rows;
    const ids = new Set(rows.map((row) => row.clientId));
    const serials = new Set(rows.map((row) => row.serial));
    for (const row of previous) {
      if (ids.has(row.clientId) || !serials.has(row.serial)) continue;
      if (!uploads.entries.some((entry) => entry.owner === row.clientId)) continue;
      uploads.cancelOwner(row.clientId);
      toast.warning(`Unggahan foto ${row.serial} dibatalkan karena di-inject ulang`, {
        description: 'Tambahkan lagi fotonya.',
        duration: 10_000,
      });
    }
  }, [rows, uploads]);
}
