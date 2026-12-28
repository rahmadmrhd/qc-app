import { Select } from '@/components/select';
import { useIsDesktop } from '@/hooks/use-is-desktop';
import { cn } from '@/lib/utils';

const PHONE_SAMPLE_ROWS = 2;

export interface ColumnMappingProps {
  idPrefix: string;
  /** Judul tiap kolom. */
  headers: readonly string[];
  /** Peran tiap kolom (sejajar `headers`); `ignore` = diabaikan. */
  roles: readonly string[];
  options: readonly { value: string; label: string }[];
  /** Banyak baris pratinjau. */
  previewRows: number;
  cellText: (row: number, column: number) => string;
  isMono?: (role: string) => boolean;
  onRoleChange: (column: number, role: string) => void;
}

/** Pemetaan peran kolom impor dengan pratinjau: tabel di desktop, kartu per kolom di ponsel. */
export function ColumnMapping({
  idPrefix,
  headers,
  roles,
  options,
  previewRows,
  cellText,
  isMono = () => false,
  onRoleChange,
}: ColumnMappingProps) {
  const desktop = useIsDesktop();
  const rows = Array.from({ length: previewRows }, (_, index) => index);
  const select = (column: number, hideLabel: boolean) => (
    <Select
      id={`${idPrefix}-${column}`}
      label={`${hideLabel ? 'Peran kolom' : 'Kolom'} ${headers[column]}`}
      hideLabel={hideLabel}
      value={roles[column] ?? 'ignore'}
      options={[...options]}
      onValueChange={(value) => onRoleChange(column, value)}
    />
  );

  if (desktop) {
    return (
      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-full border-separate border-spacing-0 text-sm">
          <thead>
            <tr className="bg-muted">
              {headers.map((_, idx) => (
                <th
                  // biome-ignore lint/suspicious/noArrayIndexKey: indeks kolom spreadsheet tetap
                  key={`role-${idx}`}
                  className="min-w-40 border-b px-2.5 py-2 text-left font-normal"
                >
                  {select(idx, true)}
                </th>
              ))}
            </tr>
            <tr className="bg-muted/60">
              {headers.map((header, idx) => (
                <th
                  // biome-ignore lint/suspicious/noArrayIndexKey: indeks kolom spreadsheet tetap
                  key={`hdr-${idx}`}
                  className="border-b px-2.5 py-2 text-left text-xs font-medium whitespace-nowrap text-muted-foreground"
                >
                  {header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((rowIdx) => (
              <tr key={`row-${rowIdx}`} className="hover:bg-muted/40">
                {headers.map((_, colIdx) => {
                  const role = roles[colIdx] ?? 'ignore';
                  const mono = isMono(role);
                  return (
                    <td
                      // biome-ignore lint/suspicious/noArrayIndexKey: koordinat sel pratinjau tetap
                      key={`cell-${rowIdx}-${colIdx}`}
                      className={cn(
                        'border-b px-2.5 py-2 whitespace-nowrap',
                        role === 'ignore' && 'text-muted-foreground',
                        mono && 'font-mono text-xs',
                      )}
                    >
                      {cellText(rowIdx, colIdx) || <span className="text-muted-foreground">—</span>}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      {headers.map((_, idx) => {
        const role = roles[idx] ?? 'ignore';
        const samples = rows
          .slice(0, PHONE_SAMPLE_ROWS)
          .map((row) => cellText(row, idx))
          .filter((value) => value !== '');
        const extraCount = Math.max(0, previewRows - PHONE_SAMPLE_ROWS);
        return (
          <div
            // biome-ignore lint/suspicious/noArrayIndexKey: indeks kolom spreadsheet tetap
            key={`card-${idx}`}
            data-slot="column-card"
            className="space-y-2 rounded-lg border bg-card p-3"
          >
            {select(idx, false)}
            {samples.length > 0 ? (
              <div
                className={cn(
                  'flex flex-col gap-0.5 text-xs',
                  role === 'ignore' && 'text-muted-foreground',
                  isMono(role) && 'font-mono',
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
  );
}
