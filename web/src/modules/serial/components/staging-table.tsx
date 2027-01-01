import { formatBuLabel } from '@shared/business-units';
import type { SerialItemQcFormDto } from '@shared/contract';
import {
  isIsoDate,
  normalizeSerial,
  SERIAL_LIMITS,
  SERIAL_PROOF_LIMITS,
  serialProblem,
} from '@shared/serials';
import { type KeyboardEvent, type MouseEvent, memo, useMemo, useRef, useState } from 'react';
import { ActionButton } from '@/components/action-button';
import { ClampedText } from '@/components/clamped-text';
import { useRangeSelect } from '@/components/data-table';
import type { UploadEntry } from '@/components/file-dialog/use-background-uploads';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { injectNeedsRecheck } from '@/modules/countrylock/lib/device-records';
import {
  existingBuProblem,
  existingProblem,
  isDuplicateNew,
  isForeignRow,
  isIncomplete,
  isRecheck,
  movesBu,
  type StagingRow,
  type StagingSticker,
  stickerPairOf,
  storedDifferences,
} from '../lib/draft';
import { serialLabel } from '../lib/labels';
import { noteSummary } from '../lib/note-summary';
import { type QcVerdict, rowFailNoteMissing } from '../lib/qc-form';
import type { StampPreviewInput } from '../lib/stamp-preview';
import { PairSerialField, type PairSerialValue } from './pair-serial-field';
import { type ProofFieldUploads, ProofPhotoField } from './proof-photo-field';
import { QcFormBadge } from './qc-form-badge';
import { RowVerdictControl } from './row-verdict';

export interface StagingTableProps {
  rows: readonly StagingRow[];
  onSelect: (clientId: string, selected: boolean) => void;
  onSelectAll: (selected: boolean) => void;
  /** Mengubah pilihan hanya untuk baris-baris ini (pilih rentang). */
  onSelectMany: (clientIds: readonly string[], selected: boolean) => void;
  /** Mengubah kolom baris (mengosongkan hasil/pesan penyimpanan sebelumnya). */
  onEdit: (clientId: string, patch: Partial<StagingRow>) => void;
  /** Serial baru (bentuk ternormalisasi); mengembalikan pesan galat bila ditolak (mis. ganda di tabel). */
  onCommitSerial: (clientId: string, serial: string) => string | null;
  /** Dua nomor sebuah unit berpasangan (ternormalisasi); pesan galat bila ditolak (mis. ganda di tabel). */
  onCommitPair?: (clientId: string, next: PairSerialValue) => string | null;
  /** Slot yang berikutnya diisi scan: baris dan nomor slot (hanya untuk menyorot field). */
  activeSlot?: { clientId: string; slot: 1 | 2 } | null;
  onOpenDetail: (clientId: string) => void;
  /** Mengubah hasil baris (Lolos / Tidak lolos + catatan); baris berform ikut mengubah verdict Form QC-nya. */
  onVerdict?: (clientId: string, verdict: QcVerdict, failNote: string) => void;
  onRemove: (clientId: string) => void;
  /** Penyimpanan berjalan: seluruh sel dikunci agar suntingan tidak hilang saat baris dihapus oleh hasil `created`. */
  disabled?: boolean;
  /** Baris yang kirimannya belum dijawab: tak bisa diubah, dipilih, atau dihapus. */
  lockedIds?: ReadonlySet<string> | undefined;
  /** Tanpa masuk atau izin mencatat: isi tak dapat diubah, tetapi baris tetap dapat dipilih dan dihapus. */
  readOnly?: boolean;
  /** Nomor baris di draft utuh (daftar yang tersaring pencarian); tanpa ini = urutan tampil. */
  positions?: ReadonlyMap<string, number>;
  /** Tampilkan pratinjau cap di kamera foto. */
  showStamp?: boolean;
  /** Unggahan foto bukti yang berjalan/gagal (semua baris; dikelompokkan per `clientId` baris di sini). */
  uploadEntries: readonly UploadEntry[];
  /**
   * Daftar stiker bawaan per pasangan `"<itemId>|<buId>"` untuk baris yang pilihan stikernya belum diubah
   * (`stickers: null`); tanpa entri = tak ada lencana stiker bagi baris itu.
   */
  defaultStickers?: ReadonlyMap<string, readonly StagingSticker[]>;
  /** Definisi Form QC per `itemId` untuk baris yang Tipenya berform (menandai baris yang belum mengisi form). */
  qcFormByItem?: ReadonlyMap<string, SerialItemQcFormDto>;
  /** Pesan per `clientId` bagi baris Cek ulang Tidak lolos yang BU-nya tak bisa ditulis / nonaktif (tidak menahan baris lain). */
  failReportProblems?: ReadonlyMap<string, string>;
  /** Email akun masuk: baris milik pencatat lain diberi nama pencatatnya dan hak BU-nya diputuskan server. */
  ownEmail?: string | undefined;
  /** Mengantrekan berkas foto bukti untuk satu baris (hook unggah dipegang halaman). */
  onUploadFiles: (clientId: string, files: Parameters<ProofFieldUploads['add']>[0]) => void;
  onRetryUpload: (key: string) => void;
  onCancelUpload: (key: string) => void;
}

