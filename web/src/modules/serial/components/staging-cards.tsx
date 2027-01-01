import { SERIAL_PROOF_LIMITS } from '@shared/serials';
import { memo, useMemo } from 'react';
import {
  LongPressHint,
  SelectionBar,
  StartSelectButton,
} from '@/components/data-table/selection-bar';
import { useLongPressSelect } from '@/components/data-table/use-long-press-select';
import type { RowSelection } from '@/components/data-table/use-row-selection';
import { AttachmentView } from '@/components/file-dialog';
import type { UploadEntry } from '@/components/file-dialog/use-background-uploads';
import { MobileCard } from '@/components/mobile/mobile-card';
import { useRegisterSelectMode } from '@/components/page/select-mode';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { type StagingRow, type StagingSticker, stickerPairOf } from '../lib/draft';
import { serialLabel } from '../lib/labels';
import { rowVerdict } from '../lib/qc-form';
import type { StampPreviewInput } from '../lib/stamp-preview';
import { PhotoAddMenu, ProofPhotoAdder } from './proof-photo-adder';
import { QcFormBadge } from './qc-form-badge';
import { FAIL_REPORT_HINT, RowVerdictControl } from './row-verdict';
import {
  RowBadges,
  rowStatus,
  SENDING_STATUS,
  type StagingTableProps,
  TONE_CLASS,
} from './staging-table';

export type StagingCardsProps = Pick<
  StagingTableProps,
  | 'rows'
  | 'onSelect'
  | 'onSelectAll'
  | 'onSelectMany'
  | 'onOpenDetail'
  | 'disabled'
  | 'lockedIds'
  | 'readOnly'
  | 'positions'
  | 'defaultStickers'
  | 'ownEmail'
  | 'qcFormByItem'
  | 'failReportProblems'
> & {
  /** Mengubah hasil baris; ada = tiap kartu punya tombol Lolos / Tidak lolos. */
  onVerdict?: StagingTableProps['onVerdict'];
  /** Unggahan foto bukti yang berjalan/gagal; tiap kartu menampilkan milik barisnya dengan Ulangi/Buang/Batalkan. */
  uploadEntries?: readonly UploadEntry[];
  onRetryUpload?: (key: string) => void;
  onCancelUpload?: (key: string) => void;
  /** Mengantrekan berkas foto bukti untuk satu baris; ada = tiap kartu punya tombol Tambah foto (Ambil/Upload). */
  onUploadFiles?: StagingTableProps['onUploadFiles'];
  /** Tampilkan pratinjau cap di kamera foto. */
  showStamp?: boolean;
};

const NO_UPLOADS: readonly UploadEntry[] = [];

interface CardViewProps {
  row: StagingRow;
  index: number;
  onSelect: StagingTableProps['onSelect'];
  onOpenDetail: StagingTableProps['onOpenDetail'];
  onVerdict?: StagingTableProps['onVerdict'];
  disabled: boolean;
  locked: boolean;
  readOnly: boolean;
  /** Mode pilih (tekan lama): kotak centang tampil dan ketukan kartu mengubah pilihan. */
  selecting: boolean;
  bind: (id: string) => object;
  uploads: readonly UploadEntry[];
  onRetryUpload: ((key: string) => void) | undefined;
  onCancelUpload: ((key: string) => void) | undefined;
  onUploadFiles: StagingTableProps['onUploadFiles'] | undefined;
  showStamp: boolean;
  defaultStickers: readonly StagingSticker[] | undefined;
  formRequired: boolean;
  failReportProblem: string | null;
  ownEmail: string | undefined;
}

