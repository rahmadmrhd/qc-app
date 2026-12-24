// Isi tab "Draft Serial" panel bawah: daftar serial hasil inject yang belum diunggah, dengan cari, ubah, dan hapus (`DraftSummary`
// lama dipecah menjadi komponen ruang kerja ini; Task 9 menghapus pemakaian lama, TETAPI kolom Business Unit/Lokasi
// dan `note` beralasan (belum masuk / tanpa izin) tetap diPORT dari `DraftSummary` lama — lihat
// `git show HEAD:web/src/modules/countrylock/components/draft-summary.tsx`; ditemukan regresi lewat
// `country-lock-catat.test.tsx` dan `catalog-use.test.tsx` saat menulis ulang `country-lock-page.test.tsx`, Task 9).
// Baris `needsRecheck` (butir 64, Review Focus 8: tahap `verifying` yang gagal SETELAH SN diketahui) tetap tampil,
// ditandai, TIDAK pernah hilang — kolom "Status" BARU ini (menggantikan "Status" centang biasa `DraftSummary` tak
// punya) adalah tambahan Task 9 yang disengaja, bukan regresi.

import { ClipboardList, Pencil, Trash2 } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ConfirmRemoveDialog } from '@/modules/serial/components/confirm-remove-dialog';

export interface DraftRow {
  id: string;
  serial: string;
  type: string;
  bu: string;
  location: string;
  source: string;
  needsRecheck?: boolean;
  /** Foto bukti yang ikut dibuang bila baris dihapus. */
  photoCount?: number;
}

/** Baris yang dirender sekaligus; draft bisa sampai 1.000 baris. Pencarian tetap mencakup semuanya. */
const PAGE = 100;

/** Tanpa beda huruf besar; serial juga cocok tanpa pemisah MAC (disimpan polos di draft). */
function matches(row: DraftRow, query: string): boolean {
  const text = query.trim().toLowerCase();
  if (text === '') return true;
  const plain = text.replace(/[:.\-\s]/g, '');
  return (
    (plain !== '' && row.serial.toLowerCase().includes(plain)) ||
    [row.type, row.bu, row.location, row.source].some((v) => v.toLowerCase().includes(text))
  );
}

export function DraftTable({
  rows,
  canRecord,
  note,
  onRecord,
  onEdit,
  onRemove,
}: {
  rows: readonly DraftRow[];
  canRecord: boolean;
  /** Alasan singkat di bawah judul (lihat `country-lock-page.tsx`, `draftNote`): beda bunyi saat `canRecord` dan
   *  saat tidak (belum masuk vs. sudah masuk tanpa izin `serial: edit`). */
  note: string;
  onRecord: () => void;
  /** Membuka form ubah baris (butuh `canRecord`: form memuat data server). */
  onEdit: (id: string) => void;
  onRemove: (id: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [removing, setRemoving] = useState<DraftRow | null>(null);
  const onEditRef = useRef(onEdit);
  onEditRef.current = onEdit;
  const shown = useMemo(() => rows.filter((row) => matches(row, query)), [rows, query]);
  // Halaman Country Lock dirender ulang tiap ping; badan tabel (bisa 1.000 baris) hanya bila isinya berubah.
  const body = useMemo(
    () =>
      shown.slice(0, limit).map((row) => (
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
          <td className="px-2 py-1">
            <div className="flex items-center gap-1">
              {/* Tombol polos: draft bisa 1.000 baris, tooltip per tombol membuatnya berat. */}
              {canRecord ? (
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  color="primary"
                  aria-label={`Ubah ${row.serial}`}
                  title="Ubah"
                  onClick={() => onEditRef.current(row.id)}
                >
                  <Pencil />
                </Button>
              ) : null}
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                color="destructive"
                aria-label={`Hapus ${row.serial}`}
                title="Hapus"
                onClick={() => setRemoving(row)}
              >
                <Trash2 />
              </Button>
            </div>
          </td>
        </tr>
      )),
    [shown, limit, canRecord],
  );
  return (
    <section
      aria-label="Draft Serial"
      className="flex h-full min-h-0 flex-col gap-2 overflow-hidden p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">Draft Serial ({rows.length} baris)</h2>
        <div className="flex flex-wrap items-center gap-2">
          {rows.length > 0 ? (
            <Input
              type="search"
              aria-label="Cari di draft"
              placeholder="Cari serial, Tipe, BU, lokasi"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="h-8 w-56"
            />
          ) : null}
          {canRecord ? (
            <Button type="button" size="sm" onClick={onRecord}>
              <ClipboardList />
              Catat Serial Number
            </Button>
          ) : null}
        </div>
      </div>
      <p role="status" className="text-sm text-muted-foreground">
        {note}
      </p>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">Belum ada serial di draft.</p>
      ) : shown.length === 0 ? (
        <p className="text-sm text-muted-foreground">Tidak ada serial yang cocok.</p>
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
                <th scope="col" className="px-2 py-1 font-medium">
                  Aksi
                </th>
              </tr>
            </thead>
            <tbody>{body}</tbody>
          </table>
          {shown.length > limit ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              color="primary"
              className="my-2"
              onClick={() => setLimit(limit + PAGE)}
            >
              Tampilkan lagi ({shown.length - limit} baris lain)
            </Button>
          ) : null}
        </div>
      )}
      <ConfirmRemoveDialog
        open={removing !== null}
        count={1}
        photoCount={removing?.photoCount ?? 0}
        onConfirm={() => {
          if (removing) onRemove(removing.id);
          setRemoving(null);
        }}
        onCancel={() => setRemoving(null)}
      />
    </section>
  );
}
