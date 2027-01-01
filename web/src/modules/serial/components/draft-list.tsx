// Daftar draft Catat Serial: pencarian, lalu tabel (lebar) atau kartu (ponsel). Satu komponen untuk form Catat Serial
// dan tab Draft Serial Country Lock. Pencarian hanya menyaring tampilan; Simpan tetap membawa semua baris.

import { serialsOf } from '@shared/serials';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { StagingRow } from '../lib/draft';
import { sendingRows, subscribeSending } from '../lib/saved-rows';
import { ConfirmRemoveDialog } from './confirm-remove-dialog';
import { StagingCards, type StagingCardsProps } from './staging-cards';
import { StagingTable, type StagingTableProps } from './staging-table';

/** Tanpa beda huruf besar; serial juga cocok tanpa pemisah MAC (disimpan polos di draft). */
function matches(row: StagingRow, query: string): boolean {
  const text = query.trim().toLowerCase();
  if (text === '') return true;
  const plain = text.replace(/[:.\-\s]/g, '');
  return (
    (plain !== '' && serialsOf(row).some((serial) => serial.toLowerCase().includes(plain))) ||
    [row.itemLabel, row.buLabel, row.locationLabel].some((v) => v.toLowerCase().includes(text))
  );
}

export function DraftList({
  desktop,
  pageSize = Number.POSITIVE_INFINITY,
  active = true,
  ...props
}: StagingTableProps &
  StagingCardsProps & {
    desktop: boolean;
    /** Baris yang dirender sekaligus (tab Draft Serial: halaman di sekitarnya dirender ulang terus). */
    pageSize?: number;
    /** `false` = daftar ini tak sedang dipakai: pilihan di draft bersama milik tampilan lain. */
    active?: boolean;
  }) {
  const { rows, onSelectMany } = props;
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(pageSize);
  const found = useMemo(() => rows.filter((row) => matches(row, query)), [rows, query]);
  const shown = useMemo(() => found.slice(0, limit), [found, limit]);
  const positions = useMemo(() => new Map(rows.map((row, i) => [row.clientId, i + 1])), [rows]);
  // Aksi massal hanya atas baris yang tampil: baris yang tersaring keluar dilepas dari pilihan. Baris yang sedang
  // dikirim terkunci (pilihannya tak dapat dilepas), jadi menunggu kuncinya lepas; tanpa ini efek berulang tanpa henti.
  const sending = useSyncExternalStore(subscribeSending, sendingRows);
  useEffect(() => {
    if (!active || shown.length === rows.length) return;
    const visible = new Set(shown.map((row) => row.clientId));
    const hidden = rows.filter(
      (row) => row.selected && !visible.has(row.clientId) && !sending.has(row.clientId),
    );
    if (hidden.length > 0) {
      onSelectMany(
        hidden.map((row) => row.clientId),
        false,
      );
    }
  }, [active, rows, shown, onSelectMany, sending]);
  // "Pilih semua" = semua yang tampil; "kosongkan" tetap mengosongkan semuanya.
  const onSelectAll = (selected: boolean) =>
    selected && shown.length < rows.length
      ? onSelectMany(
          shown.map((row) => row.clientId),
          true,
        )
      : props.onSelectAll(selected);
  // Hapus satu baris dikonfirmasi di sini, jadi berlaku di semua pemakai daftar ini (hapus massal punya dialognya sendiri).
  const [removingId, setRemovingId] = useState<string | null>(null);
  const removing = rows.find((row) => row.clientId === removingId);
  const list = { ...props, rows: shown, onSelectAll, positions, onRemove: setRemovingId };
  return (
    <div className="space-y-2">
      <Input
        type="search"
        aria-label="Cari di draft"
        placeholder="Cari serial, Tipe, BU, lokasi"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        className="w-full sm:w-64"
      />
      {shown.length === 0 ? (
        <p className="text-sm text-muted-foreground">Tidak ada serial yang cocok.</p>
      ) : desktop ? (
        <StagingTable {...list} />
      ) : (
        <StagingCards {...list} />
      )}
      <ConfirmRemoveDialog
        open={removing !== undefined && !props.disabled}
        count={1}
        photoCount={removing?.proofPhotos.length ?? 0}
        onConfirm={() => {
          setRemovingId(null);
          if (removing) props.onRemove(removing.clientId);
        }}
        onCancel={() => setRemovingId(null)}
      />
      {found.length > shown.length ? (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          color="primary"
          onClick={() => setLimit(limit + pageSize)}
        >
          Tampilkan lagi ({found.length - shown.length} baris lain)
        </Button>
      ) : null}
    </div>
  );
}