const CardView = memo(function CardView({
  row,
  index,
  onSelect,
  onOpenDetail,
  onVerdict,
  disabled: busy,
  locked,
  readOnly,
  selecting,
  bind,
  uploads,
  onRetryUpload,
  onCancelUpload,
  onUploadFiles,
  showStamp,
  defaultStickers,
  formRequired,
  failReportProblem,
  ownEmail,
}: CardViewProps) {
  const disabled = busy || locked;
  const status = locked
    ? SENDING_STATUS
    : rowStatus(row, { formRequired, failReportProblem, ownEmail });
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
  // Foto selesai + unggahan yang berjalan sudah mengisi kuota; yang gagal tidak.
  const reserved = uploads.filter((entry) => entry.phase !== 'failed').length;
  const room = Math.max(0, SERIAL_PROOF_LIMITS.perEntryMax - row.proofPhotos.length - reserved);
  const place = [row.locationLabel, row.testDate].filter((part) => part !== '').join(' · ');
  const itemLine = [row.itemLabel, row.buLabel].filter((part) => part !== '').join(' · ');
  return (
    <MobileCard
      selected={row.selected}
      tone={status.tone === 'error' ? 'error' : status.tone === 'warn' ? 'warn' : undefined}
      rootProps={{
        'data-tour': 'serial-row',
        'data-result': row.result ?? (status.tone === 'ok' ? 'ok' : 'incomplete'),
        className: selecting
          ? 'select-none [-webkit-touch-callout:none]'
          : '[-webkit-touch-callout:none] data-[pressing]:select-none',
        ...bind(row.clientId),
      }}
      leading={
        selecting ? (
          // Lajur sentuh 44 px: seret dari sini memilih rentang kartu (hanya lajur ini yang `touch-none`).
          <span data-select-lane className="flex size-11 touch-none items-center justify-center">
            <input
              type="checkbox"
              className="size-5 shrink-0 accent-primary"
              data-tour="serial-row-select"
              aria-label={`Pilih baris ${row.serial}`}
              checked={row.selected}
              disabled={disabled}
              onChange={(event) => onSelect(row.clientId, event.target.checked)}
            />
          </span>
        ) : undefined
      }
      title={
        <button
          type="button"
          aria-label={`Ubah baris ${row.serial}`}
          // Nama tombol (aria-label) menimpa isinya: status masalah dibacakan lewat deskripsi, kartu siap tanpa deskripsi.
          aria-describedby={status.tone === 'ok' ? undefined : `row-status-${row.clientId}`}
          disabled={disabled}
          className="block w-full min-w-0 space-y-1 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-70"
          onClick={() => {
            if (!readOnly) onOpenDetail(row.clientId);
          }}
        >
          <span className="flex items-baseline gap-2">
            <span className="text-xs text-muted-foreground tabular-nums">{index + 1}</span>
            <span className="min-w-0 break-all font-mono text-sm font-semibold">
              {row.serialCount === 2 ? (
                <>
                  <span className="block">{row.serial}</span>
                  <span
                    className={cn(
                      'block',
                      (row.serial2 ?? '') === '' && 'font-normal text-warning-text',
                    )}
                  >
                    {(row.serial2 ?? '') === '' ? 'SN 2 menunggu scan' : row.serial2}
                  </span>
                </>
              ) : (
                row.serial
              )}
            </span>
          </span>
          <span className="block text-sm">{itemLine || '—'}</span>
          <span className="block text-xs text-muted-foreground">{place || '—'}</span>
          {/* Lencana status hanya untuk baris yang perlu ditinjau; kartu siap tidak membawa teks status. */}
          {status.tone !== 'ok' || row.proofPhotos.length > 0 ? (
            <span className="flex flex-wrap items-center gap-1 text-xs">
              {status.tone !== 'ok' ? (
                <span
                  id={`row-status-${row.clientId}`}
                  className={cn(
                    'max-w-full break-words rounded-lg border px-1.5 py-px font-medium',
                    TONE_CLASS[status.tone],
                  )}
                >
                  {status.text}
                </span>
              ) : null}
              {row.proofPhotos.length > 0 ? (
                <span className="rounded-full border px-1.5 py-px text-muted-foreground">
                  {row.proofPhotos.length} foto
                </span>
              ) : null}
            </span>
          ) : null}
          {row.needsFormRefill === true ? (
            <span className="block pt-0.5" data-testid="row-qc-form">
              <Badge variant="soft" color="warning">
                Form berubah, isi ulang
              </Badge>
            </span>
          ) : formRequired && row.qcForm === undefined ? (
            <span className="block pt-0.5" data-testid="row-qc-form">
              <Badge variant="soft" color="warning">
                Form belum diisi
              </Badge>
            </span>
          ) : row.qcForm ? (
            <span className="block pt-0.5" data-testid="row-qc-form">
              <QcFormBadge qcForm={row.qcForm} />
            </span>
          ) : null}
          <RowBadges row={row} defaultStickers={defaultStickers} ownEmail={ownEmail} />
        </button>
      }
      footer={
        // Di luar tombol (tombol tak boleh bersarang): tambah foto langsung dari kartu, dan unggahan baris ini dapat
        // diulang/dibuang/dibatalkan.
        onVerdict || onUploadFiles || uploads.length > 0 ? (
          <div className="space-y-2">
            {onVerdict ? (
              <div className="space-y-1">
                <RowVerdictControl
                  row={row}
                  formPending={formRequired && row.qcForm === undefined}
                  disabled={disabled || selecting || readOnly}
                  onChange={(verdict, failNote) => onVerdict(row.clientId, verdict, failNote)}
                />
                {rowVerdict(row) === 'fail' ? (
                  <p className="text-xs text-warning-text">{FAIL_REPORT_HINT}</p>
                ) : null}
              </div>
            ) : null}
            {onUploadFiles && !readOnly ? (
              <ProofPhotoAdder
                room={room}
                disabled={disabled || selecting}
                stamp={stamp}
                onAdd={(files) => onUploadFiles(row.clientId, files)}
              >
                {(triggers) => (
                  <PhotoAddMenu
                    triggers={triggers}
                    size="sm"
                    label={`Foto (${row.proofPhotos.length + reserved})`}
                  />
                )}
              </ProofPhotoAdder>
            ) : null}
            {uploads.length > 0 ? (
              <AttachmentView
                items={[]}
                pending={uploads}
                layout="list"
                label={`foto ${row.serial}`}
                disabled={disabled}
                onRetry={onRetryUpload}
                onCancel={onCancelUpload}
              />
            ) : null}
          </div>
        ) : undefined
      }
    />
  );
});

