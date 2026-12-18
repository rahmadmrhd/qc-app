import { FileSpreadsheet, Upload } from 'lucide-react';
import { useMemo, useState } from 'react';
import { FileDropZone, FilePicker } from '@/components/file-dialog';
import { Select } from '@/components/select';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useIsDesktop } from '@/hooks/use-is-desktop';
import { cn } from '@/lib/utils';
import {
  COLUMN_ROLE_OPTIONS,
  type ColumnRole,
  extractArrivalRows,
  type LongNumberWarning,
  mappingProblem,
} from '../lib/column-guess';
import { isSupportedSheetFile, type ParsedSheet, resolveSheetCellText } from '../lib/read-sheet';

const PREVIEW_ROWS = 5;
const PHONE_SAMPLE_ROWS = 2;
const MAX_WARNING_EXAMPLES = 3;

function formatLongNumberExamples(warnings: readonly LongNumberWarning[]): string {
  const examples = warnings
    .slice(0, MAX_WARNING_EXAMPLES)
    .map((w) => `Kolom "${w.columnName}" baris ${w.excelRow} (${w.address})`)
    .join(', ');
  const remaining = warnings.length - MAX_WARNING_EXAMPLES;
  return remaining > 0 ? `${examples}, dan ${remaining} sel lain` : examples;
}

export interface ImportColumnsStepProps {
  /** Nama file asal yang dibaca (untuk keterangan). */
  fileName?: string;
  sheet: ParsedSheet | null;
  roles: ColumnRole[];
  reading?: boolean;
  readError?: string | null;
  onFilePick?: (file: File) => void;
  onRolesChange: (roles: ColumnRole[]) => void;
  onNext?: () => void;
  /** Sembunyikan tombol Lanjut internal saat tombol sudah ditaruh di bar `FormPage`. */
  hideNextButton?: boolean;
}

/**
 * Langkah 1 impor Barang Masuk: memilih file `.xls`/`.xlsx`/`.csv`, melihat pratinjau 5 baris pertama,
 * dan menentukan peran kolom (Serial, Tipe/SKU, Carton ID, opsional Serial 2).
 */
