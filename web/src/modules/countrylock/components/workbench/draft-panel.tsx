// Isi tab "Draft Serial" panel bawah: serial draft yang belum diunggah. Daftarnya komponen draft form Catat Serial
// (`DraftList` lewat `RecordPage`). Tanpa masuk atau izin mencatat, `RecordPage` tak bisa dipakai (butuh data server):
// `DraftList` yang sama dalam mode hanya-baca, dengan pilih dan hapus.

import type { SerialItemQcFormDto } from '@shared/contract';
import type { DesktopCatalogDto } from '@shared/desktop-catalog';
import { proofMinimumOf } from '@shared/serials';
import { ClipboardList } from 'lucide-react';
import {
  type CSSProperties,
  memo,
  useCallback,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { useIsDesktop } from '@/hooks/use-is-desktop';
import { ConfirmRemoveDialog } from '@/modules/serial/components/confirm-remove-dialog';
import { DraftList } from '@/modules/serial/components/draft-list';
import { SelectionBar } from '@/modules/serial/components/selection-bar';
import type { DraftControl, StagingRow } from '@/modules/serial/lib/draft';
import { sendingRows, subscribeSending } from '@/modules/serial/lib/saved-rows';
import { discardProofPhotos } from '@/modules/serial/queries';
import { catalogQcFormOf } from '../../lib/catalog-options';
import { DraftRecordList } from '../record-dialog';

export function DraftPanel({
  draft,
  catalog,
  canRecord,
  note,
  onRecord,
  active = true,
}: {
  draft: DraftControl;
  catalog: DesktopCatalogDto | null;
  canRecord: boolean;
  /** Alasan singkat di bawah judul (`country-lock-page.tsx`, `draftNote`). */
  note: string;
  onRecord: () => void;
  /** `false` = tab tak terlihat atau dialog Catat terbuka: tanpa pengecekan dan tanpa melepas pilihan. */
  active?: boolean;
}) {
  const { rows, replace, saveFailed, proof } = draft;
  return (
    <section
      aria-label="Draft Serial"
      className="h-full min-h-0 space-y-2 overflow-auto p-3"
      // Bar pilihan dan tinggi tabel menghitung dari bilah judul halaman; di panel ini tak ada bilah di atasnya.
      style={{ '--headroom-offset': '0px' } as CSSProperties}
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
      {canRecord ? (
        <DraftRecordList
          rows={rows}
          replace={replace}
          saveFailed={saveFailed}
          proof={proof}
          catalog={catalog}
          active={active}
        />
      ) : (
        <ReadOnlyDraft rows={rows} replace={replace} catalog={catalog} />
      )}
    </section>
  );
}

const noop = () => undefined;
const reject = () => null;

// memo: halaman dirender ulang tiap ping, sedangkan tab ini tetap terpasang.
const ReadOnlyDraft = memo(function ReadOnlyDraft({
  rows,
  replace,
  catalog,
}: {
  rows: readonly StagingRow[];
  replace: DraftControl['replace'];
  catalog: DesktopCatalogDto | null;
}) {
  const desktop = useIsDesktop();
  /** Baris yang menunggu konfirmasi hapus. */
  const [removing, setRemoving] = useState<readonly StagingRow[]>([]);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  // Kiriman yang belum dijawab (sesi habis di tengah Simpan): barisnya tidak boleh dihapus dari sini juga.
  const lockedIds = useSyncExternalStore(subscribeSending, sendingRows);

  // Syarat foto dan Form QC per Tipe dari katalog lokal: belum tentu sudah tertulis di baris draft.
  const { shown, forms } = useMemo(() => {
    const items = new Map(catalog?.items.map((item) => [item.id, item]));
    const forms = new Map<string, SerialItemQcFormDto>();
    const shown = rows.map((row) => {
      const item = items.get(row.itemId);
      const form = catalog ? catalogQcFormOf(catalog, item?.qcFormId) : undefined;
      if (form) forms.set(row.itemId, form);
      return {
        ...row,
        proofMin:
          row.proofMin ??
          proofMinimumOf({
            proofRequired: item?.proofRequired ?? false,
            proofMin: item?.proofMin ?? 0,
          }),
      };
    });
    return { shown, forms };
  }, [rows, catalog]);

  const selectMany = useCallback(
    (ids: readonly string[], selected: boolean) => {
      const target = new Set(ids.filter((id) => !sendingRows().has(id)));
      if (target.size === 0) return;
      replace((current) =>
        current.map((row) => (target.has(row.clientId) ? { ...row, selected } : row)),
      );
    },
    [replace],
  );
  const selected = rows.filter((row) => row.selected && !lockedIds.has(row.clientId));

  function remove(requested: readonly StagingRow[]) {
    const removing = requested.filter((row) => !sendingRows().has(row.clientId));
    if (removing.length === 0) {
      setRemoving([]);
      return;
    }
    const ids = new Set(removing.map((row) => row.clientId));
    void discardProofPhotos(removing.flatMap((row) => row.proofPhotos.map((photo) => photo.id)));
    replace((current) => current.filter((row) => !ids.has(row.clientId)));
    toast.success(
      removing.length === 1
        ? `Serial ${removing[0]?.serial} dihapus dari draft`
        : `${removing.length} serial dihapus dari draft`,
    );
    setRemoving([]);
  }

  if (rows.length === 0) {
    return <p className="text-sm text-muted-foreground">Belum ada serial di draft.</p>;
  }
  return (
    <>
      <SelectionBar
        count={selected.length}
        onRemove={() => setRemoving(selected)}
        onClear={() =>
          selectMany(
            selected.map((row) => row.clientId),
            false,
          )
        }
      />
      <DraftList
        desktop={desktop}
        pageSize={100}
        readOnly
        lockedIds={lockedIds}
        rows={shown}
        qcFormByItem={forms}
        onSelect={(id, on) => selectMany([id], on)}
        onSelectAll={(on) =>
          selectMany(
            rowsRef.current.map((row) => row.clientId),
            on,
          )
        }
        onSelectMany={selectMany}
        onEdit={noop}
        onVerdict={noop}
        onCommitSerial={reject}
        onOpenDetail={noop}
        onRemove={(id) => remove(rowsRef.current.filter((row) => row.clientId === id))}
        uploadEntries={[]}
        onUploadFiles={noop}
        onRetryUpload={noop}
        onCancelUpload={noop}
      />
      <ConfirmRemoveDialog
        open={removing.length > 0}
        count={removing.length}
        photoCount={removing.reduce((total, row) => total + row.proofPhotos.length, 0)}
        onConfirm={() => remove(removing)}
        onCancel={() => setRemoving([])}
      />
    </>
  );
});