/**
 * Draft sebagai daftar kartu (layar < 768 px): tanpa scroll horizontal; mengetuk kartu membuka dialog "Ubah baris".
 * Memilih beberapa baris = tekan lama kartu (mode pilih: kotak centang, ketuk = ubah pilihan, "Pilih semua" di header
 * mode pilih); hapus lewat bar aksi pilihan atau dialog.
 */
export function StagingCards({
  rows,
  onSelect,
  onSelectAll,
  onSelectMany,
  onOpenDetail,
  onVerdict,
  disabled = false,
  lockedIds,
  readOnly = false,
  positions,
  uploadEntries,
  onRetryUpload,
  onCancelUpload,
  onUploadFiles,
  showStamp = false,
  defaultStickers,
  qcFormByItem,
  failReportProblems,
  ownEmail,
}: StagingCardsProps) {
  // Adaptor ke `RowSelection` agar mode pilih tahan-lama kit dipakai ulang (pilihan sebenarnya tetap di baris draft).
  const selection = useMemo<RowSelection>(() => {
    const selected = new Set(rows.filter((row) => row.selected).map((row) => row.clientId));
    return {
      selected,
      count: selected.size,
      toggle: (id) => onSelect(id, !selected.has(id)),
      setAll: (ids, on) => onSelectMany(ids, on),
      remove: () => undefined,
      clear: () => onSelectAll(false),
    };
  }, [rows, onSelect, onSelectAll, onSelectMany]);
  const ids = useMemo(() => rows.map((row) => row.clientId), [rows]);
  const { selecting, bind, enter, exit } = useLongPressSelect(
    disabled ? undefined : selection,
    true,
    { ids },
  );
  const allSelected = ids.length > 0 && ids.every((id) => selection.selected.has(id));
  // Mode pilih = SATU bar bawah (bar pilihan Serial lewat `SelectModeProvider` RecordPage); header kit di atas daftar
  // hanya cadangan bila tak ada penampung (P5).
  const hosted = useRegisterSelectMode(selecting, {
    count: selection.count,
    allSelected,
    exit,
    toggleAll: () => onSelectAll(!allSelected),
  });
  const uploadsByRow = useMemo(() => {
    const byRow = new Map<string, UploadEntry[]>();
    for (const entry of uploadEntries ?? []) {
      const list = byRow.get(entry.owner);
      if (list) list.push(entry);
      else byRow.set(entry.owner, [entry]);
    }
    return byRow;
  }, [uploadEntries]);
  return (
    <div className="space-y-2">
      {selecting && !hosted ? <SelectionBar selection={selection} ids={ids} onExit={exit} /> : null}
      {!selecting && !disabled && rows.length > 0 ? (
        <>
          <StartSelectButton label="Pilih baris draft" onStart={enter} tour="serial-row-select" />
          <LongPressHint />
        </>
      ) : null}
      <ul aria-label="Draft serial yang akan disimpan" className="space-y-2">
        {rows.map((row, index) => (
          <CardView
            key={row.clientId}
            row={row}
            index={(positions?.get(row.clientId) ?? index + 1) - 1}
            onSelect={onSelect}
            onOpenDetail={onOpenDetail}
            {...(onVerdict ? { onVerdict } : {})}
            disabled={disabled}
            locked={lockedIds?.has(row.clientId) === true}
            readOnly={readOnly}
            selecting={selecting}
            bind={bind}
            uploads={uploadsByRow.get(row.clientId) ?? NO_UPLOADS}
            onRetryUpload={onRetryUpload}
            onCancelUpload={onCancelUpload}
            onUploadFiles={onUploadFiles}
            showStamp={showStamp}
            ownEmail={ownEmail}
            defaultStickers={defaultStickers?.get(stickerPairOf(row, ownEmail).key)}
            formRequired={row.qcFormRequired === true || qcFormByItem?.has(row.itemId) === true}
            failReportProblem={failReportProblems?.get(row.clientId) ?? null}
          />
        ))}
      </ul>
    </div>
  );
}
