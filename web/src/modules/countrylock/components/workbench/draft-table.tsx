// Isi tab "Draft Serial" panel bawah: serial draft yang belum diunggah, dengan cari, ubah, dan hapus. Sel, status
// baris, dan lencananya sama dengan tabel form Catat Serial (`staging-table.tsx`). Tabel ini hanya baca dan tanpa
// permintaan server, jadi tetap tampil saat belum masuk; mengubah baris lewat form "Ubah baris".

import type { CatalogItemDto } from '@shared/desktop-catalog';
import { proofMinimumOf, serialsOf } from '@shared/serials';
import { ClipboardList, Pencil, Trash2 } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { ClampedText } from '@/components/clamped-text';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { ConfirmRemoveDialog } from '@/modules/serial/components/confirm-remove-dialog';
import {
  ItemCell,
  QcState,
  rowStatus,
  TONE_CLASS,
} from '@/modules/serial/components/staging-table';
import type { StagingRow } from '@/modules/serial/lib/draft';
import { serialLabel } from '@/modules/serial/lib/labels';

/** Baris yang dirender sekaligus; draft bisa sampai 1.000 baris. Pencarian tetap mencakup semuanya. */
const PAGE = 100;

const COLUMNS = [
  'Serial',
  'Tipe',
  'Form QC',
  'Lolos QC',
  'Lokasi dan tanggal uji',
  'Foto',
  'Sumber',
  'Hasil',
  'Aksi',
];

const sourceLabel = (row: StagingRow) => (row.source === 'countrylock' ? 'Country Lock' : 'Manual');

/** Tanpa beda huruf besar; serial juga cocok tanpa pemisah MAC (disimpan polos di draft). */
function matches(row: StagingRow, query: string): boolean {
  const text = query.trim().toLowerCase();
  if (text === '') return true;
  const plain = text.replace(/[:.\-\s]/g, '');
  return (
    (plain !== '' && serialsOf(row).some((serial) => serial.toLowerCase().includes(plain))) ||
    [row.itemLabel, row.buLabel, row.locationLabel, sourceLabel(row)].some((v) =>
      v.toLowerCase().includes(text),
    )
  );
}

export function DraftTable({
  rows,
  needsRecheck,
  catalogItems,
  canRecord,
  note,
  onRecord,
  onEdit,
  onRemove,
}: {
  rows: readonly StagingRow[];
  /** Baris yang hasil injectnya perlu dicek ulang; identitas fungsinya harus stabil antar render. */
  needsRecheck: (row: StagingRow) => boolean;
  /** Katalog lokal: syarat Form QC dan foto per Tipe (belum tentu sudah tertulis di baris draft). */
  catalogItems?: readonly CatalogItemDto[] | undefined;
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
  const [removing, setRemoving] = useState<StagingRow | null>(null);
  const onEditRef = useRef(onEdit);
  onEditRef.current = onEdit;
  const shown = useMemo(() => rows.filter((row) => matches(row, query)), [rows, query]);
  const items = useMemo(
    () => new Map(catalogItems?.map((item) => [item.id, item])),
    [catalogItems],
  );
  // Halaman Country Lock dirender ulang tiap ping; badan tabel (bisa 1.000 baris) hanya bila isinya berubah.
  const body = useMemo(
    () =>
      shown.slice(0, limit).map((row) => {
        const item = items.get(row.itemId);
        const formRequired = row.qcFormRequired === true || item?.qcFormId !== undefined;
        const proofMin =
          row.proofMin ??
          proofMinimumOf({
            proofRequired: item?.proofRequired ?? false,
            proofMin: item?.proofMin ?? 0,
          });
        const status = rowStatus({ ...row, proofMin }, { formRequired });
        const recheck = needsRecheck(row);
        const verdict = row.qcForm?.verdict ?? row.verdict ?? 'pass';
        return (
          <tr key={row.clientId} className="align-top">
            <td className="px-2 py-1 font-mono">{serialLabel(row)}</td>
            <td className="max-w-56 px-2 py-1">
              <ItemCell row={row} />
            </td>
            <td className="px-2 py-1">
              <QcState row={row} formRequired={formRequired} />
            </td>
            <td className="px-2 py-1">
              {formRequired && !row.qcForm ? '—' : verdict === 'fail' ? 'Tidak lolos' : 'Lolos'}
            </td>
            <td className="px-2 py-1">
              <span className="block">{row.locationLabel || '—'}</span>
              <span className="text-xs text-muted-foreground">{row.testDate}</span>
            </td>
            <td className="px-2 py-1 tabular-nums">{row.proofPhotos.length}</td>
            <td className="px-2 py-1">{sourceLabel(row)}</td>
            <td className={cn('max-w-56 px-2 py-1 text-xs', TONE_CLASS[status.tone])}>
              {recheck ? (
                <Badge variant="soft" color="warning">
                  Perlu dicek ulang
                </Badge>
              ) : status.tone === 'ok' ? (
                <Badge variant="soft" color="success">
                  Tersimpan
                </Badge>
              ) : null}
              {status.text !== '' ? <ClampedText text={status.text} /> : null}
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
                    onClick={() => onEditRef.current(row.clientId)}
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
        );
      }),
    [shown, limit, canRecord, needsRecheck, items],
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
                {COLUMNS.map((column) => (
                  <th key={column} scope="col" className="px-2 py-1 font-medium">
                    {column}
                  </th>
                ))}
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
        photoCount={removing?.proofPhotos.length ?? 0}
        onConfirm={() => {
          if (removing) onRemove(removing.clientId);
          setRemoving(null);
        }}
        onCancel={() => setRemoving(null)}
      />
    </section>
  );
}
