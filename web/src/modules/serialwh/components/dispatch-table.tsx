import type { WarehouseItemOptionDto, WarehouseSerialDto } from '@shared/contract';
import type { SerialStatus } from '@shared/serials';
import { Link } from '@tanstack/react-router';
import { type MutableRefObject, useEffect, useMemo, useRef, useState } from 'react';
import { ClampedText } from '@/components/clamped-text';
import { type DataColumn, DataTable } from '@/components/data-table';
import type { RowSelection } from '@/components/data-table/use-row-selection';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useIsMobile } from '@/hooks/use-mobile';
import { SerialStatusBadge } from '@/modules/serial/components/serial-status-badge';
import { CUSTODY_LABEL, formatDay, STATUS_LABEL } from '@/modules/serial/lib/labels';
import { rowKey } from '../lib/draft';
import type { WarehouseDraftRow } from '../lib/draft-store';
import { isEligible } from '../lib/scan';
import {
  type RowWarning,
  referenceTestDate,
  rowTestDate,
  rowWarnings,
  snapshotWarnings,
  WARNING_LABEL,
} from '../lib/warnings';

/** Baris draf yang ditampilkan sekaligus; sisanya lewat "Tampilkan lebih banyak" (draf bisa ribuan baris). */
export const DRAFT_PAGE = 200;

interface TableRow {
  key: string;
  serial: string;
  /** Nomor ke-2 unit berpasangan (kosong bila bernomor satu). */
  serial2: string;
  /** Unit baru dari item pair yang belum punya nomor ke-2. */
  incomplete: boolean;
  itemLabel: string;
  buCode: string;
  locationName: string;
  testDate: string;
  status: SerialStatus | null;
  selected: boolean;
  selectable: boolean;
  isNew: boolean;
  recorded: boolean;
  recordedNumbers: string[];
  recordedDispatches: { id: string; number: string }[];
  needsProof: boolean;
  warnings: RowWarning[];
  /** "SO-1, 12 Nov 2026" dari pengeluaran sebelumnya di BU sama. */
  priorSameDetail: string;
  /** Daftar BU lain tempat serial pernah keluar, mis. "BU B, 12 Nov 2026; BU C, 13 Nov 2026". */
  priorOtherDetail: string;
  reason: string | null;
  dto: WarehouseSerialDto | null;
}

export interface DispatchTableProps {
  draftRows: readonly WarehouseDraftRow[];
  candidates: readonly WarehouseSerialDto[];
  item: WarehouseItemOptionDto | null;
  /** BU form (chip BU atau BU SO) untuk warning BU. */
  formBuId: string;
  buCodeOf: (id: string) => string;
  locationNameOf: (id: string) => string;
  /** Kiriman beku: pilihan tidak dapat diubah. */
  frozen: boolean;
  /** Kunci baris yang disorot sebentar (hasil scan terakhir). */
  highlighted?: ReadonlySet<string>;
  /** SN yang dilewati server pada kiriman terakhir -> alasan (barisnya masih di draf). */
  skippedReasons?: ReadonlyMap<string, string>;
  onAdd: (serials: readonly WarehouseSerialDto[]) => void;
  onRemove: (keys: readonly string[]) => void;
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
  empty: string;
  filtered: boolean;
  /** Ponsel: bar bawah halaman memakai ini untuk kotak centang pilih semua / lepas semua. */
  onAllSelectedChange?: (allSelected: boolean) => void;
  /** Diisi tabel dengan aksi "pilih semua" terkini (ref, bukan state: tak memicu render ulang halaman). */
  selectAllRef?: MutableRefObject<(() => void) | null>;
}

function ineligibleReason(dto: WarehouseSerialDto): string {
  const parts: string[] = [];
  if (dto.status !== 'good') parts.push(STATUS_LABEL[dto.status]);
  if (dto.custody !== 'qc') parts.push(`posisi ${CUSTODY_LABEL[dto.custody]}`);
  return `Tidak bisa dipilih: ${parts.join(', ')}`;
}

