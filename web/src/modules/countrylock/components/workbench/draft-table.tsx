// Isi tab "Draft Serial" panel bawah: daftar hanya-baca serial hasil inject yang belum diunggah (`DraftSummary`
// lama dipecah menjadi komponen ruang kerja ini; Task 9 menghapus pemakaian lama, TETAPI kolom Business Unit/Lokasi
// dan `note` beralasan (belum masuk / tanpa izin) tetap diPORT dari `DraftSummary` lama — lihat
// `git show HEAD:web/src/modules/countrylock/components/draft-summary.tsx`; ditemukan regresi lewat
// `country-lock-catat.test.tsx` dan `catalog-use.test.tsx` saat menulis ulang `country-lock-page.test.tsx`, Task 9).
// Baris `needsRecheck` (butir 64, Review Focus 8: tahap `verifying` yang gagal SETELAH SN diketahui) tetap tampil,
// ditandai, TIDAK pernah hilang — kolom "Status" BARU ini (menggantikan "Status" centang biasa `DraftSummary` tak
// punya) adalah tambahan Task 9 yang disengaja, bukan regresi.

import { ClipboardList } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

export interface DraftRow {
  id: string;
  serial: string;
  type: string;
  bu: string;
  location: string;
  source: string;
  needsRecheck?: boolean;
}

export function DraftTable({
  rows,
  canRecord,
  note,
  onRecord,
}: {
  rows: readonly DraftRow[];
  canRecord: boolean;
  /** Alasan singkat di bawah judul (lihat `country-lock-page.tsx`, `draftNote`): beda bunyi saat `canRecord` dan
   *  saat tidak (belum masuk vs. sudah masuk tanpa izin `serial: edit`). */
  note: string;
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
      <p role="status" className="text-sm text-muted-foreground">
        {note}
      </p>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">Belum ada serial di draft.</p>
      ) : (
        <div className="relative isolate min-h-0 flex-1 overflow-auto">
          <table className="w-full border-separate border-spacing-0 text-left text-sm [&_td]:border-b [&_th]:border-b [&_tbody_tr:last-child_td]:border-b-0">
            <caption className="sr-only">Draft serial hasil inject, belum diunggah</caption>
            <thead className="[&_th]:sticky [&_th]:top-0 [&_th]:z-10 [&_th]:bg-muted">
              <tr className="text-xs text-muted-foreground">
                <th scope="col" className="px-2 py-1 font-medium">
                  Serial
                </th>
                <th scope="col" className="px-2 py-1 font-medium">
                  Tipe
                </th>
                <th scope="col" className="px-2 py-1 font-medium">
                  Business Unit
                </th>
                <th scope="col" className="px-2 py-1 font-medium">
                  Lokasi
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
                <tr key={row.id}>
                  <td className="px-2 py-1 font-mono">{row.serial}</td>
                  <td className="px-2 py-1">{row.type || '—'}</td>
                  <td className="px-2 py-1">{row.bu || '—'}</td>
                  <td className="px-2 py-1">{row.location || '—'}</td>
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
