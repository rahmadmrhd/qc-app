import { normalizeModelKey } from '@shared/items';
import { useQueries } from '@tanstack/react-query';
import { FileSpreadsheet } from 'lucide-react';
import { useId, useMemo, useState } from 'react';
import { FilePicker } from '@/components/file-dialog';
import { Select } from '@/components/select';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api, describeError } from '@/lib/api';
import { newUuid } from '@/lib/uuid';
import { describeLongNumberWarnings } from '@/modules/arrival/lib/column-guess';
import {
  applyHeaderMode,
  isSupportedSheetFile,
  looksHeaderless,
  type ParsedSheet,
  readSheetTabs,
} from '@/modules/arrival/lib/read-sheet';
import type { Defaults } from '../lib/draft';
import { todayWib } from '../lib/locations';
import type { QcsnImport } from '../lib/qcsn';
import {
  extractSheetRows,
  guessPattern,
  guessPeriodFromFileName,
  headerNamesOf,
  parseTabName,
  rolesOf,
  SHEET_ROLE_OPTIONS,
  type SheetPattern,
  type SheetRole,
} from '../lib/sheet-import';
import { serialItemMatchQueryOptions } from '../queries';
import { SerialItemPicker } from './serial-item-picker';

const FILE_MAX_BYTES = 10 * 1024 * 1024;
/** Banyak teks Tipe berbeda yang dicocokkan otomatis (satu permintaan per teks); sisanya dipilih tangan. */
const TYPE_MATCH_MAX = 50;
const PROBLEMS_SHOWN = 20;

const PATTERNS: { value: SheetPattern; label: string; description: string }[] = [
  {
    value: 'monthly',
    label: 'Satu berkas per bulan',
    description: 'Nama tab adalah tanggalnya (1, 2, 3, ...).',
  },
  {
    value: 'yearly',
    label: 'Satu berkas per tahun',
    description: 'Nama tab adalah bulannya (Januari, Februari, ...).',
  },
  {
    value: 'single',
    label: 'Satu tanggal atau kolom tanggal',
    description: 'Tanggal dipilih di sini atau dibaca dari kolom tanggal.',
  },
];

const MONTHS = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
].map((label, index) => ({ value: String(index + 1), label }));

export interface ImportSheetDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Isian Default form Catat: dipakai untuk BU, Lokasi, dan data yang tak ada di berkas. */
  defaults: Defaults;
  /** Sisa baris yang masih muat di draft. */
  capacity: number;
  onImport: (result: QcsnImport, fileName: string) => void;
}