function priorSameDetailOf(dto: WarehouseSerialDto | null, formBuId: string): string {
  if (!dto || dto.dispatches.length === 0) return '';
  const ref =
    dto.dispatches.find((dispatch) => dispatch.buId !== undefined && dispatch.buId === formBuId) ??
    dto.dispatches[0];
  if (!ref) return '';
  const label =
    ref.orderNumber === undefined
      ? `BU ${ref.buCode}`
      : ref.orderNumber === ''
        ? 'Tanpa No SO'
        : ref.orderNumber;
  return `${label}, ${formatDay(ref.dispatchedOn)}`;
}

function priorOtherDetailOf(dto: WarehouseSerialDto | null, formBuId: string): string {
  if (!dto || dto.dispatches.length === 0) return '';
  const seen = new Set<string>();
  const parts: string[] = [];
  for (const dispatch of dto.dispatches) {
    if (dispatch.buId !== undefined && dispatch.buId === formBuId) continue;
    const code = dispatch.buCode.trim();
    if (code === '' || seen.has(code)) continue;
    seen.add(code);
    parts.push(`BU ${code}, ${formatDay(dispatch.dispatchedOn)}`);
  }
  return parts.join('; ');
}

function RowBadges({ row }: { row: TableRow }) {
  return (
    <div className="flex flex-wrap items-center gap-1">
      {row.status !== null ? (
        <SerialStatusBadge status={row.status} />
      ) : (
        <Badge color="info" variant="soft">
          Baru
        </Badge>
      )}
      {row.isNew ? (
        <Badge color="success" variant="soft">
          Draf baru
        </Badge>
      ) : null}
      {row.recordedDispatches.length > 0 ? (
        row.recordedDispatches.map((dispatch) => (
          <Link
            key={dispatch.id}
            to="/serial/gudang/riwayat/$dispatchId"
            params={{ dispatchId: dispatch.id }}
            className="no-underline"
          >
            <Badge color="info" variant="soft">
              {dispatch.number}
            </Badge>
          </Link>
        ))
      ) : row.recorded ? (
        <Badge color="info" variant="soft">
          Tercatat WH
        </Badge>
      ) : null}
      {row.incomplete ? (
        <Badge color="warning" variant="soft">
          Serial ke-2 belum diisi
        </Badge>
      ) : null}
      {row.needsProof ? (
        <Badge color="warning" variant="soft">
          Butuh foto
        </Badge>
      ) : null}
      {row.warnings
        // "Pernah keluar di BU lain" dihilangkan dari baris: sudah terwakili badge "Tercatat WH" (per kode riwayat).
        .filter((warning) => warning !== 'prior_other_bu')
        .map((warning) => {
          const detail = warning === 'prior_same_bu' ? row.priorSameDetail : '';
          return (
            <Badge key={warning} color="warning" variant="outline">
              {WARNING_LABEL[warning]}
              {detail ? ` (${detail})` : ''}
            </Badge>
          );
        })}
      {row.reason ? (
        <Badge
          color="destructive"
          variant="soft"
          className="h-auto max-w-64 items-start whitespace-normal py-0.5 text-left"
        >
          <ClampedText text={row.reason} />
        </Badge>
      ) : null}
    </div>
  );
}

/**
 * Tabel pilihan Keluar Gudang: baris draf (selalu di atas, urutan centang/scan pertama di atas) lalu serial dari server
 * yang belum dipilih. Kotak centang = masuk/keluar draf. Pangkas pilihan bawaan kit TIDAK boleh menghapus draf: adaptor
 * `remove`-nya sengaja kosong (draf bukan turunan dari baris yang dimuat).
 */
