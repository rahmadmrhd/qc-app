import type {
  SerialItemOptionDto,
  SerialRowInput,
  SerialRowResult,
  SerialStickerPick,
} from '@shared/contract';
import { normalizeModelKey } from '@shared/items';
import { normalizeSerial, SERIAL_LIMITS, type SerialRecordMode } from '@shared/serials';
import { useQueries, useQueryClient } from '@tanstack/react-query';
import { useBlocker } from '@tanstack/react-router';
import { type FormEvent, useDeferredValue, useMemo, useState } from 'react';
import { useUnsavedChanges } from '@/app/pwa/unsaved-changes';
import { ImportStepper } from '@/components/import/import-stepper';
import { FormPage } from '@/components/page/form-page';
import { FormSection } from '@/components/page/form-section';
import { Select } from '@/components/select';
import { Alert, AlertDescription } from '@/components/ui/alert';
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
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useStackNavigation } from '@/hooks/use-stack-navigation';
import { describeError } from '@/lib/api/describe-error';
import { leaveBlocker } from '@/lib/leave-blocker';
import { newUuid } from '@/lib/uuid';
import { fetchSheetFile, sheetErrorText } from '@/modules/arrival/lib/fetch-sheet';
import {
  isSupportedSheetFile,
  looksHeaderless,
  readSheetTabs,
} from '@/modules/arrival/lib/read-sheet';
import { useArrivalSerialCheck } from '@/modules/arrival/lib/use-arrival-serial-check';
import { existingBuProblem, existingProblem, storedDifferences } from '../lib/draft';
import {
  existingByNumber,
  importChunks,
  importRejection,
  stickerPicks,
  TOO_MANY_STICKERS_MESSAGE,
} from '../lib/import-save';
import { todayWib } from '../lib/locations';
import { type BookSettings, extractBook, type SheetBook, tabsOf } from '../lib/sheet-book';
import {
  guessPattern,
  guessPeriodFromFileName,
  type SheetRole,
  type SheetRow,
} from '../lib/sheet-import';
import {
  serialItemMatchQueryOptions,
  serialItemsByIdQueryOptions,
  serialLookupManyQueryOptions,
  serialStickerOptionsQueryOptions,
  useSaveSerialBatch,
} from '../queries';
import { ImportFileStep } from './import-file-step';
import { RecheckBuField, useWritableBus } from './recheck-bu-field';
import { SerialItemPicker } from './serial-item-picker';
import { SerialLocationField } from './serial-location-field';
import { defaultStickerChoice, StickerChecklist, useApplicableStickers } from './sticker-checklist';

const FORM_ID = 'serial-import-form';
const STEPS = ['File dan kolom', 'Default dan simpan'];
const FILE_MAX_BYTES = 10 * 1024 * 1024;
/** Banyak teks Tipe berbeda yang dicocokkan otomatis (satu permintaan per teks); sisanya dipilih tangan. */
const TYPE_MATCH_MAX = 50;
/** `serials.itemOptions` menerima maks. 50 id. */
const IDS_PER_REQUEST = 50;
const LEAVE_MESSAGE =
  'Impor Serial Number belum selesai. Bila Anda keluar sekarang, isian akan hilang. Tetap keluar?';

const EMPTY_SETTINGS: BookSettings = {
  hasHeader: true,
  pattern: 'single',
  month: '',
  year: '',
  date: '',
  tabDays: {},
  tabMonths: {},
  toggled: {},
};

interface PickedItem {
  itemId: string;
  itemLabel: string;
}
const NO_ITEM: PickedItem = { itemId: '', itemLabel: '' };

type ImportRow = SheetRow & { clientId: string };

const ROWS_PER_PAGE = 100;

class TooManyStickers extends Error {}

function ItemStickers({
  item,
  buId,
  chosen,
  onChange,
  disabled,
}: {
  item: PickedItem;
  buId: string;
  chosen: Map<string, number> | undefined;
  onChange: (next: Map<string, number>) => void;
  disabled: boolean;
}) {
  const applicable = useApplicableStickers(item.itemId, buId);
  return (
    <fieldset disabled={disabled} className="space-y-1">
      <p className="text-sm font-medium">{item.itemLabel}</p>
      <StickerChecklist
        idPrefix={`import-${item.itemId}`}
        state={applicable.state}
        options={applicable.options}
        chosen={chosen ?? defaultStickerChoice(applicable.options)}
        onChange={onChange}
      />
      {(chosen?.size ?? applicable.options.length) > SERIAL_LIMITS.picksMax ? (
        <p role="alert" className="text-sm text-destructive-text">
          {TOO_MANY_STICKERS_MESSAGE}
        </p>
      ) : null}
    </fieldset>
  );
}