export function ImportColumnsStep({
  fileName,
  sheet,
  roles,
  reading = false,
  readError = null,
  onFilePick,
  onRolesChange,
  onNext,
  hideNextButton = false,
}: ImportColumnsStepProps) {
  const desktop = useIsDesktop();
  const [dropError, setDropError] = useState<string | null>(null);

  const problem = useMemo(() => (sheet ? mappingProblem(roles) : null), [sheet, roles]);
  const extracted = useMemo(
    () => (sheet && problem === null ? extractArrivalRows(sheet, roles) : null),
    [sheet, roles, problem],
  );
  const previewRows = useMemo(() => (sheet ? sheet.rows.slice(0, PREVIEW_ROWS) : []), [sheet]);

  const errorText = readError ?? dropError;
  const canProceed =
    Boolean(sheet) && !reading && problem === null && (extracted?.rows.length ?? 0) > 0;

  function handleIncomingFiles(files: readonly File[]) {
    const file = files[0];
    if (!file) return;
    if (!isSupportedSheetFile(file)) {
      setDropError('Format file tidak didukung. Pilih file .xls, .xlsx, atau .csv.');
      return;
    }
    setDropError(null);
    onFilePick?.(file);
  }

  function updateRole(index: number, nextRole: string) {
    const role = nextRole as ColumnRole;
    const next = roles.map((current, i) => {
      if (i === index) return role;
      // Bila peran unik dipindahkan ke kolom ini, kolom lama otomatis menjadi Abaikan.
      if (role !== 'ignore' && current === role) return 'ignore';
      return current;
    });
    onRolesChange(next);
  }

  const columnLabel = (index: number) => {
    const raw = sheet?.header[index]?.trim() ?? '';
    return raw !== '' ? raw : `Kolom ${index + 1}`;
  };

  return (
    <div className="space-y-4">
      {onFilePick ? (
        <FileDropZone
          disabled={reading}
          onEntries={(dropped) => handleIncomingFiles(dropped.files.map((item) => item.file))}
          labelFor={() => 'Lepaskan file Excel atau CSV di sini'}
        >
          {sheet ? (
            <div className="flex flex-wrap items-center gap-3 rounded-lg border border-dashed border-input bg-card p-3">
              <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-success-text/15 text-success-text">
                <FileSpreadsheet className="size-4" aria-hidden />
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{fileName || sheet.sheetName}</p>
                <p className="text-xs text-muted-foreground">
                  Lembar &ldquo;{sheet.sheetName}&rdquo; · {sheet.rows.length} baris data · baris
                  pertama dibaca sebagai header
                </p>
              </div>
              <FilePicker
                accept={[]}
                anyType
                disabled={reading}
                onFiles={(files) => handleIncomingFiles(files)}
              >
                Ganti file
              </FilePicker>
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-input bg-card px-4 py-10 text-center">
              <div className="flex size-11 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                <Upload className="size-5" aria-hidden />
              </div>
              <div className="space-y-1">
                <p className="font-medium">
                  {reading ? 'Membaca file…' : 'Pilih atau jatuhkan file kedatangan'}
                </p>
                <p className="text-xs text-muted-foreground">
                  Mendukung .xls, .xlsx, dan .csv. File dibaca langsung di browser Anda.
                </p>
              </div>
              <FilePicker
                accept={[]}
                anyType
                disabled={reading}
                onFiles={(files) => handleIncomingFiles(files)}
              >
                {reading ? 'Membaca…' : 'Pilih file'}
              </FilePicker>
            </div>
          )}
        </FileDropZone>
      ) : sheet ? (
        <div className="flex items-center gap-3 rounded-lg border border-dashed border-input bg-card p-3">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-success-text/15 text-success-text">
            <FileSpreadsheet className="size-4" aria-hidden />
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate font-medium">{fileName || sheet.sheetName}</p>
            <p className="text-xs text-muted-foreground">
              Lembar &ldquo;{sheet.sheetName}&rdquo; · {sheet.rows.length} baris data · baris
              pertama dibaca sebagai header
            </p>
          </div>
        </div>
      ) : null}

      {errorText ? (
        <Alert color="destructive">
          <AlertTitle>File tidak bisa dibaca</AlertTitle>
          <AlertDescription>{errorText}</AlertDescription>
        </Alert>
      ) : null}

      {sheet ? (
        <>
          <Alert color="info">
            <AlertTitle>Pilih kolom yang dipakai</AlertTitle>
            <AlertDescription>
              Tampil {previewRows.length} baris pertama dari {sheet.rows.length} baris. Setiap
              vendor bisa berbeda format, jadi tentukan kolom Serial, Tipe (SKU), dan Carton ID.
              Kolom lain diabaikan.
            </AlertDescription>
          </Alert>

          {problem ? (
            <Alert color="warning">
              <AlertTitle>Pemetaan kolom belum lengkap</AlertTitle>
              <AlertDescription>{problem}</AlertDescription>
            </Alert>
          ) : null}

          {extracted && extracted.longNumberWarnings.length > 0 ? (
            <Alert color="warning">
              <AlertTitle>Periksa nilai angka panjang</AlertTitle>
              <AlertDescription>
                Ada {extracted.longNumberWarnings.length} nilai angka panjang yang presisinya
                mungkin sudah berubah ({formatLongNumberExamples(extracted.longNumberWarnings)}).
                Anda tetap bisa melanjutkan, tetapi periksa datanya sebelum menyimpan.
              </AlertDescription>
            </Alert>
          ) : null}

          {extracted && extracted.rows.length === 0 ? (
            <Alert color="destructive">
              <AlertTitle>Tidak ada baris yang bisa diimpor</AlertTitle>
              <AlertDescription>
                Semua baris pada kolom terpilih kosong atau tidak sah. Periksa kembali pilihan kolom
                Anda.
              </AlertDescription>
            </Alert>
          ) : null}

          {desktop ? (
            <div className="overflow-x-auto rounded-lg border bg-card">
              <table className="w-full border-separate border-spacing-0 text-sm">
                <thead>
                  <tr className="bg-muted">
                    {sheet.header.map((_, idx) => {
                      const role = roles[idx] ?? 'ignore';
                      return (
                        <th
                          // biome-ignore lint/suspicious/noArrayIndexKey: indeks kolom spreadsheet tetap
                          key={`role-${idx}`}
                          className="min-w-40 border-b px-2.5 py-2 text-left font-normal"
                        >
                          <Select
                            id={`arrival-col-role-${idx}`}
                            label={`Peran kolom ${columnLabel(idx)}`}
                            hideLabel
                            value={role}
                            options={COLUMN_ROLE_OPTIONS}
                            onValueChange={(value) => updateRole(idx, value)}
                          />
                        </th>
                      );
                    })}
                  </tr>
                  <tr className="bg-muted/60">
                    {sheet.header.map((_, idx) => (
                      <th
                        // biome-ignore lint/suspicious/noArrayIndexKey: indeks kolom spreadsheet tetap
                        key={`hdr-${idx}`}
                        className="border-b px-2.5 py-2 text-left text-xs font-medium whitespace-nowrap text-muted-foreground"
                      >
                        {columnLabel(idx)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {previewRows.map((_, rowIdx) => (
                    <tr
                      // biome-ignore lint/suspicious/noArrayIndexKey: indeks baris pratinjau tetap
                      key={`row-${rowIdx}`}
                      className="hover:bg-muted/40"
                    >
                      {sheet.header.map((_, colIdx) => {
                        const role = roles[colIdx] ?? 'ignore';
                        const isMono = role === 'serial' || role === 'serial2' || role === 'carton';
                        const cellText = resolveSheetCellText(sheet, rowIdx, colIdx, isMono);
                        return (
                          <td
                            // biome-ignore lint/suspicious/noArrayIndexKey: koordinat sel pratinjau tetap
                            key={`cell-${rowIdx}-${colIdx}`}
                            className={cn(
                              'border-b px-2.5 py-2 whitespace-nowrap',
                              role === 'ignore' && 'text-muted-foreground',
                              isMono && 'font-mono text-xs',
                            )}
                          >
                            {cellText || <span className="text-muted-foreground">—</span>}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="space-y-2.5">
              {sheet.header.map((_, idx) => {
                const role = roles[idx] ?? 'ignore';
                const isMono = role === 'serial' || role === 'serial2' || role === 'carton';
                const samples = previewRows
                  .slice(0, PHONE_SAMPLE_ROWS)
                  .map((_, sampleRowIdx) => resolveSheetCellText(sheet, sampleRowIdx, idx, isMono))
                  .filter((value) => value !== '');
                const extraCount = Math.max(0, previewRows.length - PHONE_SAMPLE_ROWS);
                return (
                  <div
                    // biome-ignore lint/suspicious/noArrayIndexKey: indeks kolom spreadsheet tetap
                    key={`card-${idx}`}
                    data-slot="column-card"
                    className="space-y-2 rounded-lg border bg-card p-3"
                  >
                    <Select
                      id={`arrival-col-role-${idx}`}
                      label={`Kolom ${columnLabel(idx)}`}
                      value={role}
                      options={COLUMN_ROLE_OPTIONS}
                      onValueChange={(value) => updateRole(idx, value)}
                    />
                    {samples.length > 0 ? (
                      <div
                        className={cn(
                          'flex flex-col gap-0.5 text-xs',
                          role === 'ignore' && 'text-muted-foreground',
                          isMono && 'font-mono',
                        )}
                      >
                        {samples.map((sample, sampleIdx) => (
                          <span
                            // biome-ignore lint/suspicious/noArrayIndexKey: urutan contoh baris tetap
                            key={`s-${sampleIdx}`}
                            className="truncate"
                          >
                            {sample}
                          </span>
                        ))}
                        {extraCount > 0 ? (
                          <span className="text-muted-foreground">+{extraCount} baris lagi</span>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            {extracted ? (
              <>
                <Badge color="success" variant="soft">
                  {extracted.serialCount} baris dibaca
                </Badge>
                <Badge color="info" variant="soft">
                  {extracted.skuCounts.length} SKU
                </Badge>
                <Badge color="info" variant="soft">
                  {extracted.cartonCount} karton
                </Badge>
                <Badge
                  color={extracted.duplicateCount > 0 ? 'warning' : 'secondary'}
                  variant="soft"
                >
                  {extracted.duplicateCount} serial ganda
                </Badge>
                <Badge color={extracted.invalidCount > 0 ? 'warning' : 'secondary'} variant="soft">
                  {extracted.invalidCount} baris ditolak
                </Badge>
              </>
            ) : (
              <Badge color="secondary" variant="soft">
                {sheet.rows.length} baris
              </Badge>
            )}
          </div>

          {onNext && !hideNextButton ? (
            <div className="flex justify-end pt-2">
              <Button
                type="button"
                color="primary"
                variant="solid"
                disabled={!canProceed}
                onClick={onNext}
              >
                Lanjut
              </Button>
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