export function DispatchTable({
  draftRows,
  candidates,
  item,
  formBuId,
  buCodeOf,
  locationNameOf,
  frozen,
  highlighted,
  skippedReasons,
  onAdd,
  onRemove,
  isLoading,
  isError,
  onRetry,
  hasMore,
  loadingMore,
  onLoadMore,
  empty,
  filtered,
  onAllSelectedChange,
  selectAllRef,
}: DispatchTableProps) {
  const phone = useIsMobile();
  const [visible, setVisible] = useState(DRAFT_PAGE);
  const [pendingRemove, setPendingRemove] = useState<readonly string[] | null>(null);
  const selectedKeys = useMemo(() => new Set(draftRows.map(rowKey)), [draftRows]);
  const reference = useMemo(() => referenceTestDate(draftRows.map(rowTestDate)), [draftRows]);

  const tableRows = useMemo<TableRow[]>(() => {
    const context = { formBuId, referenceTestDate: reference };
    // Urutan centang/scan pertama selalu di atas (ponsel dan desktop sama-sama menampilkan mulai dari awal draf).
    const shown = draftRows.slice(0, visible);
    const draft = shown.map((row): TableRow => {
      if (row.kind === 'new') {
        return {
          key: rowKey(row),
          serial: row.serial,
          serial2: row.serial2 ?? '',
          incomplete: item?.serialCount === 2 && !row.serial2,
          itemLabel: item?.label ?? '',
          buCode: buCodeOf(formBuId || row.buId),
          locationName: locationNameOf(row.locationId),
          testDate: row.testDate,
          status: null,
          selected: true,
          selectable: true,
          isNew: true,
          recorded: false,
          recordedNumbers: [],
          recordedDispatches: [],
          needsProof: item?.proofRequired === true,
          warnings: rowWarnings(row, context),
          priorSameDetail: '',
          priorOtherDetail: '',
          reason: skippedReasons?.get(row.serial) ?? null,
          dto: null,
        };
      }
      const snapshot = row.snapshot;
      return {
        key: row.id,
        serial: row.serial,
        serial2: row.serial2 ?? '',
        incomplete: false,
        itemLabel: snapshot.itemLabel,
        buCode: snapshot.buCode,
        locationName: snapshot.locationName,
        testDate: snapshot.testDate,
        status: snapshot.status,
        selected: true,
        selectable: true,
        isNew: false,
        recorded: snapshot.recorded,
        recordedNumbers: snapshot.recordedNumbers ?? [],
        recordedDispatches: snapshot.recordedDispatches ?? [],
        needsProof: snapshot.needsProof,
        warnings: rowWarnings(row, context),
        priorSameDetail: priorSameDetailOf(snapshot, formBuId),
        priorOtherDetail: priorOtherDetailOf(snapshot, formBuId),
        reason: skippedReasons?.get(row.serial) ?? null,
        dto: snapshot,
      };
    });
    const fromServer = candidates
      .filter((dto) => !selectedKeys.has(dto.id))
      .map((dto): TableRow => {
        const eligible = isEligible(dto);
        return {
          key: dto.id,
          serial: dto.serial,
          serial2: dto.serial2 ?? '',
          incomplete: false,
          itemLabel: dto.itemLabel,
          buCode: dto.buCode,
          locationName: dto.locationName,
          testDate: dto.testDate,
          status: dto.status,
          selected: false,
          selectable: eligible,
          isNew: false,
          recorded: dto.recorded,
          recordedNumbers: dto.recordedNumbers ?? [],
          recordedDispatches: dto.recordedDispatches ?? [],
          needsProof: dto.needsProof,
          warnings: eligible ? snapshotWarnings(dto, context) : [],
          priorSameDetail: priorSameDetailOf(dto, formBuId),
          priorOtherDetail: priorOtherDetailOf(dto, formBuId),
          reason: eligible ? null : ineligibleReason(dto),
          dto,
        };
      });
    return [...draft, ...fromServer];
  }, [
    draftRows,
    candidates,
    item,
    formBuId,
    reference,
    visible,
    selectedKeys,
    skippedReasons,
    buCodeOf,
    locationNameOf,
  ]);

  const byKey = useMemo(() => new Map(tableRows.map((row) => [row.key, row])), [tableRows]);

  const selection = useMemo<RowSelection>(() => {
    const addByKeys = (keys: readonly string[]) => {
      const dtos = keys.flatMap((key) => {
        const row = byKey.get(key);
        // Serial milik Item lain tak boleh masuk (mis. data lama yang masih tampil saat Item baru diganti).
        return row &&
          !row.selected &&
          row.selectable &&
          row.dto &&
          (!item || row.dto.itemId === item.id)
          ? [row.dto]
          : [];
      });
      if (dtos.length > 0) onAdd(dtos);
    };
    return {
      selected: selectedKeys,
      count: selectedKeys.size,
      // Di ponsel checkbox selalu tampil (mode pilih aktif terus); tombol kembali membatalkan halaman, bukan keluar mode pilih.
      modeCount: phone ? 1 : 0,
      backToClose: false,
      toggle: (key) => {
        if (selectedKeys.has(key)) onRemove([key]);
        else addByKeys([key]);
      },
      setAll: (keys, on) => {
        if (on) {
          addByKeys(keys);
          return;
        }
        const drop = keys.filter((key) => selectedKeys.has(key));
        if (drop.length === 0) return;
        // Menghapus serial draf baru tak dapat dibatalkan: minta konfirmasi (spek 5.3).
        if (drop.some((key) => key.startsWith('new:'))) setPendingRemove(drop);
        else onRemove(drop);
      },
      // Pemangkasan kit (id yang tak ada di baris dimuat) diabaikan: draf tidak boleh hilang diam-diam.
      remove: () => undefined,
      clear: () => undefined,
    };
  }, [byKey, selectedKeys, onAdd, onRemove, phone, item]);

  // Kotak centang bar bawah ponsel: semua baris yang boleh dipilih sudah terpilih = centang; selain itu mengklik memilih
  // semuanya (setAll hanya menambah yang belum terpilih dan memuat Item yang sama).
  const selectableKeys = useMemo(
    () => tableRows.filter((row) => row.selectable).map((row) => row.key),
    [tableRows],
  );
  const allSelected =
    selectableKeys.length > 0 && selectableKeys.every((key) => selectedKeys.has(key));
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  if (selectAllRef) selectAllRef.current = () => selectionRef.current.setAll(selectableKeys, true);
  useEffect(() => {
    onAllSelectedChange?.(allSelected);
  }, [allSelected, onAllSelectedChange]);

  const columns: DataColumn<TableRow>[] = [
    {
      id: 'serial',
      header: 'Serial Number',
      // Unit berpasangan: dua nomor bertumpuk dalam satu sel (satu baris = satu unit = satu centang).
      cell: (row) => (
        <span className="font-mono text-sm">
          {row.serial}
          {row.serial2 !== '' ? <span className="block">{row.serial2}</span> : null}
        </span>
      ),
      mobile: 'title',
    },
    { id: 'item', header: 'Item', cell: (row) => row.itemLabel },
    { id: 'bu', header: 'BU', cell: (row) => row.buCode },
    { id: 'location', header: 'Lokasi', cell: (row) => row.locationName },
    {
      id: 'testDate',
      header: 'Tanggal uji',
      cell: (row) => (row.testDate === '' ? '—' : formatDay(row.testDate)),
    },
    { id: 'status', header: 'Status', cell: (row) => <RowBadges row={row} /> },
  ];

  return (
    <div className="space-y-2">
      <p className="hidden text-xs text-muted-foreground wide:block">
        Tips: Shift+klik pada kotak centang memilih satu rentang sekaligus.
      </p>
      <DataTable
        rows={tableRows}
        rowKey={(row) => row.key}
        columns={columns}
        label="Serial Number untuk Keluar Gudang"
        selection={selection}
        selectLabel={(row) => row.serial}
        rowSelectable={(row) => !frozen && row.selectable}
        onOpen={(row) => {
          if (!frozen && row.selectable) selection.toggle(row.key);
        }}
        isLoading={isLoading}
        isError={isError}
        onRetry={onRetry}
        hasMore={hasMore}
        loadingMore={loadingMore}
        onLoadMore={onLoadMore}
        filtered={filtered}
        empty={empty}
        fit="viewport"
        fitBleed
        rowHighlighted={(row) => highlighted?.has(row.key) ?? false}
      />
      {draftRows.length > visible ? (
        <div className="flex justify-center">
          <Button
            type="button"
            variant="outline"
            color="primary"
            onClick={() => setVisible((current) => current + DRAFT_PAGE)}
          >
            Tampilkan lebih banyak ({draftRows.length - visible} berikutnya)
          </Button>
        </div>
      ) : null}
      <AlertDialog
        open={pendingRemove !== null}
        onOpenChange={(open) => {
          if (!open) setPendingRemove(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Keluarkan dari pilihan?</AlertDialogTitle>
            <AlertDialogDescription>
              {pendingRemove?.length ?? 0} serial akan dikeluarkan dari pilihan. Serial draf baru
              yang dikeluarkan terbuang dan harus di-scan ulang.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Kembali</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (pendingRemove) onRemove(pendingRemove);
                setPendingRemove(null);
              }}
            >
              Keluarkan
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
