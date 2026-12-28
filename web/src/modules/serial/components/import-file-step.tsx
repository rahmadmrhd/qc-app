import { ColumnMapping } from '@/components/import/column-mapping';
import { SourcePicker } from '@/components/import/source-picker';
import { Select } from '@/components/select';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { describeLongNumberWarnings } from '@/modules/arrival/lib/column-guess';
import { resolveSheetCellText } from '@/modules/arrival/lib/read-sheet';
import { todayWib } from '../lib/locations';
import {
  type BookSettings,
  type BookTab,
  columnsOf,
  MONTH_OPTIONS,
  SHEET_PATTERNS,
  type SheetBook,
} from '../lib/sheet-book';
import { SHEET_ROLE_OPTIONS, type SheetExtract, type SheetRole } from '../lib/sheet-import';

const PREVIEW_ROWS = 5;
const PROBLEMS_SHOWN = 20;
const isSerialRole = (role: string) => role === 'serial' || role === 'serial2';

export interface ImportFileStepProps {
  book: SheetBook | null;
  tabs: readonly BookTab[];
  settings: BookSettings;
  onSettings: (patch: Partial<BookSettings>) => void;
  roles: Record<string, SheetRole>;
  onRoles: (roles: Record<string, SheetRole>) => void;
  extract: SheetExtract | null;
  reading: boolean;
  error: string | null;
  onFiles: (files: readonly File[]) => void;
  onLink: (url: string) => void;
}