export function ImportSheetDialog({ open, onOpenChange, ...rest }: ImportSheetDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="full-on-phone" className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Impor Excel atau Google Sheets</DialogTitle>
          <DialogDescription>
            Data masuk ke draft dulu dan baru tersimpan saat Anda menekan Simpan.
          </DialogDescription>
        </DialogHeader>
        <ImportSheetBody {...rest} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

interface Book {
  name: string;
  tabs: ParsedSheet[];
  date1904: boolean;
}

interface PickedItem {
  itemId: string;
  itemLabel: string;
}

const dayNumber = (text: string) => {
  const value = Number(text);
  return Number.isInteger(value) && value >= 1 && value <= 31 ? value : undefined;
};

function ImportSheetBody({
  defaults,
  capacity,
  onImport,
  onClose,
}: Pick<ImportSheetDialogProps, 'defaults' | 'capacity' | 'onImport'> & { onClose: () => void }) {
  const id = useId();
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [book, setBook] = useState<Book | null>(null);
  const [hasHeader, setHasHeader] = useState(true);
  const [pattern, setPattern] = useState<SheetPattern>('single');
  const [month, setMonth] = useState('');
  const [year, setYear] = useState('');
  const [date, setDate] = useState(defaults.testDate);
  const [tabDays, setTabDays] = useState<Record<string, string>>({});
  const [tabMonths, setTabMonths] = useState<Record<string, string>>({});
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const [roles, setRoles] = useState<Record<string, SheetRole>>({});
  const [picked, setPicked] = useState<Record<string, PickedItem | null>>({});

  async function load(file: File) {
    if (!isSupportedSheetFile(file)) {
      setError('Pilih berkas .xlsx, .xls, atau .csv.');
      return;
    }
    if (file.size > FILE_MAX_BYTES) {
      setError('Berkas lebih dari 10 MB.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { tabs, date1904 } = await readSheetTabs(file);
      const period = guessPeriodFromFileName(file.name);
      setBook({ name: file.name, tabs, date1904 });
      setPattern(
        guessPattern(
          tabs.map((tab) => tab.sheetName),
          file.name,
        ),
      );
      setMonth(period.month === undefined ? '' : String(period.month));
      setYear(period.year === undefined ? '' : String(period.year));
      setHasHeader(!(tabs[0] && looksHeaderless(tabs[0])));
      setTabDays({});
      setTabMonths({});
      setToggled({});
      setRoles({});
      setPicked({});
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Berkas tidak bisa dibaca');
    } finally {
      setBusy(false);
    }
  }

  async function fetchLink() {
    setBusy(true);
    setError(null);
    try {
      const data = await api('serials.fetchSheet', { url: link.trim() });
      const name = data.filename.toLowerCase().endsWith('.xlsx')
        ? data.filename
        : `${data.filename}.xlsx`;
      await load(new File([new Uint8Array(data.bytes)], name));
    } catch (cause) {
      setError(describeError(cause));
      setBusy(false);
    }
  }

  const monthNumber = Number(month) || 0;
  const yearNumber = /^20\d\d$/.test(year) ? Number(year) : 0;
  // Di-memo: berkas berisi ribuan baris tak boleh diurai ulang tiap ketikan di field lain.
  const tabs = useMemo(
    () =>
      (book?.tabs ?? []).map((raw, index) => {
        const name = raw.sheetName;
        const parsed = parseTabName(name, pattern);
        const day = tabDays[name] ?? (pattern === 'monthly' ? String(parsed?.day ?? '') : '');
        const tabMonth = tabMonths[name] ?? String(parsed?.month ?? '');
        const ready =
          pattern === 'single' ||
          (pattern === 'monthly' ? dayNumber(day) !== undefined : Number(tabMonth) > 0);
        const otherPeriod =
          (pattern === 'monthly' &&
            monthNumber > 0 &&
            parsed?.month !== undefined &&
            parsed.month !== monthNumber) ||
          (parsed?.year !== undefined && yearNumber > 0 && parsed.year !== yearNumber);
        const checked =
          ready && !otherPeriod && (toggled[name] ?? (pattern === 'single' ? index === 0 : true));
        const sheet = applyHeaderMode(raw, hasHeader);
        return { name, sheet, day, month: tabMonth, ready, checked, otherPeriod };
      }),
    [book, pattern, tabDays, tabMonths, toggled, monthNumber, yearNumber, hasHeader],
  );
  const periodReady =
    pattern === 'single' || (yearNumber > 0 && (pattern === 'yearly' || monthNumber > 0));
  const extract = useMemo(() => {
    const included = tabs.filter((tab) => tab.checked);
    if (!book || !periodReady || included.length === 0) return null;
    return extractSheetRows({
      tabs: included.map((tab) => ({
        sheet: tab.sheet,
        date: {
          ...(dayNumber(tab.day) === undefined ? {} : { day: dayNumber(tab.day) as number }),
          ...(Number(tab.month) > 0 ? { month: Number(tab.month) } : {}),
        },
      })),
      roles,
      period: {
        pattern,
        month: monthNumber,
        year: pattern === 'single' ? Number((date || todayWib()).slice(0, 4)) : yearNumber,
        date,
      },
      date1904: book.date1904,
      today: todayWib(),
    });
  }, [book, tabs, periodReady, roles, pattern, monthNumber, yearNumber, date]);
  const included = tabs.filter((tab) => tab.checked);

  // Kolom dari semua tab terpilih, digabung menurut judulnya.
  const columns = new Map<string, SheetRole>();
  for (const tab of included.length > 0 ? included : tabs) {
    const headers = headerNamesOf(tab.sheet);
    rolesOf(headers, roles).forEach((role, index) => {
      const header = headers[index] as string;
      if (!columns.has(header)) columns.set(header, role);
    });
  }

  const typeTexts = new Map<string, string>();
  for (const row of extract?.rows ?? []) {
    const key = normalizeModelKey(row.type);
    if (key !== '' && !typeTexts.has(key)) typeTexts.set(key, row.type);
  }
  const types = [...typeTexts];
  const searches = useQueries({
    queries: types.slice(0, TYPE_MATCH_MAX).map(([, text]) => serialItemMatchQueryOptions(text)),
  });
  const matching = searches.some((search) => search.isPending && search.fetchStatus !== 'idle');
  const matchFailed = searches.some((search) => search.isError);
  const matches = new Map<string, PickedItem>();
  types.forEach(([key], index) => {
    const found = (searches[index]?.data?.items ?? []).filter(
      (item) =>
        normalizeModelKey(item.model ?? '') === key || normalizeModelKey(item.label) === key,
    );
    // Lebih dari satu Item bertipe sama (beda merk) = tidak ditebak.
    if (found.length === 1 && found[0]) {
      matches.set(key, { itemId: found[0].id, itemLabel: found[0].label });
    }
  });
  const fallback: PickedItem = { itemId: defaults.itemId, itemLabel: defaults.itemLabel };
  // Tipe tak dikenal tidak diam-diam memakai Item Default: ratusan baris bisa tercatat dengan Item yang salah.
  const chosenFor = (key: string): PickedItem => picked[key] ?? { itemId: '', itemLabel: '' };
  const itemFor = (type: string): PickedItem => {
    const key = normalizeModelKey(type);
    return key === '' ? fallback : (matches.get(key) ?? chosenFor(key));
  };
  const unmatched = matching ? [] : types.filter(([key]) => !matches.has(key));

  const unpicked = unmatched.filter(([key]) => chosenFor(key).itemId === '');
  const rowCount = extract?.rows.length ?? 0;
  const over = rowCount > capacity;
  const warning = describeLongNumberWarnings(extract?.warnings ?? [], 'entry');

  function add() {
    if (!book || !extract) return;
    const capturedAt = new Date().toISOString();
    onImport(
      {
        rows: extract.rows.map((row) => {
          const item = itemFor(row.type);
          return {
            clientId: newUuid(),
            serial: row.serial,
            ...(row.serial2 === undefined ? {} : { serial2: row.serial2 }),
            testDate: row.testDate,
            itemId: item.itemId,
            itemLabel: item.itemLabel,
            buId: defaults.buId,
            buLabel: defaults.buLabel,
            locationId: defaults.locationId,
            locationLabel: defaults.locationLabel,
            sample: row.sample ?? defaults.sample,
            note: row.note || defaults.note,
            status: 'good',
            source: 'manual',
            capturedAt,
            // Data lama: stiker sudah tertempel dulu, jadi stok tidak dipotong lagi.
            stickers: [],
          };
        }),
        problems: [],
        fatal: null,
        warning: null,
      },
      book.name,
    );
    onClose();
  }

  return (
    <>
      <div className="space-y-4">
        <div className="space-y-2">
          <FilePicker
            accept={[]}
            anyType
            disabled={busy}
            onFiles={(files) => files[0] && void load(files[0])}
          >
            <FileSpreadsheet aria-hidden /> {book ? 'Ganti berkas' : 'Pilih berkas'}
          </FilePicker>
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              event.stopPropagation();
              if (link.trim() !== '') void fetchLink();
            }}
          >
            <div className="min-w-48 flex-1 space-y-1">
              <Label htmlFor={`${id}-link`}>Atau tautan Google Spreadsheet</Label>
              <Input
                id={`${id}-link`}
                type="url"
                inputMode="url"
                placeholder="https://docs.google.com/spreadsheets/d/..."
                value={link}
                onChange={(event) => setLink(event.target.value)}
              />
            </div>
            <Button type="submit" variant="outline" color="primary" disabled={busy || link === ''}>
              Ambil
            </Button>
          </form>
          <p className="text-xs text-muted-foreground">
            Spreadsheet harus dibagikan ke "siapa saja yang punya link".
          </p>
        </div>
        {busy ? <p role="status">Membaca data...</p> : null}
        {error ? (
          <Alert color="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}

        {book ? (
          <>
            <p className="text-sm font-medium break-all">{book.name}</p>
            <fieldset className="space-y-2">
              <legend className="mb-1 text-sm font-medium">Susunan berkas</legend>
              {PATTERNS.map((option) => (
                <label key={option.value} className="flex cursor-pointer items-start gap-2">
                  <input
                    type="radio"
                    name={`${id}-pattern`}
                    className="mt-0.5 size-4 shrink-0 accent-primary"
                    checked={pattern === option.value}
                    onChange={() => {
                      setPattern(option.value);
                      setTabDays({});
                      setTabMonths({});
                      setToggled({});
                    }}
                  />
                  <span>
                    <span className="block text-sm">{option.label}</span>
                    <span className="block text-xs text-muted-foreground">
                      {option.description}
                    </span>
                  </span>
                </label>
              ))}
            </fieldset>

            <div className="flex flex-wrap gap-3">
              {pattern === 'monthly' ? (
                <div className="w-40">
                  <Select
                    id={`${id}-month`}
                    label="Bulan"
                    required
                    value={month}
                    onValueChange={setMonth}
                    options={MONTHS}
                  />
                </div>
              ) : null}
              {pattern === 'single' ? (
                <div className="space-y-1">
                  <Label htmlFor={`${id}-date`}>Tanggal (bila tak ada kolom tanggal)</Label>
                  <Input
                    id={`${id}-date`}
                    type="date"
                    max={todayWib()}
                    value={date}
                    onChange={(event) => setDate(event.target.value)}
                  />
                </div>
              ) : (
                <div className="w-28 space-y-1">
                  <Label htmlFor={`${id}-year`} required>
                    Tahun
                  </Label>
                  <Input
                    id={`${id}-year`}
                    inputMode="numeric"
                    maxLength={4}
                    value={year}
                    onChange={(event) => setYear(event.target.value)}
                  />
                </div>
              )}
            </div>

            <Label className="flex items-center gap-2">
              <Checkbox
                checked={hasHeader}
                onCheckedChange={(value) => setHasHeader(value === true)}
              />
              Baris pertama adalah judul kolom
            </Label>

            <p className="text-xs text-muted-foreground">
              Lokasi dan BU mengikuti isian Default.
              {defaults.locationId === ''
                ? ' Lokasi Default belum diisi, jadi tiap baris perlu dilengkapi di draft.'
                : ` Lokasi: ${defaults.locationLabel}.`}
            </p>

            <section aria-label="Tab" className="space-y-2">
              <h3 className="text-sm font-medium">Tab yang diimpor</h3>
              <ul className="space-y-2">
                {tabs.map((tab, index) => (
                  <li key={tab.name} className="flex flex-wrap items-center gap-2 text-sm">
                    <Label className="flex min-w-32 flex-1 items-center gap-2">
                      <Checkbox
                        checked={tab.checked}
                        disabled={!tab.ready || tab.otherPeriod}
                        onCheckedChange={(value) =>
                          setToggled((prev) => ({ ...prev, [tab.name]: value === true }))
                        }
                      />
                      <span className="break-all">{tab.name}</span>
                    </Label>
                    {pattern === 'yearly' ? (
                      <div className="w-36">
                        <Select
                          id={`${id}-month-${index}`}
                          label={`Bulan tab ${tab.name}`}
                          hideLabel
                          placeholder="Bulan"
                          value={tab.month}
                          onValueChange={(value) =>
                            setTabMonths((prev) => ({ ...prev, [tab.name]: value }))
                          }
                          options={MONTHS}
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
                          setTabDays((prev) => ({ ...prev, [tab.name]: event.target.value }))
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
                        Nama tab tidak terbaca sebagai {pattern === 'monthly' ? 'tanggal' : 'bulan'}
                        ; isi dulu agar ikut diimpor.
                      </span>
                    )}
                    {tab.otherPeriod ? (
                      <span className="w-full text-xs text-warning-text">
                        Nama tab menyebut bulan atau tahun lain, jadi tidak ikut diimpor. Sesuaikan
                        bulan dan tahun di atas, atau impor tab ini terpisah sesudahnya.
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
              {pattern === 'yearly' ? (
                <p className="text-xs text-muted-foreground">
                  Hari hanya dipakai untuk baris yang tidak punya kolom tanggal.
                </p>
              ) : null}
            </section>

            <section aria-label="Kolom" className="space-y-2">
              <h3 className="text-sm font-medium">Isi tiap kolom</h3>
              <div className="grid gap-2 sm:grid-cols-2">
                {[...columns].map(([header, role], index) => (
                  <Select
                    key={header}
                    id={`${id}-role-${index}`}
                    label={header}
                    value={role}
                    onValueChange={(value) =>
                      setRoles((prev) => ({ ...prev, [header]: value as SheetRole }))
                    }
                    options={SHEET_ROLE_OPTIONS}
                  />
                ))}
              </div>
            </section>

            {unmatched.length > 0 ? (
              <section aria-label="Tipe tak dikenal" className="space-y-2">
                <h3 className="text-sm font-medium">Tipe yang tidak dikenali</h3>
                <p className="text-xs text-muted-foreground">
                  Pilih Item untuk tiap tipe sebelum menambahkan barisnya.
                </p>
                {unpicked.length > 0 && fallback.itemId !== '' ? (
                  <Button
                    type="button"
                    variant="outline"
                    color="primary"
                    size="sm"
                    onClick={() =>
                      setPicked((prev) => ({
                        ...prev,
                        ...Object.fromEntries(unpicked.map(([key]) => [key, fallback])),
                      }))
                    }
                  >
                    Pakai Item Default ({fallback.itemLabel}) untuk {unpicked.length} tipe
                  </Button>
                ) : null}
                {unmatched.map(([key, text]) => (
                  <SerialItemPicker
                    key={key}
                    id={`${id}-item-${key}`}
                    label={`Item untuk "${text}"`}
                    value={chosenFor(key)}
                    onChange={(next) => setPicked((prev) => ({ ...prev, [key]: next }))}
                  />
                ))}
              </section>
            ) : null}
            {matching ? <p role="status">Mencocokkan tipe...</p> : null}
            {matchFailed ? (
              <p className="text-sm text-warning-text">
                Sebagian tipe gagal dicocokkan (jaringan). Periksa pilihan Item di atas.
              </p>
            ) : null}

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
                <h3 className="text-sm font-medium">
                  {extract.problems.length} baris bermasalah (tidak ikut diimpor)
                </h3>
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
            {over ? (
              <Alert color="destructive">
                <AlertDescription>
                  {rowCount} baris melebihi sisa draft ({capacity} baris). Pilih tab lebih sedikit,
                  atau simpan dulu isi draft.
                </AlertDescription>
              </Alert>
            ) : null}
          </>
        ) : null}
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" color="secondary" onClick={onClose}>
          Batal
        </Button>
        <Button
          type="button"
          disabled={
            busy ||
            matching ||
            unpicked.length > 0 ||
            rowCount === 0 ||
            over ||
            Boolean(extract?.mappingError)
          }
          onClick={add}
        >
          Tambahkan {rowCount} baris
        </Button>
      </DialogFooter>
    </>
  );
}