const NO_UPLOADS: readonly UploadEntry[] = [];

export const SENDING_STATUS = {
  tone: 'warn',
  text: 'Sedang dikirim. Baris terkunci sampai server menjawab.',
} as const;

/** Penanda sebuah baris: hasil dari server, rujukan yang harus dipilih ulang, atau kolom wajib yang kosong. */
export function rowStatus(
  row: StagingRow,
  options?: {
    formRequired?: boolean;
    failReportProblem?: string | null;
    ownEmail?: string | undefined;
  },
): { tone: 'error' | 'warn' | 'ok'; text: string } {
  if (row.unresolved && row.unresolved.length > 0) {
    const names = row.unresolved.map((key) =>
      key === 'item' ? 'tipe' : key === 'location' ? 'lokasi' : 'stiker',
    );
    return { tone: 'error', text: `Pilih ulang ${names.join(', ')} (tidak ditemukan)` };
  }
  // Baris Cek ulang yang serialnya punya laporan aktif atau sudah Rusak: tidak dapat disimpan dari Catat.
  const blocked = existingProblem(row);
  if (blocked !== null) return { tone: 'error', text: blocked };
  if (options?.failReportProblem) {
    return { tone: 'error', text: options.failReportProblem };
  }
  if (isDuplicateNew(row)) {
    return { tone: 'warn', text: 'Serial sudah tercatat: dilewati saat Simpan (duplikat)' };
  }
  if (row.result === 'duplicate') {
    return { tone: 'warn', text: row.message || 'Serial sudah terdaftar' };
  }
  if (row.result === 'invalid' || row.result === 'error') {
    return { tone: 'error', text: row.message || 'Gagal disimpan' };
  }
  if (row.itemId === '') return { tone: 'warn', text: 'Tipe belum dipilih' };
  if (isIncomplete(row)) return { tone: 'warn', text: 'SN ke-2 belum diisi' };
  if ((row.serial2 ?? '') !== '' && row.serialCount !== 2) {
    return {
      tone: 'error',
      text: `Tipe ini bernomor satu: kosongkan SN 2 (${row.serial2}) atau ganti tipe`,
    };
  }
  const buProblem = existingBuProblem(row, options?.ownEmail);
  if (buProblem !== null) return { tone: 'error', text: buProblem };
  if (row.buId === '') return { tone: 'warn', text: 'Business Unit belum dipilih' };
  if (row.locationId === '') return { tone: 'warn', text: 'Lokasi belum dipilih' };
  if (!isIsoDate(row.testDate)) return { tone: 'warn', text: 'Tanggal uji belum diisi' };
  if (row.needsFormRefill === true) {
    return { tone: 'error', text: 'Perlu isi ulang Form QC' };
  }
  if ((options?.formRequired || row.qcFormRequired === true) && row.qcForm === undefined) {
    return { tone: 'error', text: 'Lengkapi Form QC' };
  }
  if (rowFailNoteMissing(row)) return { tone: 'error', text: 'Catatan Tidak lolos belum diisi' };
  const needed = (row.proofMin ?? 0) - row.proofPhotos.length;
  if (needed > 0) return { tone: 'error', text: `Butuh ${needed} foto lagi` };
  return { tone: 'ok', text: '' };
}