/** Langkah 1 impor Serial Number: sumber, susunan berkas, tab, dan pemetaan kolom. */
export function ImportFileStep({
  book,
  tabs,
  settings,
  onSettings,
  roles,
  onRoles,
  extract,
  reading,
  error,
  onFiles,
  onLink,
}: ImportFileStepProps) {
  const { pattern } = settings;
  const columns = columnsOf(tabs, roles);
  const rowCount = extract?.rows.length ?? 0;
  const warning = describeLongNumberWarnings(extract?.warnings ?? [], 'entry');

  function changeRole(column: number, value: string) {
    const target = columns[column];
    if (!target) return;
    const next = { ...roles, [target.header]: value as SheetRole };
    // Peran unik pindah: kolom lama menjadi Abaikan.
    if (value !== 'ignore') {
      for (const other of columns) {
        if (other !== target && other.role === value) next[other.header] = 'ignore';
      }
    }
    onRoles(next);
  }

  return (
    <div className="space-y-4">
      <SourcePicker
        loaded={book ? { name: book.name, detail: `${book.tabs.length} tab` } : null}
        reading={reading}
        onFiles={onFiles}
        onLink={onLink}
      />
      {error ? (
        <Alert color="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}

      {book ? (
        <>
          <div className="flex flex-wrap items-end gap-3">
            <div className="w-72 max-w-full">
              <Select
                id="serial-import-pattern"
                label="Susunan berkas"
                value={pattern}
                options={SHEET_PATTERNS}
                onValueChange={(value) =>
                  onSettings({
                    pattern: value as BookSettings['pattern'],
                    tabDays: {},
                    tabMonths: {},
                    toggled: {},
                  })
                }
              />
            </div>
            {pattern === 'monthly' ? (
              <div className="w-40">
                <Select
                  id="serial-import-month"
                  label="Bulan"
                  required
                  value={settings.month}
                  onValueChange={(month) => onSettings({ month })}
                  options={MONTH_OPTIONS}
                />
              </div>
            ) : null}
            {pattern === 'single' ? (
              <div className="space-y-1">
                <Label htmlFor="serial-import-date">Tanggal uji (bila tak ada kolom tanggal)</Label>
                <Input
                  id="serial-import-date"
                  type="date"
                  max={todayWib()}
                  value={settings.date}
                  onChange={(event) => onSettings({ date: event.target.value })}
                />
              </div>
            ) : (
              <div className="w-28 space-y-1">
                <Label htmlFor="serial-import-year" required>
                  Tahun
                </Label>
                <Input
                  id="serial-import-year"
                  inputMode="numeric"
                  maxLength={4}
                  value={settings.year}
                  onChange={(event) => onSettings({ year: event.target.value })}
                />
              </div>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            {SHEET_PATTERNS.find((option) => option.value === pattern)?.description}
          </p>

          <Label className="flex items-center gap-2">
            <Checkbox
              checked={settings.hasHeader}
              onCheckedChange={(value) => onSettings({ hasHeader: value === true })}
            />
            Baris pertama adalah judul kolom
          </Label>

          <section aria-label="Tab" className="space-y-2">
            <h2 className="text-sm font-medium">Tab yang diimpor</h2>
            <ul className="space-y-2">
              {tabs.map((tab, index) => (
                <li key={tab.name} className="flex flex-wrap items-center gap-2 text-sm">
                  <Label className="flex min-w-32 flex-1 items-center gap-2">
                    <Checkbox
                      checked={tab.checked}
                      disabled={!tab.ready || tab.otherPeriod}
                      onCheckedChange={(value) =>
                        onSettings({
                          toggled: { ...settings.toggled, [tab.name]: value === true },
                        })
                      }
                    />
                    <span className="break-all">{tab.name}</span>
                  </Label>
                  {pattern === 'yearly' ? (
                    <div className="w-36">
                      <Select
                        id={`serial-import-month-${index}`}
                        label={`Bulan tab ${tab.name}`}
                        hideLabel
                        placeholder="Bulan"
                        value={tab.month}
                        onValueChange={(value) =>
                          onSettings({
                            tabMonths: { ...settings.tabMonths, [tab.name]: value },
                          })
                        }
                        options={MONTH_OPTIONS}
                      />
                    </div>
                  ) : null}
                  {pattern === 'single' ? null : (
                    <Input
                      aria-label={`Hari tab ${tab.name}`}
                      className="w-20"
                      inputMode="numeric"
                      maxLength={2}
                      placeholder="Hari"
                      value={tab.day}
                      onChange={(event) =>
                        onSettings({
                          tabDays: { ...settings.tabDays, [tab.name]: event.target.value },
                        })
                      }
                    />
                  )}
                  <span className="w-20 text-right text-muted-foreground">
                    {tab.checked
                      ? `${extract?.perTab.find((entry) => entry.name === tab.name)?.count ?? 0} baris`
                      : ''}
                  </span>
                  {tab.ready ? null : (
                    <span className="w-full text-xs text-warning-text">
                      Nama tab tidak terbaca sebagai {pattern === 'monthly' ? 'tanggal' : 'bulan'},
                      isi dulu agar ikut diimpor.
                    </span>
                  )}
                  {tab.otherPeriod ? (
                    <span className="w-full text-xs text-warning-text">
                      Nama tab menyebut bulan atau tahun lain, jadi tidak ikut diimpor.
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>

          <ColumnMapping
            idPrefix="serial-import-role"
            headers={columns.map((column) => column.header)}
            roles={columns.map((column) => column.role)}
            options={SHEET_ROLE_OPTIONS}
            previewRows={Math.min(
              PREVIEW_ROWS,
              Math.max(0, ...columns.map((column) => column.sheet.rows.length)),
            )}
            cellText={(row, index) => {
              const column = columns[index];
              if (!column || row >= column.sheet.rows.length) return '';
              return resolveSheetCellText(
                column.sheet,
                row,
                column.index,
                isSerialRole(column.role),
              );
            }}
            isMono={isSerialRole}
            onRoleChange={changeRole}
          />

          <p className="text-sm">{rowCount} baris dibaca.</p>
          {extract?.mappingError ? (
            <Alert color="warning">
              <AlertDescription>{extract.mappingError}</AlertDescription>
            </Alert>
          ) : null}
          {warning ? (
            <Alert color="warning">
              <AlertDescription>
                <strong>{warning.title}.</strong> {warning.description}
              </AlertDescription>
            </Alert>
          ) : null}
          {extract && extract.problems.length > 0 ? (
            <section aria-label="Baris bermasalah" className="space-y-1">
              <h2 className="text-sm font-medium">
                {extract.problems.length} baris bermasalah (tidak ikut diimpor)
              </h2>
              <ul className="max-h-40 space-y-1 overflow-y-auto text-xs">
                {extract.problems.slice(0, PROBLEMS_SHOWN).map((problem) => (
                  <li key={`${problem.tab}-${problem.excelRow}`} className="break-all">
                    Tab {problem.tab} baris {problem.excelRow}: {problem.reason}
                    {problem.value ? ` (${problem.value})` : ''}
                  </li>
                ))}
              </ul>
              {extract.problems.length > PROBLEMS_SHOWN ? (
                <p className="text-xs text-muted-foreground">
                  dan {extract.problems.length - PROBLEMS_SHOWN} baris lain
                </p>
              ) : null}
            </section>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
