import { lazy, Suspense, useMemo, useState } from 'react';
import { SourcePicker } from '@/components/import/source-picker';
import { Select } from '@/components/select';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { describeLongNumberWarnings } from '@/modules/arrival/lib/column-guess';
import { todayWib } from '../lib/locations';
import {
  allowsAsIs,
  type BookSettings,
  type BookTab,
  columnsOf,
  gridOf,
  MONTH_OPTIONS,
  reassignRole,
  SHEET_PATTERNS,
  type SheetBook,
} from '../lib/sheet-book';
import {
  headerNamesOf,
  type ProblemKind,
  type SheetExtract,
  type SheetRole,
} from '../lib/sheet-import';
import { ImportSheetTabs } from './import-sheet-tabs';

const ImportGrid = lazy(() => import('./import-grid'));

const KIND_LABELS: Record<ProblemKind, string> = {
  scientific: 'notasi ilmiah',
  precision: 'angka di atas 15 digit',
  two_numbers: 'dua nomor dalam satu sel',
  bad_serial: 'nomor tidak sah',
  bad_date: 'tanggal tidak sah',
  long_note: 'catatan terlalu panjang',
  duplicate: 'serial ganda',
};

export interface CellChange {
  rowKey: string;
  /** Indeks kolom asli di berkas. */
  column: number;
  value: string;
}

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
  ignored: ReadonlySet<string>;
  onEdit: (changes: CellChange[]) => void;
  onIgnore: (rowKeys: string[], ignored: boolean) => void;
  onAsIs: (rowKeys: string[]) => void;
}

/** Langkah 1 impor Serial Number: sumber, susunan berkas, dan seluruh isi berkas yang bisa diperbaiki. */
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
  ignored,
  onEdit,
  onIgnore,
  onAsIs,
}: ImportFileStepProps) {
  const { pattern } = settings;
  const columns = columnsOf(tabs, roles);
  const rowCount = extract?.rows.length ?? 0;
  const problems = useMemo(
    () => new Map(extract?.problems.map((problem) => [problem.key, problem])),
    [extract],
  );
  const [chosenTab, setChosenTab] = useState('');
  const tab =
    tabs.find((entry) => entry.name === chosenTab) ??
    tabs.find((entry) => entry.checked) ??
    tabs[0];
  const grid = useMemo(
    () => (tab ? gridOf(tab.sheet, roles, problems, ignored, book?.date1904) : null),
    [tab, roles, problems, ignored, book?.date1904],
  );
  // Daftar baris dibekukan saat filter dinyalakan, agar baris yang baru diperbaiki tidak hilang.
  const [filter, setFilter] = useState<{ book: SheetBook; keys: ReadonlySet<string> } | null>(null);
  const kept = filter && filter.book === book ? filter.keys : null;
  const shownRows = useMemo(
    () =>
      grid && kept
        ? grid.rows.filter((row) => kept.has(row.key) || problems.has(row.key))
        : (grid?.rows ?? []),
    [grid, kept, problems],
  );
  const kinds = new Map<ProblemKind, string[]>();
  for (const problem of extract?.problems ?? []) {
    kinds.set(problem.kind, [...(kinds.get(problem.kind) ?? []), problem.key]);
  }
  const asIsKeys = (extract?.problems ?? []).filter(allowsAsIs).map((problem) => problem.key);
  const warning = describeLongNumberWarnings(extract?.warnings ?? [], 'entry');

  function changeRole(header: string, value: SheetRole) {
    onRoles(
      reassignRole(
        tabs
          .filter((entry) => entry.checked || entry.name === tab?.name)
          .map((entry) => headerNamesOf(entry.sheet)),
        roles,
        header,
        value,
        Object.fromEntries(columns.map((column) => [column.header, column.role])),
      ),
    );
  }

  function edit(changes: { rowKey: string; column: string; value: string }[]) {
    const real = changes.flatMap(({ rowKey, column, value }) => {
      const target = grid?.columns.find((entry) => entry.key === column);
      const row = grid?.rows.find((entry) => entry.key === rowKey);
      // Keluar dari sel tanpa mengubah isinya tidak boleh menghapus keputusan baris.
      const shown = row?.cells[column];
      // Editor satu baris membuang baris baru, jadi versi tanpa baris baru juga dianggap tidak berubah.
      return target &&
        shown !== undefined &&
        value !== shown &&
        value !== shown.replace(/[\r\n]/g, '')
        ? [{ rowKey, column: target.column, value }]
        : [];
    });
    if (real.length > 0) onEdit(real);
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
          {problems.size > 0 ? (
            <Alert color="warning">
              <AlertDescription className="space-y-2">
                <p>{problems.size} baris bermasalah belum diperbaiki atau diabaikan.</p>
                <div className="flex flex-wrap gap-2">
                  {[...kinds].map(([kind, keys]) => (
                    <Button
                      key={kind}
                      type="button"
                      size="sm"
                      variant="outline"
                      color="secondary"
                      onClick={() => onIgnore(keys, true)}
                    >
                      Abaikan {keys.length}: {KIND_LABELS[kind]}
                    </Button>
                  ))}
                  {asIsKeys.length > 0 ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      color="warning"
                      onClick={() => onAsIs(asIsKeys)}
                    >
                      Pakai apa adanya {asIsKeys.length}: {KIND_LABELS.two_numbers}
                    </Button>
                  ) : null}
                </div>
              </AlertDescription>
            </Alert>
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            <Badge color="success" variant="soft">
              {rowCount} baris dibaca
            </Badge>
            <Badge color={problems.size > 0 ? 'warning' : 'secondary'} variant="soft">
              {problems.size} baris bermasalah
            </Badge>
            {ignored.size > 0 ? (
              <Badge color="secondary" variant="soft">
                {ignored.size} diabaikan
              </Badge>
            ) : null}
            {extract && extract.blank.length > 0 ? (
              <Badge color="secondary" variant="soft">
                {extract.blank.length} tanpa serial
              </Badge>
            ) : null}
            <Label className="ml-auto flex items-center gap-2">
              <Checkbox
                checked={kept !== null}
                onCheckedChange={(value) =>
                  setFilter(value === true ? { book, keys: new Set(problems.keys()) } : null)
                }
              />
              Hanya bermasalah
            </Label>
          </div>

          {tab && grid ? (
            <Suspense fallback={<p role="status">Memuat tabel…</p>}>
              <ImportGrid
                key={tab.name}
                columns={grid.columns}
                rows={shownRows}
                onEdit={edit}
                onRole={changeRole}
                onToggleIgnore={(key, ignore) => onIgnore([key], ignore)}
                onAsIs={(key) => onAsIs([key])}
              />
            </Suspense>
          ) : null}

          <ImportSheetTabs
            tabs={tabs}
            active={tab?.name ?? ''}
            onActive={setChosenTab}
            settings={settings}
            onSettings={onSettings}
            problemsIn={(name) =>
              extract?.problems.filter((problem) => problem.tab === name).length ?? 0
            }
          />
        </>
      ) : null}
    </div>
  );
}
