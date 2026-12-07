// Isi tab "Draft Serial" panel bawah: daftar hanya-baca serial hasil inject yang belum diunggah (`DraftSummary`
// lama dipecah menjadi komponen ruang kerja ini; Task 9 menghapus pemakaian lama). Baris `needsRecheck` (butir 64,
// Review Focus 8: tahap `verifying` yang gagal SETELAH SN diketahui) tetap tampil, ditandai, TIDAK pernah hilang.

import { ClipboardList } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

export interface DraftRow {
  id: string;
  serial: string;
  type: string;
  source: string;
  needsRecheck?: boolean;
}

export function DraftTable({
  rows,
  canRecord,
  onRecord,
}: {
  rows: readonly DraftRow[];
  canRecord: boolean;
  onRecord: () => void;
}) {
  return (
    <section
      aria-label="Draft Serial"
      className="flex h-full min-h-0 flex-col gap-2 overflow-hidden p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">Draft Serial ({rows.length} baris)</h2>
        {canRecord ? (
          <Button type="button" size="sm" onClick={onRecord}>
            <ClipboardList />
            Catat Serial Number
          </Button>
        ) : null}
      </div>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">Belum ada serial di draft.</p>
      ) : (
        <div className="min-h-0 flex-1 overflow-auto">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Draft serial hasil inject, belum diunggah</caption>
            <thead>
              <tr className="border-b text-xs text-muted-foreground">
                <th scope="col" className="px-2 py-1 font-medium">
                  Serial
                </th>
                <th scope="col" className="px-2 py-1 font-medium">
                  Tipe
                </th>
                <th scope="col" className="px-2 py-1 font-medium">
                  Sumber
                </th>
                <th scope="col" className="px-2 py-1 font-medium">
                  Status
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="border-b last:border-0">
                  <td className="px-2 py-1 font-mono">{row.serial}</td>
                  <td className="px-2 py-1">{row.type || '—'}</td>
                  <td className="px-2 py-1">{row.source || '—'}</td>
                  <td className="px-2 py-1">
                    {row.needsRecheck ? (
                      <Badge variant="soft" color="warning">
                        Perlu dicek ulang
                      </Badge>
                    ) : (
                      <Badge variant="soft" color="success">
                        Tersimpan
                      </Badge>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
