import { useMemo, useState } from 'react';
import { ColumnMapping } from '@/components/import/column-mapping';
import { SourcePicker } from '@/components/import/source-picker';
import { Select } from '@/components/select';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import {
  COLUMN_ROLE_OPTIONS,
  type ColumnRole,
  describeLongNumberWarnings,
  extractArrivalRows,
  mappingProblem,
} from '../lib/column-guess';
import { isSupportedSheetFile, type ParsedSheet, resolveSheetCellText } from '../lib/read-sheet';
import { ImportProblemsDialog } from './import-lists-dialogs';

const PREVIEW_ROWS = 5;
const isMonoRole = (role: string): boolean =>
  role === 'serial' || role === 'serial2' || role === 'carton';

export interface ImportColumnsStepProps {
  /** Nama file asal yang dibaca (untuk keterangan). */
  fileName?: string;
  sheet: ParsedSheet | null;
  roles: ColumnRole[];
  reading?: boolean;
  readError?: string | null;
  onFilePick?: (file: File) => void;
  /** Ambil Google Spreadsheet dari tautan. */
  onLink?: (url: string) => void;
  /** Nama semua tab berkas; pilihan tab tampil bila lebih dari satu. */
  tabNames?: readonly string[];
  onTabChange?: (tab: string) => void;
  /** Baris pertama file dibaca sebagai header (bawaan true). */
  hasHeader?: boolean;
  onHasHeaderChange?: (hasHeader: boolean) => void;
  onRolesChange: (roles: ColumnRole[]) => void;
  onNext?: () => void;
  /** Sembunyikan tombol Lanjut internal saat tombol sudah ditaruh di bar `FormPage`. */
  hideNextButton?: boolean;
}

/** Lencana hitungan masalah; bila ada isinya menjadi tombol yang membuka daftar barisnya. */
function ProblemBadge({
  count,
  label,
  onOpen,
}: {
  count: number;
  label: string;
  onOpen: () => void;
}) {
  const badge = (
    <Badge color={count > 0 ? 'warning' : 'secondary'} variant="soft">
      {count} {label}
    </Badge>
  );
  if (count === 0) return badge;
  return (
    <button
      type="button"
      className="rounded-full underline decoration-dotted underline-offset-2"
      aria-label={`Lihat ${count} ${label}`}
      onClick={onOpen}
    >
      {badge}
    </button>
  );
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
  onLink,
  tabNames = [],
  onTabChange,
  hasHeader = true,
  onHasHeaderChange,
  onRolesChange,
  onNext,
  hideNextButton = false,
}: ImportColumnsStepProps) {
  const [dropError, setDropError] = useState<string | null>(null);
  const [problemKind, setProblemKind] = useState<'invalid' | 'duplicate' | null>(null);

  const problem = useMemo(() => (sheet ? mappingProblem(roles) : null), [sheet, roles]);
  const extracted = useMemo(
    () => (sheet && problem === null ? extractArrivalRows(sheet, roles) : null),
    [sheet, roles, problem],
  );
  const longNumberWarning = useMemo(
    () => (extracted ? describeLongNumberWarnings(extracted.longNumberWarnings, 'columns') : null),
    [extracted],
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
      <SourcePicker
        loaded={
          sheet
            ? {
                name: fileName || sheet.sheetName,
                detail: (
                  <>
                    Lembar &ldquo;{sheet.sheetName}&rdquo; · {sheet.rows.length} baris data ·{' '}
                    {hasHeader ? 'baris pertama dibaca sebagai header' : 'tanpa header'}
                  </>
                ),
              }
            : null
        }
        reading={reading}
        onFiles={onFilePick ? handleIncomingFiles : undefined}
        onLink={onLink}
        emptyTitle="Pilih atau jatuhkan file kedatangan"
      />

      {tabNames.length > 1 && onTabChange ? (
        <div className="max-w-xs">
          <Select
            id="arrival-sheet-tab"
            label="Tab yang diimpor"
            value={sheet?.sheetName ?? tabNames[0] ?? ''}
            options={tabNames.map((name) => ({ value: name, label: name }))}
            disabled={reading}
            onValueChange={onTabChange}
          />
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
          {onHasHeaderChange ? (
            <div className="flex items-center gap-2">
              <Checkbox
                id="arrival-has-header"
                checked={hasHeader}
                disabled={reading}
                onCheckedChange={(checked) => onHasHeaderChange(checked === true)}
              />
              <Label htmlFor="arrival-has-header">Baris pertama adalah header</Label>
            </div>
          ) : null}

          <Alert color="info">
            <AlertTitle>Pilih kolom yang dipakai</AlertTitle>
            <AlertDescription>
              Tampil {previewRows.length} baris pertama dari {sheet.rows.length} baris. Setiap
              vendor bisa berbeda format, jadi tentukan kolom Serial dan Tipe (SKU); Carton ID dan
              Serial 2 opsional. Kolom lain diabaikan.
            </AlertDescription>
          </Alert>

          {problem ? (
            <Alert color="warning">
              <AlertTitle>Pemetaan kolom belum lengkap</AlertTitle>
              <AlertDescription>{problem}</AlertDescription>
            </Alert>
          ) : null}

          {longNumberWarning ? (
            <Alert color="warning">
              <AlertTitle>{longNumberWarning.title}</AlertTitle>
              <AlertDescription>{longNumberWarning.description}</AlertDescription>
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

          <ColumnMapping
            idPrefix="arrival-col-role"
            headers={sheet.header.map((_, index) => columnLabel(index))}
            roles={roles}
            options={COLUMN_ROLE_OPTIONS}
            previewRows={previewRows.length}
            cellText={(row, column) =>
              resolveSheetCellText(sheet, row, column, isMonoRole(roles[column] ?? 'ignore'))
            }
            isMono={isMonoRole}
            onRoleChange={updateRole}
          />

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
                <ProblemBadge
                  count={extracted.duplicateCount}
                  label="serial ganda"
                  onOpen={() => setProblemKind('duplicate')}
                />
                <ProblemBadge
                  count={extracted.invalidCount}
                  label="baris ditolak"
                  onOpen={() => setProblemKind('invalid')}
                />
              </>
            ) : (
              <Badge color="secondary" variant="soft">
                {sheet.rows.length} baris
              </Badge>
            )}
          </div>

          {extracted ? (
            <ImportProblemsDialog
              open={problemKind !== null}
              onOpenChange={(open) => {
                if (!open) setProblemKind(null);
              }}
              kind={problemKind ?? 'invalid'}
              problems={extracted.problems}
            />
          ) : null}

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
