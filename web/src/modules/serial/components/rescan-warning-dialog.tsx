import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { formatStamp } from '@/lib/format-stamp';
import { RESCAN_LIST_MAX, type RescanWarning } from '../lib/rescan';
import type { SaveConfirmGroup, SaveConfirmSummary } from '../lib/save-confirm';

export interface RescanWarningDialogProps {
  open: boolean;
  warnings: readonly RescanWarning[];
  /** Ringkasan isian (langkah konfirmasi Simpan); digabung dengan daftar cek ulang dalam satu dialog. */
  summary?: SaveConfirmSummary;
  /** Baris Cek ulang yang mungkin sudah tersimpan oleh kiriman sebelumnya. */
  repeats?: readonly { clientId: string; serial: string }[];
  onContinue(): void;
  onCancel(): void;
}

/** Baris ringkasan berupa teks (Serial Number). */
function summaryText(summary: SaveConfirmSummary): { label: string; value: string }[] {
  return [
    {
      label: 'Serial Number',
      value: `${summary.total}${summary.newCount > 0 ? ` (${summary.newCount} baru)` : ''}`,
    },
    ...(summary.failCount
      ? [
          {
            label: 'Tidak lolos',
            value: `${summary.failCount} (wajib dibuatkan laporan rusak sebelum disimpan)`,
          },
        ]
      : []),
  ];
}

/** Satu kartu per kombinasi unik BU, Item, Lokasi, dan Tanggal uji, dengan detail setiap field dan jumlah serial. */
function GroupCards({ groups }: { groups: readonly SaveConfirmGroup[] }) {
  return (
    <div className="grid gap-2">
      {groups.map((group) => (
        <div
          key={`${group.bu}|${group.item}|${group.location}|${group.testDate}|${group.movedFrom ?? ''}`}
          className="space-y-1 rounded-md border bg-muted/40 p-3 text-sm"
        >
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
            <dt className="text-muted-foreground">BU</dt>
            <dd>{group.bu || '-'}</dd>
            {group.movedFrom ? (
              <>
                <dt className="text-muted-foreground">Pindah</dt>
                <dd>Pindah dari BU {group.movedFrom}</dd>
              </>
            ) : null}
            <dt className="text-muted-foreground">Tipe</dt>
            <dd>{group.item || '-'}</dd>
            <dt className="text-muted-foreground">Lokasi</dt>
            <dd>{group.location || '-'}</dd>
            <dt className="text-muted-foreground">Tanggal uji</dt>
            <dd>{group.testDate || '-'}</dd>
          </dl>
          <div className="space-y-0.5 pt-1">
            <p className="text-muted-foreground">Stiker</p>
            {group.stickers.length === 0 ? (
              <p>Tidak ada</p>
            ) : (
              <ul className="space-y-0.5">
                {group.stickers.map((sticker) => (
                  <li key={sticker.name}>
                    {sticker.name} × {sticker.qty}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <p className="pt-1 font-medium">{group.count} serial</p>
        </div>
      ))}
    </div>
  );
}

/** Peringatan saat Simpan: serial yang discan ulang di BU dan lokasi yang sama dengan catatan terakhirnya. */
export function RescanWarningDialog({
  open,
  warnings,
  summary,
  repeats = [],
  onContinue,
  onCancel,
}: RescanWarningDialogProps) {
  const shown = warnings.slice(0, RESCAN_LIST_MAX);
  const rest = warnings.length - shown.length;
  const hasWarnings = warnings.length > 0;
  const asks = hasWarnings || repeats.length > 0;
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && onCancel()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{asks ? 'Lanjut atau tidak?' : 'Simpan catatan ini?'}</AlertDialogTitle>
          <AlertDialogDescription>
            {hasWarnings
              ? `${warnings.length} serial ini sudah dicatat di BU dan lokasi yang sama. Kalau memang mau dicek ulang, lanjutkan; kalau tidak sengaja, batalkan dan periksa lagi tabelnya.`
              : 'Periksa ringkasan berikut sebelum disimpan.'}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {summary ? (
          <div className="space-y-3">
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
              {summaryText(summary).map((line) => (
                <div key={line.label} className="contents">
                  <dt className="text-muted-foreground">{line.label}</dt>
                  <dd>{line.value}</dd>
                </div>
              ))}
            </dl>
            <GroupCards groups={summary.groups} />
          </div>
        ) : null}
        {hasWarnings ? (
          <ul className="space-y-1 text-sm" aria-label="Serial yang sudah dicatat">
            {shown.map((warning) => (
              <li key={warning.clientId} className="break-words">
                <span className="font-mono">{warning.serial}</span>
                <span className="text-muted-foreground">
                  {' '}
                  oleh {warning.actorName}
                  {warning.at ? `, ${formatStamp(warning.at)}` : ''}
                </span>
              </li>
            ))}
            {rest > 0 ? <li className="text-muted-foreground">dan {rest} lainnya</li> : null}
          </ul>
        ) : null}
        {repeats.length > 0 ? (
          <div className="space-y-1 text-sm">
            <p className="font-medium text-warning-text">
              Cek ulang baris ini mungkin sudah tersimpan. Simpan lagi akan mencatat cek ulang baru
              dan memotong stok stiker lagi.
            </p>
            <ul className="space-y-1" aria-label="Cek ulang yang mungkin dobel">
              {repeats.slice(0, RESCAN_LIST_MAX).map((row) => (
                <li key={row.clientId} className="break-words font-mono">
                  {row.serial}
                </li>
              ))}
              {repeats.length > RESCAN_LIST_MAX ? (
                <li className="text-muted-foreground">
                  dan {repeats.length - RESCAN_LIST_MAX} lainnya
                </li>
              ) : null}
            </ul>
          </div>
        ) : null}
        <AlertDialogFooter>
          <Button type="button" variant="outline" color="primary" onClick={onCancel}>
            Batal
          </Button>
          <Button type="button" color="primary" onClick={onContinue}>
            {asks ? 'Lanjut menyimpan' : 'Simpan'}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