/** Halaman `/serial/import` (spek 2026-12-26 §7): Excel/Google Spreadsheet, simpan langsung lewat `serials.saveBatch`. */
export function SerialImportPage() {
  const stack = useStackNavigation();
  const queryClient = useQueryClient();
  const save = useSaveSerialBatch();
  const [step, setStep] = useState<1 | 2>(1);
  const [reading, setReading] = useState(false);
  const [readError, setReadError] = useState<string | null>(null);
  const [book, setBook] = useState<SheetBook | null>(null);
  const [settings, setSettings] = useState<BookSettings>(EMPTY_SETTINGS);
  const [roles, setRoles] = useState<Record<string, SheetRole>>({});
  const [rows, setRows] = useState<ImportRow[]>([]);
  // Default langkah 2.
  const [mode, setMode] = useState<SerialRecordMode>('new');
  const [bu, setBu] = useState({ buId: '', buLabel: '' });
  const [location, setLocation] = useState({ id: '', label: '' });
  const [sample, setSample] = useState(false);
  const [note, setNote] = useState('');
  const [fallback, setFallback] = useState<PickedItem>(NO_ITEM);
  const [picked, setPicked] = useState<Record<string, PickedItem>>({});
  const [stickerMode, setStickerMode] = useState<'none' | 'apply'>('none');
  const [stickerChoice, setStickerChoice] = useState<Record<string, Map<string, number>>>({});
  // Kiriman dibekukan saat Simpan pertama: pengulangan memakai isi dan `clientId` yang sama (idempoten di server).
  const [payload, setPayload] = useState<{ mode: SerialRecordMode; rows: SerialRowInput[] } | null>(
    null,
  );
  const [results, setResults] = useState<ReadonlyMap<string, SerialRowResult>>(new Map());
  const [preparing, setPreparing] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [shown, setShown] = useState(ROWS_PER_PAGE);

  const bus = useWritableBus();
  const tabs = useMemo(() => (book ? tabsOf(book, settings) : []), [book, settings]);
  // Di-memo: berkas berisi ribuan baris tak boleh diurai ulang tiap ketikan di field lain.
  // Ditunda: ketikan di pengaturan tampil dulu, ekstraksi ribuan baris menyusul.
  const lateSettings = useDeferredValue(settings);
  const lateRoles = useDeferredValue(roles);
  const extract = useMemo(() => {
    if (!book) return null;
    const out = extractBook(book, tabsOf(book, lateSettings), lateSettings, lateRoles, todayWib());
    const max = SERIAL_LIMITS.importRows;
    // Lewat batas diperlakukan seperti galat pemetaan: alasan tampil di langkah 1 dan Lanjut tertahan.
    return out && out.rows.length > max
      ? {
          ...out,
          mappingError: `Berkas berisi ${out.rows.length} baris; maksimal ${max} per impor. Pecah berkas lalu impor bergantian.`,
        }
      : out;
  }, [book, lateSettings, lateRoles]);
  const stale = lateSettings !== settings || lateRoles !== roles;

  const typeTexts = new Map<string, string>();
  for (const row of rows) {
    const key = normalizeModelKey(row.type);
    if (key !== '' && !typeTexts.has(key)) typeTexts.set(key, row.type);
  }
  const types = [...typeTexts];
  const searches = useQueries({
    queries: types.slice(0, TYPE_MATCH_MAX).map(([, text]) => serialItemMatchQueryOptions(text)),
  });
  const matching = searches.some((search) => search.isPending && search.fetchStatus !== 'idle');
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
  const itemFor = (type: string): PickedItem => {
    const key = normalizeModelKey(type);
    // Tipe tak dikenal tidak diam-diam memakai Item Default.
    return key === '' ? fallback : (matches.get(key) ?? picked[key] ?? NO_ITEM);
  };
  const unmatched = matching ? [] : types.filter(([key]) => !matches.has(key));

  const itemIds = [...new Set(rows.map((row) => itemFor(row.type).itemId).filter(Boolean))].sort();
  const idChunks = Array.from({ length: Math.ceil(itemIds.length / IDS_PER_REQUEST) }, (_, index) =>
    itemIds.slice(index * IDS_PER_REQUEST, (index + 1) * IDS_PER_REQUEST),
  );
  const itemQueries = useQueries({
    queries: idChunks.map((ids) => serialItemsByIdQueryOptions(ids)),
  });
  const items = new Map<string, SerialItemOptionDto>(
    itemQueries.flatMap((query) => (query.data?.items ?? []).map((item) => [item.id, item])),
  );
  const loadingItems = matching || itemQueries.some((query) => query.isPending);
  const itemsFailed = itemQueries.some((query) => query.isError);

  // Data tersimpan tiap nomor. Berhenti setelah kiriman pertama: baris yang baru tersimpan bukan "sudah tercatat".
  const numbers = [
    ...new Set(
      rows.flatMap((row) =>
        [row.serial, row.serial2 ?? ''].map(normalizeSerial).filter((number) => number !== ''),
      ),
    ),
  ];
  const lookups = useQueries({
    queries: Array.from(
      { length: Math.ceil(numbers.length / SERIAL_LIMITS.batchRows) },
      (_, index) => ({
        ...serialLookupManyQueryOptions(
          numbers.slice(index * SERIAL_LIMITS.batchRows, (index + 1) * SERIAL_LIMITS.batchRows),
        ),
        enabled: step === 2 && payload === null,
        refetchInterval: false as const,
        refetchOnWindowFocus: false,
      }),
    ),
  });
  const existing = existingByNumber(lookups.flatMap((query) => query.data?.found ?? []));
  const lookupPending = lookups.some((query) => query.isPending);
  const lookupFailed = lookups.some((query) => query.isError);

  const gate = useArrivalSerialCheck(
    rows.flatMap((row) => {
      const { itemId } = itemFor(row.type);
      const serials = row.serial2 ? [row.serial, row.serial2] : [row.serial];
      return serials.map((serial) => ({ serial, itemId }));
    }),
  );

  const rejections = new Map<string, string>();
  const changes = new Map<string, string[]>();
  if (!loadingItems) {
    for (const row of rows) {
      const { itemId } = itemFor(row.type);
      const found =
        existing.get(normalizeSerial(row.serial)) ??
        existing.get(normalizeSerial(row.serial2 ?? ''));
      const draft = {
        existing: found,
        mode,
        itemId,
        buId: bu.buId,
        locationId: location.id,
        testDate: row.testDate,
        sample: row.sample ?? sample,
      };
      const reason =
        importRejection(row, items.get(itemId), mode, found, itemId) ??
        (found && mode === 'new' ? 'Sudah tercatat; dilewati' : null) ??
        existingProblem(draft) ??
        existingBuProblem(draft) ??
        gate.messageOf(row.serial, itemId) ??
        gate.messageOf(row.serial2 ?? '', itemId);
      if (reason) rejections.set(row.clientId, reason);
      else if (found) changes.set(row.clientId, storedDifferences(draft));
    }
  }
  const overwritten = [...changes.values()].filter((names) => names.length > 0);
  const moved = overwritten.filter((names) => names.includes('Business Unit')).length;
  const sendable = rows.filter((row) => !rejections.has(row.clientId));
  // `error` = gagal sementara di server: boleh dikirim ulang.
  const unsent = (payload?.rows ?? []).filter((row) => {
    const result = results.get(row.clientId);
    return !result || result.result === 'error';
  });
  const finished = payload !== null && unsent.length === 0;
  const locked = payload !== null || preparing;
  const dirty = book !== null && !finished;

  useUnsavedChanges(dirty);
  useBlocker({
    shouldBlockFn: leaveBlocker(() => dirty && !window.confirm(LEAVE_MESSAGE)),
    enableBeforeUnload: () => dirty,
  });

  async function load(source: () => Promise<File>) {
    setReading(true);
    setReadError(null);
    try {
      const file = await source();
      if (!isSupportedSheetFile(file)) throw new Error('Pilih berkas .xlsx, .xls, atau .csv.');
      if (file.size > FILE_MAX_BYTES) throw new Error('Berkas lebih dari 10 MB.');
      const { tabs: sheets, date1904 } = await readSheetTabs(file);
      const period = guessPeriodFromFileName(file.name);
      setBook({ name: file.name, tabs: sheets, date1904 });
      setSettings({
        ...EMPTY_SETTINGS,
        hasHeader: !(sheets[0] && looksHeaderless(sheets[0])),
        pattern: guessPattern(
          sheets.map((tab) => tab.sheetName),
          file.name,
        ),
        month: period.month === undefined ? '' : String(period.month),
        year: period.year === undefined ? '' : String(period.year),
        date: todayWib(),
      });
      setRoles({});
      setPicked({});
    } catch (error) {
      setReadError(sheetErrorText(error));
    } finally {
      setReading(false);
    }
  }

  const canNext =
    !reading &&
    !stale &&
    extract !== null &&
    extract.mappingError === null &&
    extract.rows.length > 0;

  function next() {
    if (!canNext || !extract) return;
    setRows(extract.rows.map((row) => ({ ...row, clientId: newUuid() })));
    setShown(ROWS_PER_PAGE);
    setStep(2);
  }

  async function stickersOf(itemId: string): Promise<SerialStickerPick[]> {
    if (stickerMode === 'none') return [];
    let choice = stickerChoice[itemId];
    if (!choice) {
      const data = await queryClient.fetchQuery(serialStickerOptionsQueryOptions(itemId, bu.buId));
      choice = defaultStickerChoice(data.stickers);
    }
    const picks = stickerPicks(choice);
    if (!picks) throw new TooManyStickers();
    return picks;
  }

  async function buildPayload(): Promise<{ mode: SerialRecordMode; rows: SerialRowInput[] }> {
    const stickers = new Map<string, SerialStickerPick[]>();
    for (const itemId of new Set(sendable.map((row) => itemFor(row.type).itemId))) {
      stickers.set(itemId, await stickersOf(itemId));
    }
    return {
      mode,
      rows: sendable.map((row) => {
        const { itemId } = itemFor(row.type);
        return {
          clientId: row.clientId,
          serial: row.serial,
          ...(row.serial2 === undefined ? {} : { serial2: row.serial2 }),
          itemId,
          buId: bu.buId,
          testDate: row.testDate,
          locationId: location.id,
          sample: row.sample ?? sample,
          note: row.note || note,
          // Selalu eksplisit: pada Catat Baru, tanpa field ini server menempel semua stiker.
          stickers: stickers.get(itemId) ?? [],
        };
      }),
    };
  }

  async function submit() {
    setSaveError(null);
    setPreparing(true);
    try {
      let current = payload;
      let todo = unsent;
      if (!current) {
        current = await buildPayload();
        todo = current.rows;
        setPayload(current);
      }
      for (const chunk of importChunks(todo)) {
        const output = await save.mutateAsync({ rows: chunk, mode: current.mode });
        setResults((prev) => {
          const merged = new Map(prev);
          for (const result of output.results) merged.set(result.clientId, result);
          return merged;
        });
      }
    } catch (error) {
      setSaveError(
        error instanceof TooManyStickers ? TOO_MANY_STICKERS_MESSAGE : describeError(error),
      );
    } finally {
      setPreparing(false);
    }
  }

  function reset() {
    setStep(1);
    setBook(null);
    setRows([]);
    setPayload(null);
    setResults(new Map());
    setSaveError(null);
  }

  const leave = () => stack.pop({ to: '/serial' });
  const checking = payload === null && (lookupPending || gate.pending);
  const ready =
    !loadingItems &&
    !itemsFailed &&
    !checking &&
    !(payload === null && lookupFailed) &&
    bu.buId !== '' &&
    location.id !== '' &&
    sendable.length > 0;

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (step === 1) next();
    else if (finished) leave();
    else if (preparing || !ready) return;
    else if (payload === null && overwritten.length > 0) setConfirming(true);
    else void submit();
  }

  const statusOf = (row: ImportRow): { text: string; tone: string } => {
    const result = results.get(row.clientId);
    if (result?.result === 'created') return { text: 'Tersimpan', tone: 'text-success-text' };
    if (result?.result === 'rechecked') {
      return { text: 'Cek ulang tersimpan', tone: 'text-success-text' };
    }
    if (result) return { text: result.message, tone: 'text-destructive-text' };
    const rejected = rejections.get(row.clientId);
    if (rejected) return { text: `Ditolak: ${rejected}`, tone: 'text-destructive-text' };
    if (payload) return { text: 'Belum terkirim', tone: 'text-muted-foreground' };
    const names = changes.get(row.clientId);
    if (names?.length) {
      return { text: `Akan menimpa: ${names.join(', ')}`, tone: 'text-warning-text' };
    }
    return { text: names ? 'Cek ulang' : 'Siap disimpan', tone: 'text-muted-foreground' };
  };
  const saved = [...results.values()].filter(
    (result) => result.result === 'created' || result.result === 'rechecked',
  ).length;
  // Hanya sebagian baris yang dirender; baris bermasalah atau akan ditimpa didahulukan agar tak tersembunyi.
  const needsLook = (row: ImportRow) => {
    const result = results.get(row.clientId);
    if (result) return result.result !== 'created' && result.result !== 'rechecked';
    return rejections.has(row.clientId) || (changes.get(row.clientId)?.length ?? 0) > 0;
  };
  const shownRows = [...rows.filter(needsLook), ...rows.filter((row) => !needsLook(row))].slice(
    0,
    shown,
  );
  const stickerItems = new Map<string, PickedItem>();
  for (const row of sendable) {
    const item = itemFor(row.type);
    if (item.itemId) stickerItems.set(item.itemId, item);
  }

  return (
    <FormPage
      formId={FORM_ID}
      title="Impor Serial Number"
      onCancel={leave}
      submitting={step === 2 && preparing}
      busyText="Menyimpan…"
      submitLabel={
        step === 1
          ? 'Lanjut'
          : finished
            ? 'Selesai'
            : payload
              ? 'Coba lagi'
              : `Simpan ${sendable.length} baris`
      }
      submitDisabled={step === 1 ? !canNext : !finished && !ready}
      extra={
        step === 2 ? (
          <Button
            type="button"
            variant="outline"
            color="secondary"
            disabled={preparing}
            // Setelah kiriman pertama isian terkunci; satu-satunya jalan mundur adalah berkas baru.
            onClick={payload ? reset : () => setStep(1)}
          >
            {payload ? 'Impor berkas lain' : 'Kembali'}
          </Button>
        ) : null
      }
    >
      <form id={FORM_ID} onSubmit={onSubmit} className="space-y-4">
        <ImportStepper labels={STEPS} step={step} />
        {step === 1 ? (
          <ImportFileStep
            book={book}
            tabs={tabs}
            settings={settings}
            onSettings={(patch) => setSettings((prev) => ({ ...prev, ...patch }))}
            roles={roles}
            onRoles={setRoles}
            extract={extract}
            reading={reading}
            error={readError}
            onFiles={(files) => {
              const file = files[0];
              if (file) void load(async () => file);
            }}
            onLink={(url) => void load(() => fetchSheetFile(url))}
          />
        ) : (
          <>
            <FormSection title="Default" columns={2}>
              <Select
                id="serial-import-mode"
                label="Mode"
                value={mode}
                disabled={locked}
                options={[
                  { value: 'new', label: 'Catat Baru' },
                  { value: 'recheck', label: 'Cek Ulang' },
                ]}
                onValueChange={(value) => setMode(value as SerialRecordMode)}
              />
              <RecheckBuField
                id="serial-import-bu"
                label="Business Unit"
                required
                choices={bus.bus ?? []}
                value={bu}
                onChange={(value) => {
                  if (locked) return;
                  setBu(value);
                  setStickerChoice({});
                }}
              />
              <SerialLocationField
                id="serial-import-location"
                label="Lokasi"
                required
                disabled={locked}
                value={location.id}
                valueLabel={location.label}
                onChange={(id, label) => setLocation({ id, label })}
              />
              <SerialItemPicker
                id="serial-import-item"
                label="Item (baris tanpa Tipe)"
                disabled={locked}
                value={fallback}
                onChange={(value) => setFallback(value ?? NO_ITEM)}
              />
              <div className="space-y-1">
                <Label htmlFor="serial-import-note">Catatan (baris tanpa catatan)</Label>
                <Input
                  id="serial-import-note"
                  value={note}
                  maxLength={SERIAL_LIMITS.noteMax}
                  disabled={locked}
                  onChange={(event) => setNote(event.target.value)}
                />
                {mode === 'recheck' ? (
                  <p className="text-muted-foreground text-xs">
                    Catatan yang terisi menggantikan catatan tersimpan.
                  </p>
                ) : null}
              </div>
              <Label className="flex items-center gap-2">
                <Checkbox
                  checked={sample}
                  disabled={locked}
                  onCheckedChange={(value) => setSample(value === true)}
                />
                Sample (bila tak ada kolom Sample)
              </Label>
              <Select
                id="serial-import-stickers"
                label="Stiker"
                value={stickerMode}
                disabled={locked}
                options={[
                  { value: 'none', label: 'Tanpa stiker (stok tidak dipotong)' },
                  { value: 'apply', label: 'Tempel stiker (stok dipotong)' },
                ]}
                onValueChange={(value) => setStickerMode(value as 'none' | 'apply')}
              />
            </FormSection>

            {stickerMode === 'apply' && bu.buId !== '' && !loadingItems ? (
              <FormSection title="Stiker per Item">
                {[...stickerItems.values()].map((item) => (
                  <ItemStickers
                    key={item.itemId}
                    item={item}
                    buId={bu.buId}
                    disabled={locked}
                    chosen={stickerChoice[item.itemId]}
                    onChange={(value) =>
                      setStickerChoice((prev) => ({ ...prev, [item.itemId]: value }))
                    }
                  />
                ))}
              </FormSection>
            ) : null}

            {unmatched.length > 0 ? (
              <FormSection
                title="Tipe yang tidak dikenali"
                description="Pilih Item untuk tiap tipe; tanpa Item barisnya ditolak."
              >
                {unmatched.map(([key, text]) => (
                  <SerialItemPicker
                    key={key}
                    id={`serial-import-item-${key}`}
                    label={`Item untuk "${text}"`}
                    disabled={locked}
                    value={picked[key] ?? NO_ITEM}
                    onChange={(value) =>
                      setPicked((prev) => ({ ...prev, [key]: value ?? NO_ITEM }))
                    }
                  />
                ))}
              </FormSection>
            ) : null}

            {loadingItems ? <p role="status">Mencocokkan tipe…</p> : null}
            {checking && !loadingItems ? <p role="status">Memeriksa data tersimpan…</p> : null}
            {payload === null && lookupFailed ? (
              <Alert color="destructive">
                <AlertDescription className="space-y-2">
                  <p>Data serial tersimpan gagal diperiksa.</p>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    color="primary"
                    onClick={() => {
                      for (const query of lookups) void query.refetch();
                    }}
                  >
                    Coba lagi
                  </Button>
                </AlertDescription>
              </Alert>
            ) : null}
            {itemsFailed ? (
              <Alert color="destructive">
                <AlertDescription className="space-y-2">
                  <p>Data Item gagal dimuat.</p>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    color="primary"
                    onClick={() => {
                      for (const query of itemQueries) void query.refetch();
                    }}
                  >
                    Coba lagi
                  </Button>
                </AlertDescription>
              </Alert>
            ) : null}
            {saveError ? (
              <Alert color="destructive">
                <AlertDescription>
                  {saveError} Baris yang belum terkirim dapat dikirim ulang lewat Coba lagi.
                </AlertDescription>
              </Alert>
            ) : null}

            <p role="status" className="text-sm font-medium">
              {payload
                ? `${saved} tersimpan, ${rows.length - saved - unsent.length} ditolak, ${unsent.length} belum terkirim`
                : `${sendable.length} baris siap, ${rejections.size} ditolak`}
            </p>
            <div className="max-h-[60dvh] overflow-auto rounded-lg border bg-card">
              <table
                aria-label="Hasil per baris"
                className="w-full border-separate border-spacing-0 text-sm"
              >
                <thead>
                  <tr className="text-left text-xs text-muted-foreground">
                    {['Serial', 'Item', 'Tanggal uji', 'Hasil'].map((title) => (
                      <th
                        key={title}
                        className="sticky top-0 border-b bg-muted px-3 py-2 font-medium"
                      >
                        {title}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {shownRows.map((row) => {
                    const status = statusOf(row);
                    return (
                      <tr key={row.clientId}>
                        <td className="border-b px-3 py-2 font-mono text-xs break-all">
                          {row.serial2 ? `${row.serial} / ${row.serial2}` : row.serial}
                        </td>
                        <td className="border-b px-3 py-2">
                          {itemFor(row.type).itemLabel || row.type || '—'}
                        </td>
                        <td className="border-b px-3 py-2 whitespace-nowrap">{row.testDate}</td>
                        <td className={`border-b px-3 py-2 ${status.tone}`}>{status.text}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {rows.length > shownRows.length ? (
                <div className="flex items-center justify-center gap-3 p-2 text-xs">
                  <span className="text-muted-foreground">
                    {shownRows.length} dari {rows.length} baris ditampilkan
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    color="primary"
                    onClick={() => setShown((count) => count + ROWS_PER_PAGE)}
                  >
                    Muat lebih banyak
                  </Button>
                </div>
              ) : null}
            </div>
          </>
        )}
      </form>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Timpa data tersimpan?</AlertDialogTitle>
            <AlertDialogDescription>
              {overwritten.length} unit akan ditimpa, {moved} pindah BU.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Batal</AlertDialogCancel>
            <AlertDialogAction onClick={() => void submit()}>Simpan</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </FormPage>
  );
}