export const TONE_CLASS = {
  error: 'text-destructive-text',
  warn: 'text-warning-text',
  ok: 'text-muted-foreground',
} as const;

/** Ringkasan pilihan stiker eksplisit; `null` (bawaan semua yang berlaku) tidak punya ringkasan. */
export function stickerSummary(row: StagingRow): string | null {
  if (row.stickers === null) return null;
  if (row.stickers.length === 0) return 'Tanpa stiker';
  return row.stickers.map((sticker) => `${sticker.name} ×${sticker.qty}`).join(', ');
}

interface SerialCellProps {
  clientId: string;
  serial: string;
  onCommitSerial: StagingTableProps['onCommitSerial'];
  disabled: boolean;
  /** Serial dari perangkat (hasil inject Country Lock): hanya dibaca, tidak dapat diubah di tabel. */
  locked: boolean;
}

/** Sel serial: dinormalisasi saat keluar sel; serial ganda di tabel atau tak sah ditolak dan nilai lama dikembalikan. */
function SerialCell({ clientId, serial, onCommitSerial, disabled, locked }: SerialCellProps) {
  const [text, setText] = useState(serial);
  const [error, setError] = useState<string | null>(null);
  // Nilai berubah dari luar (mis. dipulihkan): ikuti.
  const [seen, setSeen] = useState(serial);
  if (seen !== serial) {
    setSeen(serial);
    setText(serial);
  }
  function commit() {
    const normalized = normalizeSerial(text);
    if (normalized === serial) {
      setText(serial);
      setError(null);
      return;
    }
    const problem = serialProblem(normalized);
    const message =
      problem === 'empty'
        ? 'Serial tidak boleh kosong'
        : problem !== null
          ? 'Serial tidak sah'
          : onCommitSerial(clientId, normalized);
    if (message !== null) {
      setError(message);
      setText(serial);
      return;
    }
    setError(null);
    setText(normalized);
  }
  if (locked) {
    return (
      <span
        title="Serial dari perangkat, tidak dapat diubah"
        className="block h-8 w-36 truncate px-2 font-mono text-sm leading-8"
      >
        {serial}
      </span>
    );
  }
  return (
    <div>
      <Input
        aria-label={`Serial ${serial}`}
        aria-invalid={error ? true : undefined}
        className="h-8 w-36 font-mono"
        value={text}
        disabled={disabled}
        maxLength={SERIAL_LIMITS.serialMax * 4}
        onChange={(event) => setText(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
        }}
      />
      {error ? (
        <p role="alert" className="mt-0.5 text-xs text-destructive-text">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Lencana kecil untuk kolom yang tidak punya sel sendiri: Cek ulang (serial sudah tercatat; plus perpindahan BU bila
 * BU baris beda dari BU saat ini), Sample, pilihan stiker eksplisit, dan catatan.
 */
export function RowBadges({
  row,
  defaultStickers,
  ownEmail,
}: {
  row: StagingRow;
  ownEmail?: string | undefined;
  /** Daftar stiker bawaan baris ini (hanya dipakai saat pilihan stiker belum diubah). */
  defaultStickers?: readonly StagingSticker[] | undefined;
}) {
  const stickerList = row.stickers ?? defaultStickers;
  const noSticker = row.stickers !== null && row.stickers.length === 0;
  const stickerChips =
    stickerList && stickerList.length > 0
      ? stickerList.map((sticker) => ({
          key: sticker.stickerId,
          label: `${sticker.name} ×${sticker.qty}`,
        }))
      : [];
  // Catatan berbentuk Markdown: tabel dan kartu hanya menampilkan ringkasan teks polosnya.
  const note = noteSummary(row.note);
  const existing = isRecheck(row) ? row.existing : undefined;
  const difference = storedDifferences(row).join(', ');
  const recheck = injectNeedsRecheck(row.inject);
  const movedFrom = movesBu(row) ? row.existing?.buCode : undefined;
  const recordedBy = isForeignRow(row, ownEmail) ? row.recorder?.name : undefined;
  if (
    !recheck &&
    !movedFrom &&
    !recordedBy &&
    !existing &&
    !row.sample &&
    !noSticker &&
    stickerChips.length === 0 &&
    note === ''
  ) {
    return null;
  }
  return (
    <span className="mt-1 flex flex-wrap gap-1 text-xs text-muted-foreground">
      {recheck ? (
        <Badge variant="soft" color="warning">
          Perlu dicek ulang
        </Badge>
      ) : null}
      {difference ? (
        <Badge variant="soft" color="warning" className="h-auto whitespace-normal">
          Beda dari data tersimpan: {difference}
        </Badge>
      ) : null}
      {existing ? (
        <span
          className="rounded-full border border-primary/50 bg-primary/10 px-1.5 py-px font-medium text-foreground"
          title={`Serial sudah tercatat di ${formatBuLabel({ code: existing.buCode, name: existing.buName })}; entri ini menjadi cek ulang`}
        >
          Cek ulang
        </span>
      ) : null}
      {movedFrom ? (
        <span className="rounded-full border px-1.5 py-px text-foreground">
          Pindah dari BU {movedFrom}
        </span>
      ) : null}
      {recordedBy ? (
        <span className="rounded-full border px-1.5 py-px text-foreground">
          Dicatat {recordedBy}
        </span>
      ) : null}
      {row.sample ? (
        <span className="rounded-full border px-1.5 py-px text-foreground">Sample</span>
      ) : null}
      {noSticker ? <span className="rounded-full border px-1.5 py-px">Tanpa stiker</span> : null}
      {stickerChips.map((chip) => (
        <span
          key={chip.key}
          title={chip.label}
          className="inline-flex max-w-full items-center truncate rounded-md border bg-muted/40 px-1.5 py-0.5 text-[11px] leading-tight text-foreground"
        >
          {chip.label}
        </span>
      ))}
      {note !== '' ? (
        <span className="max-w-full truncate rounded-full border px-1.5 py-px" title={note}>
          Catatan: {note}
        </span>
      ) : null}
    </span>
  );
}

/** Isi sel Tipe (nama, BU, lencana); dipakai juga tabel Draft Serial Country Lock. */
export function ItemCell({ row, defaultStickers, ownEmail }: Parameters<typeof RowBadges>[0]) {
  return (
    <>
      <span className="block truncate" title={row.itemLabel}>
        {row.itemLabel || '—'}
      </span>
      {row.buLabel ? <span className="text-xs text-muted-foreground">{row.buLabel}</span> : null}
      <RowBadges row={row} defaultStickers={defaultStickers} ownEmail={ownEmail} />
    </>
  );
}

/** Isi sel Form QC; dipakai juga tabel Draft Serial Country Lock. */
export function QcState({ row, formRequired }: { row: StagingRow; formRequired: boolean }) {
  if (row.needsFormRefill === true) {
    return (
      <Badge variant="soft" color="warning">
        Form berubah, isi ulang
      </Badge>
    );
  }
  if (formRequired && row.qcForm === undefined) {
    return (
      <Badge variant="soft" color="warning">
        Form belum diisi
      </Badge>
    );
  }
  return row.qcForm ? (
    <QcFormBadge qcForm={row.qcForm} />
  ) : (
    <span className="text-xs text-muted-foreground">-</span>
  );
}

interface RowViewProps
  extends Omit<
    StagingTableProps,
    | 'rows'
    | 'onSelectAll'
    | 'onSelectMany'
    | 'disabled'
    | 'lockedIds'
    | 'showStamp'
    | 'uploadEntries'
    | 'positions'
  > {
  checkboxProps: (id: string) => {
    onClick: (event: MouseEvent<HTMLElement>) => void;
    onMouseDown: (event: MouseEvent<HTMLElement>) => void;
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
    onKeyUp: (event: KeyboardEvent<HTMLElement>) => void;
    onPointerDown: () => void;
    onBlur: () => void;
  };
  showStamp: boolean;
  disabled: boolean;
  locked: boolean;
  row: StagingRow;
  index: number;
  /** Kolom "Form QC" tampil (ada baris berform di draft). */
  showQc: boolean;
  /** Tipe baris ini memerlukan Form QC. */
  formRequired: boolean;
  /** Pesan baris Cek ulang Tidak lolos yang BU-nya tak bisa ditulis / nonaktif. */
  failReportProblem: string | null;
  /** Unggahan baris ini saja (identitas tetap bila tak berubah, agar `memo` tidak menggambar ulang baris lain). */
  uploads: readonly UploadEntry[];
}

const RowView = memo(function RowView({
  row,
  index,
  onSelect,
  checkboxProps,
  onEdit,
  onCommitSerial,
  onCommitPair,
  activeSlot,
  onOpenDetail,
  onVerdict,
  onRemove,
  disabled: busy,
  locked,
  readOnly = false,
  showStamp,
  uploads,
  onUploadFiles,
  onRetryUpload,
  onCancelUpload,
  defaultStickers,
  showQc,
  formRequired,
  failReportProblem,
  ownEmail,
}: RowViewProps) {
  const disabled = busy || locked;
  const status = locked
    ? SENDING_STATUS
    : rowStatus(row, { formRequired, failReportProblem, ownEmail });
  const clientId = row.clientId;
  const rangeProps = checkboxProps(clientId);
  const selectedRef = useRef(row.selected);
  selectedRef.current = row.selected;
  // Klik yang sudah ditangani rentang: `onChange` untuk klik yang sama diabaikan.
  const rangeHandledRef = useRef(false);
  const rowUploads = useMemo<ProofFieldUploads>(
    () => ({
      entries: uploads,
      add: (files) => onUploadFiles(clientId, files),
      retry: onRetryUpload,
      remove: onCancelUpload,
    }),
    [uploads, clientId, onUploadFiles, onRetryUpload, onCancelUpload],
  );
  // Data cap dari kolom baris (primitif, jadi baris `memo` lain tak ikut dirender ulang).
  const stampSerial = serialLabel(row);
  const stamp = useMemo<StampPreviewInput | undefined>(
    () =>
      !showStamp
        ? undefined
        : {
            serial: stampSerial,
            itemLabel: row.itemLabel,
            buLabel: row.buLabel,
            locationLabel: row.locationLabel,
            actorTeam: 'QC',
          },
    [stampSerial, row.itemLabel, row.buLabel, row.locationLabel, showStamp],
  );
  return (
    <tr
      data-tour="serial-row"
      data-result={row.result ?? (status.tone === 'ok' ? 'ok' : 'incomplete')}
      className={cn(
        'align-top',
        status.tone === 'error' && 'bg-destructive/5',
        status.tone === 'warn' && 'bg-warning-text/5',
        row.selected && 'bg-muted/50',
      )}
    >
      <td className="px-2 py-1.5">
        <input
          type="checkbox"
          className="size-4 accent-primary"
          data-tour="serial-row-select"
          aria-label={`Pilih baris ${row.serial}`}
          checked={row.selected}
          disabled={disabled}
          onChange={(event) => {
            if (rangeHandledRef.current) {
              rangeHandledRef.current = false;
              return;
            }
            onSelect(row.clientId, event.target.checked);
          }}
          onMouseDown={(event) => {
            rangeHandledRef.current = false;
            rangeProps.onMouseDown(event);
          }}
          onPointerDown={rangeProps.onPointerDown}
          onBlur={rangeProps.onBlur}
          onKeyDown={(event) => {
            rangeHandledRef.current = false;
            rangeProps.onKeyDown(event);
          }}
          onKeyUp={rangeProps.onKeyUp}
          onClick={(event) => {
            rangeHandledRef.current = false;
            rangeProps.onClick(event);
            if (!event.defaultPrevented) return;
            rangeHandledRef.current = true;
            // `preventDefault` pada kotak centang asli membuat peramban mengembalikan nilai
            // DOM setelah render; samakan lagi dengan keadaan baris terbaru.
            const node = event.currentTarget;
            setTimeout(() => {
              rangeHandledRef.current = false;
              node.checked = selectedRef.current;
            }, 0);
          }}
        />
      </td>
      <td className="whitespace-nowrap px-2 py-1" data-tour="serial-row-actions">
        {readOnly ? null : (
          <ActionButton
            action="edit"
            compact
            label={`Detail ${row.serial}`}
            disabled={disabled}
            onClick={() => onOpenDetail(row.clientId)}
          />
        )}
        <ActionButton
          action="delete"
          compact
          label={`Hapus ${row.serial}`}
          disabled={disabled}
          onClick={() => onRemove(row.clientId)}
        />
      </td>
      <td className="px-2 py-1.5 text-xs text-muted-foreground tabular-nums">{index + 1}</td>
      <td className="px-2 py-1">
        {row.serialCount === 2 && !isRecheck(row) && onCommitPair ? (
          <PairSerialField
            serial={row.serial}
            serial2={row.serial2 ?? ''}
            label={`baris ${index + 1}`}
            disabled={disabled || readOnly}
            lockedFirst={row.source === 'countrylock'}
            {...(activeSlot ? { activeSlot: activeSlot.slot } : {})}
            onChange={(next) => onCommitPair(row.clientId, next)}
          />
        ) : (
          <SerialCell
            clientId={row.clientId}
            serial={row.serial}
            onCommitSerial={onCommitSerial}
            disabled={disabled}
            locked={readOnly || row.source === 'countrylock'}
          />
        )}
      </td>
      <td className="max-w-56 px-2 py-1.5 text-sm">
        <ItemCell
          row={row}
          ownEmail={ownEmail}
          defaultStickers={defaultStickers?.get(stickerPairOf(row, ownEmail).key)}
        />
      </td>
      {showQc ? (
        <td className="max-w-56 px-2 py-1.5">
          <QcState row={row} formRequired={formRequired} />
        </td>
      ) : null}
      {onVerdict ? (
        <td className="px-2 py-1.5">
          <RowVerdictControl
            row={row}
            formPending={formRequired && row.qcForm === undefined}
            disabled={disabled || readOnly}
            onChange={(verdict, failNote) => onVerdict(row.clientId, verdict, failNote)}
          />
        </td>
      ) : null}
      <td className="max-w-44 px-2 py-1">
        <span className="block truncate text-sm" title={row.locationLabel}>
          {row.locationLabel || '—'}
        </span>
        <Input
          type="date"
          aria-label={`Tanggal uji ${row.serial}`}
          className="mt-1 h-8 w-36"
          value={row.testDate}
          disabled={disabled || readOnly}
          onChange={(event) => onEdit(row.clientId, { testDate: event.target.value })}
        />
      </td>
      <td className="min-w-24 px-2 py-1.5">
        <ProofPhotoField
          value={row.proofPhotos}
          uploads={rowUploads}
          max={SERIAL_PROOF_LIMITS.perEntryMax}
          disabled={disabled || readOnly}
          label={row.serial}
          stamp={stamp}
          onChange={(proofPhotos) => onEdit(row.clientId, { proofPhotos })}
        />
      </td>
      <td className={cn('min-w-28 max-w-56 px-2 py-1.5 text-xs', TONE_CLASS[status.tone])}>
        {status.text !== '' ? <ClampedText text={status.text} /> : null}
      </td>
    </tr>
  );
});

/** Tabel sementara hasil pindai/tempel; sel dapat diedit, kolom Hasil memberi tanda warna per baris. */
export function StagingTable({
  rows,
  onSelect,
  onSelectAll,
  onSelectMany,
  onEdit,
  onCommitSerial,
  onCommitPair,
  activeSlot,
  onOpenDetail,
  onVerdict,
  onRemove,
  disabled = false,
  lockedIds,
  readOnly = false,
  positions,
  showStamp = false,
  uploadEntries,
  onUploadFiles,
  onRetryUpload,
  onCancelUpload,
  defaultStickers,
  qcFormByItem,
  failReportProblems,
  ownEmail,
}: StagingTableProps) {
  const allSelected = rows.length > 0 && rows.every((row) => row.selected);
  const showQc = useMemo(
    () =>
      rows.some(
        (row) =>
          row.qcForm !== undefined ||
          row.needsFormRefill === true ||
          row.qcFormRequired === true ||
          qcFormByItem?.has(row.itemId) === true,
      ),
    [rows, qcFormByItem],
  );
  const ids = useMemo(() => rows.map((row) => row.clientId), [rows]);
  const selectedIds = useMemo(
    () => new Set(rows.filter((row) => row.selected).map((row) => row.clientId)),
    [rows],
  );
  const { checkboxProps } = useRangeSelect({
    ids,
    isSelected: (id) => selectedIds.has(id),
    apply: (ids, on) => {
      onSelectMany(ids, on);
      return undefined;
    },
  });
  const uploadsByRow = useMemo(() => {
    const grouped = new Map<string, UploadEntry[]>();
    for (const entry of uploadEntries) {
      const list = grouped.get(entry.owner);
      if (list) list.push(entry);
      else grouped.set(entry.owner, [entry]);
    }
    return grouped;
  }, [uploadEntries]);
  return (
    <div className="relative isolate max-h-[max(16rem,min(70dvh,calc(100dvh-var(--headroom-offset,3.5rem)-7rem)))] overflow-x-auto overflow-y-auto rounded-md border">
      <table className="w-full border-separate border-spacing-0 text-left [&_td]:border-b [&_th]:border-b [&_tbody_tr:last-child_td]:border-b-0">
        <caption className="sr-only">Draft serial yang akan disimpan</caption>
        <thead className="text-xs text-muted-foreground [&_th]:sticky [&_th]:top-0 [&_th]:z-10 [&_th]:bg-muted">
          <tr>
            <th scope="col" className="px-2 py-2">
              <input
                type="checkbox"
                className="size-4 accent-primary"
                aria-label="Pilih semua baris"
                checked={allSelected}
                disabled={disabled}
                onChange={(event) => onSelectAll(event.target.checked)}
              />
            </th>
            <th scope="col" className="px-2 py-2">
              <span className="sr-only">Aksi</span>
            </th>
            <th scope="col" className="px-2 py-2 font-medium">
              #
            </th>
            <th scope="col" className="px-2 py-2 font-medium">
              Serial
            </th>
            <th scope="col" className="px-2 py-2 font-medium">
              Tipe
            </th>
            {showQc ? (
              <th scope="col" className="px-2 py-2 font-medium">
                Form QC
              </th>
            ) : null}
            {onVerdict ? (
              <th scope="col" className="px-2 py-2 font-medium">
                Lolos QC
              </th>
            ) : null}
            <th scope="col" className="px-2 py-2 font-medium">
              Lokasi dan tanggal uji
            </th>
            <th scope="col" className="px-2 py-2 font-medium">
              Foto
            </th>
            <th scope="col" className="px-2 py-2 font-medium">
              Hasil
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <RowView
              key={row.clientId}
              row={row}
              index={(positions?.get(row.clientId) ?? index + 1) - 1}
              showQc={showQc}
              formRequired={row.qcFormRequired === true || qcFormByItem?.has(row.itemId) === true}
              failReportProblem={failReportProblems?.get(row.clientId) ?? null}
              ownEmail={ownEmail}
              onSelect={onSelect}
              checkboxProps={checkboxProps}
              onEdit={onEdit}
              onCommitSerial={onCommitSerial}
              {...(onCommitPair ? { onCommitPair } : {})}
              activeSlot={activeSlot?.clientId === row.clientId ? activeSlot : null}
              onOpenDetail={onOpenDetail}
              {...(onVerdict ? { onVerdict } : {})}
              onRemove={onRemove}
              disabled={disabled}
              locked={lockedIds?.has(row.clientId) === true}
              readOnly={readOnly}
              showStamp={showStamp}
              uploads={uploadsByRow.get(row.clientId) ?? NO_UPLOADS}
              onUploadFiles={onUploadFiles}
              onRetryUpload={onRetryUpload}
              onCancelUpload={onCancelUpload}
              {...(defaultStickers ? { defaultStickers } : {})}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}
