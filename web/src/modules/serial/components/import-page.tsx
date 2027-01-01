import type {
  SerialItemOptionDto,
  SerialRowInput,
  SerialRowResult,
  SerialStickerPick,
} from '@shared/contract';
import { normalizeModelKey } from '@shared/items';
import type { EntryOutcome } from '@shared/serial-outcome';
import { SERIAL_LIMITS } from '@shared/serials';
import { useQueries, useQueryClient } from '@tanstack/react-query';
import { useBlocker } from '@tanstack/react-router';
import { type FormEvent, useDeferredValue, useMemo, useRef, useState } from 'react';
import { useUnsavedChanges } from '@/app/pwa/unsaved-changes';
import { ImportStepper } from '@/components/import/import-stepper';
import { FormPage } from '@/components/page/form-page';
import { FormSection } from '@/components/page/form-section';
import { Select } from '@/components/select';
import { Alert, AlertDescription } from '@/components/ui/alert';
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
import {
  chosenOutcome,
  distinctChunks,
  importChunks,
  importRejection,
  isSendable,
  newestFirst,
  nextWave,
  type PlannedRow,
  planImport,
  rejectionOf,
  type SameDate,
  stickerPicks,
  summarizeImport,
  TOO_MANY_STICKERS_MESSAGE,
  typedSeconds,
} from '../lib/import-save';
import { todayWib } from '../lib/locations';
import { type BookSettings, extractBook, type SheetBook, tabsOf } from '../lib/sheet-book';
import { type CellEdits, editKeyOf } from '../lib/sheet-edits';
import {
  guessPattern,
  guessPeriodFromFileName,
  type SheetRole,
  type SheetRow,
} from '../lib/sheet-import';
import {
  serialImportPreviewQueryOptions,
  serialItemMatchQueryOptions,
  serialItemsByIdQueryOptions,
  serialStickerOptionsQueryOptions,
  useSaveSerialBatch,
} from '../queries';
import { type CellChange, ImportFileStep } from './import-file-step';
import { RecheckBuField, useWritableBus } from './recheck-bu-field';
import { SerialItemPicker } from './serial-item-picker';
import { SerialLocationField } from './serial-location-field';
import { defaultStickerChoice, StickerChecklist, useApplicableStickers } from './sticker-checklist';

const FORM_ID = 'serial-import-form';
const DISCARD_MESSAGE =
  'Sel yang sudah diedit dan baris yang diabaikan akan dibuang. Tetap lanjutkan?';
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

type ImportRow = SheetRow & {
  clientId: string;
  serial: string;
  serial2?: string | undefined;
  serial2Error?: string | undefined;
};

const ROWS_PER_PAGE = 100;

class TooManyStickers extends Error {}

/** Pilihan "tanggal sama, BU beda": satu untuk semua, tiap baris dapat menimpanya. */
interface SameDateChoice {
  all: SameDate | '';
  rows: Record<string, SameDate>;
}
const NO_CHOICE: SameDateChoice = { all: '', rows: {} };
/** Awal pesan server untuk baris yang baru ketahuan perlu dipilih saat disimpan. */
const CHOOSE_MESSAGE = 'Tanggal catat sama dengan BU';

type Results = ReadonlyMap<string, SerialRowResult>;

function needsServerChoice(results: Results, clientId: string): boolean {
  const result = results.get(clientId);
  return result?.result === 'invalid' && result.message.startsWith(CHOOSE_MESSAGE);
}

/** Baris yang menunggu pilihan: tidak dikirim ulang sebelum dipilih, tetapi tetap menahan baris lebih lama. */
const waitingIds = (rows: readonly { clientId: string }[], results: Results) =>
  new Set(
    rows.filter((row) => needsServerChoice(results, row.clientId)).map((row) => row.clientId),
  );

/** Jawaban pasti: baris ini tidak akan menulis lagi. */
const finalIn = (results: Results) => (clientId: string) => {
  const result = results.get(clientId);
  return !!result && result.result !== 'error' && !needsServerChoice(results, clientId);
};

function outcomeText(outcome: EntryOutcome, buCode: string): string {
  switch (outcome) {
    case 'create':
      return 'Baru';
    case 'revive':
      return 'Baru (pernah dihapus)';
    case 'recheck':
      return 'Diperbarui';
    case 'move':
      return `Pindah dari BU ${buCode}`;
    case 'history':
      return 'Hanya masuk riwayat';
    case 'skip':
      return 'Dilewati: sudah tercatat';
    case 'choose':
      return `Tanggal sama dengan BU ${buCode}: pilih BU`;
    case 'refuse-case':
      return 'Ditolak: laporan rusaknya masih terbuka';
    case 'refuse-broken':
      return 'Ditolak: serialnya Rusak';
    case 'refuse-recorded':
      return 'Ditolak: sudah tercatat';
  }
}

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

/** Nilai baru dipakai saat Enter atau keluar dari kolom, agar tidak memeriksa ke server tiap ketukan. */
function SecondSerialInput({
  serial,
  value,
  invalid,
  disabled,
  onCommit,
}: {
  serial: string;
  value: string;
  invalid: boolean;
  disabled: boolean;
  onCommit: (value: string) => void;
}) {
  return (
    <Input
      aria-label={`SN 2 untuk ${serial}`}
      aria-invalid={invalid}
      placeholder="SN 2"
      className="mt-1 min-w-36 font-mono"
      autoComplete="off"
      defaultValue={value}
      disabled={disabled}
      onBlur={(event) => onCommit(event.target.value)}
      onKeyDown={(event) => {
        if (event.key !== 'Enter') return;
        // Enter di formulir akan menekan Simpan.
        event.preventDefault();
        onCommit(event.currentTarget.value);
      }}
    />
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
  const [fileRows, setRows] = useState<ImportRow[]>([]);
  // Perbaikan di langkah 1, dikunci `rowKey` (tab + baris Excel), bukan `clientId`: bertahan saat pindah langkah.
  const [edits, setEdits] = useState<CellEdits>({});
  const [ignored, setIgnored] = useState<ReadonlySet<string>>(new Set());
  const [asIs, setAsIs] = useState<ReadonlySet<string>>(new Set());
  // SN 2 yang diketik di pratinjau untuk baris bertipe dua nomor (kunci `clientId`).
  const [typed, setTyped] = useState<Record<string, string>>({});
  // Default langkah 2.
  const [bu, setBu] = useState({ buId: '', buLabel: '' });
  const [location, setLocation] = useState({ id: '', label: '' });
  const [sample, setSample] = useState(false);
  const [note, setNote] = useState('');
  const [fallback, setFallback] = useState<PickedItem>(NO_ITEM);
  const [picked, setPicked] = useState<Record<string, PickedItem>>({});
  const [stickerMode, setStickerMode] = useState<'none' | 'apply'>('none');
  const [stickerChoice, setStickerChoice] = useState<Record<string, Map<string, number>>>({});
  // Kiriman dibekukan saat Simpan pertama: pengulangan memakai isi dan `clientId` yang sama (idempoten di server).
  const [payload, setPayload] = useState<SerialRowInput[] | null>(null);
  // Nasib baris saat Simpan pertama; pratinjau tidak dipakai lagi sesudahnya.
  const [frozen, setFrozen] = useState<ReadonlyMap<string, PlannedRow> | null>(null);
  const [sameDate, setSameDate] = useState<SameDateChoice>(NO_CHOICE);
  const [results, setResults] = useState<ReadonlyMap<string, SerialRowResult>>(new Map());
  const [preparing, setPreparing] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [shown, setShown] = useState(ROWS_PER_PAGE);

  const bus = useWritableBus();
  const tabs = useMemo(() => (book ? tabsOf(book, settings, edits) : []), [book, settings, edits]);
  // Di-memo: berkas berisi ribuan baris tak boleh diurai ulang tiap ketikan di field lain.
  // Ditunda: ketikan di pengaturan tampil dulu, ekstraksi ribuan baris menyusul.
  const lateSettings = useDeferredValue(settings);
  const lateRoles = useDeferredValue(roles);
  const lateEdits = useDeferredValue(edits);
  const extract = useMemo(() => {
    if (!book) return null;
    const out = extractBook(
      book,
      tabsOf(book, lateSettings, lateEdits),
      lateSettings,
      lateRoles,
      todayWib(),
      { ignored, asIs },
    );
    const max = SERIAL_LIMITS.importRows;
    // Lewat batas diperlakukan seperti galat pemetaan: alasan tampil di langkah 1 dan Lanjut tertahan.
    return out && out.rows.length > max
      ? {
          ...out,
          mappingError: `Berkas berisi ${out.rows.length} baris; maksimal ${max} per impor. Pecah berkas lalu impor bergantian.`,
        }
      : out;
  }, [book, lateSettings, lateRoles, lateEdits, ignored, asIs]);
  const stale = lateSettings !== settings || lateRoles !== roles || lateEdits !== edits;

  const typeTexts = new Map<string, string>();
  for (const row of fileRows) {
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

  const itemIds = [
    ...new Set(fileRows.map((row) => itemFor(row.type).itemId).filter(Boolean)),
  ].sort();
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

  const needsSecond = new Set(
    fileRows
      .filter((row) => !row.serial2 && items.get(itemFor(row.type).itemId)?.serialCount === 2)
      .map((row) => row.clientId),
  );
  // Isian baris yang Tipe-nya sudah bukan dua nomor tidak dipakai.
  const seconds = typedSeconds(
    fileRows,
    Object.fromEntries(Object.entries(typed).filter(([id]) => needsSecond.has(id))),
  );
  const rows = fileRows.map((row) => ({ ...row, ...seconds.get(row.clientId) }));

  const gate = useArrivalSerialCheck(
    rows.flatMap((row) => {
      const { itemId } = itemFor(row.type);
      const serials = row.serial2 ? [row.serial, row.serial2] : [row.serial];
      return serials.map((serial) => ({ serial, itemId }));
    }),
  );

  const rejectionFor = (row: ImportRow, outcome: EntryOutcome | undefined) => {
    if (loadingItems) return null;
    const { itemId } = itemFor(row.type);
    const gateReason =
      gate.messageOf(row.serial, itemId) ?? gate.messageOf(row.serial2 ?? '', itemId);
    return rejectionOf(row, items.get(itemId), gateReason, outcome);
  };
  const candidates = newestFirst(rows);
  // Server merantai baris bernomor sama dalam satu permintaan pratinjau, jadi baris yang mungkin ditolak diminta
  // terpisah, satu baris per nomor. Baris yang SN 2-nya diisi di sini tetap di kelompok itu, terisi atau belum, agar
  // batas potongan tidak bergeser (hanya potongan baris itu yang diminta ulang).
  const mayBeRejected = new Set(
    candidates
      .filter((row) => needsSecond.has(row.clientId) || rejectionFor(row, 'create') !== null)
      .map((row) => row.clientId),
  );
  const previewChunks = [
    ...importChunks(candidates.filter((row) => !mayBeRejected.has(row.clientId))),
    ...distinctChunks(candidates.filter((row) => mayBeRejected.has(row.clientId))),
  ];
  const previewing = step === 2 && payload === null && bu.buId !== '';
  // Kunci kueri memuat BU dan isi baris: jawaban untuk BU atau berkas lama tidak pernah dipakai.
  const previews = useQueries({
    queries: previewChunks.map((chunk) => ({
      ...serialImportPreviewQueryOptions(
        bu.buId,
        chunk.map((row) => ({
          serial: row.serial,
          ...(row.serial2 === undefined ? {} : { serial2: row.serial2 }),
          testDate: row.testDate,
        })),
      ),
      enabled: previewing && !loadingItems && !gate.pending,
    })),
  });
  const previewPending = previewing && previews.some((query) => query.isPending);
  const previewFailed = previewing && previews.some((query) => query.isError);
  const choiceOf = (clientId: string) => sameDate.rows[clientId] ?? sameDate.all;
  const answers = new Map(
    previewChunks.flatMap((chunk, at) =>
      chunk.map((row, index) => [row.clientId, previews[at]?.data?.rows[index]] as const),
    ),
  );
  const plan =
    frozen ??
    planImport(
      candidates,
      candidates.map((row) => answers.get(row.clientId)),
      (row, outcome) => rejectionFor(row, chosenOutcome(outcome, choiceOf(row.clientId))) !== null,
    );
  const outcomeOf = (clientId: string): EntryOutcome | undefined => {
    const planned = plan.get(clientId);
    return planned && chosenOutcome(planned.outcome, choiceOf(clientId));
  };
  // Kolom SN 2 tampil hanya untuk baris yang diketahui perlu diisi. Selama potongannya diperiksa ulang, keadaan
  // terakhirnya dipakai, agar kolom yang sedang diketik tidak hilang atau muncul sesaat. Tanpa pratinjau (BU kosong atau gagal) kolomnya tetap ada.
  const askSecond = useRef(new Set<string>()).current;
  const asksSecond = (clientId: string) =>
    askSecond.has(clientId) || (outcomeOf(clientId) === undefined && !previewPending);
  for (const clientId of needsSecond) {
    const outcome = outcomeOf(clientId);
    if (outcome === 'skip') askSecond.delete(clientId);
    else if (outcome !== undefined) askSecond.add(clientId);
  }
  const rejections = new Map<string, string>();
  for (const row of rows) {
    const reason = rejectionFor(row, outcomeOf(row.clientId));
    if (reason) rejections.set(row.clientId, reason);
  }
  const accepted = candidates.filter((row) => !rejections.has(row.clientId));
  const sendable = accepted.filter((row) => {
    const outcome = outcomeOf(row.clientId);
    return outcome !== undefined && isSendable(outcome);
  });
  const summary = summarizeImport(accepted.flatMap((row) => outcomeOf(row.clientId) ?? []));
  const hasChoices = [...plan.values()].some((planned) => planned.outcome === 'choose');
  // `error` = gagal sementara di server: boleh dikirim ulang.
  const unsent = (payload ?? []).filter((row) => {
    const result = results.get(row.clientId);
    return !result || result.result === 'error';
  });
  const awaitingChoice = (payload ?? []).filter((row) => needsServerChoice(results, row.clientId));
  const finished = payload !== null && unsent.length === 0 && awaitingChoice.length === 0;
  // Baris lama yang tertahan oleh baris yang menunggu pilihan tidak membuat "Coba lagi" menyala.
  const resendable =
    nextWave(payload ?? [], finalIn(results), waitingIds(payload ?? [], results)).length > 0;
  const locked = payload !== null || preparing;
  const dirty = book !== null && !finished;

  useUnsavedChanges(dirty);
  useBlocker({
    shouldBlockFn: leaveBlocker(() => dirty && !window.confirm(LEAVE_MESSAGE)),
    enableBeforeUnload: () => dirty,
  });

  const hasFixes = Object.keys(edits).length > 0 || ignored.size > 0 || asIs.size > 0;
  const mayDiscardFixes = () => !hasFixes || window.confirm(DISCARD_MESSAGE);
  function clearFixes() {
    setEdits({});
    setIgnored(new Set());
    setAsIs(new Set());
  }

  function editCells(changes: CellChange[]) {
    const touched = new Set(changes.map((change) => change.rowKey));
    setEdits((prev) => ({
      ...prev,
      ...Object.fromEntries(
        changes.map((change) => [editKeyOf(change.rowKey, change.column), change.value]),
      ),
    }));
    // Isi baris berubah, jadi keputusan lamanya tidak berlaku lagi.
    const untouched = (prev: ReadonlySet<string>) =>
      [...prev].some((key) => touched.has(key))
        ? new Set([...prev].filter((key) => !touched.has(key)))
        : prev;
    setIgnored(untouched);
    setAsIs(untouched);
  }

  function ignoreRows(rowKeys: string[], value: boolean) {
    setIgnored((prev) => {
      const next = new Set(prev);
      for (const key of rowKeys) {
        if (value) next.add(key);
        else next.delete(key);
      }
      return next;
    });
  }

  async function load(source: () => Promise<File>) {
    if (!mayDiscardFixes()) return;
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
      clearFixes();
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
    extract.problems.length === 0 &&
    extract.rows.length > 0;

  function next() {
    if (!canNext || !extract) return;
    setRows(
      extract.rows.map((row) => ({
        ...row,
        clientId: newUuid(),
        serial: row.first || row.second,
        ...(row.first && row.second && row.first !== row.second ? { serial2: row.second } : {}),
      })),
    );
    setShown(ROWS_PER_PAGE);
    setSameDate(NO_CHOICE);
    setTyped({});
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

  async function buildPayload(): Promise<SerialRowInput[]> {
    const stickers = new Map<string, SerialStickerPick[]>();
    for (const itemId of new Set(sendable.map((row) => itemFor(row.type).itemId))) {
      stickers.set(itemId, await stickersOf(itemId));
    }
    return sendable.map((row) => {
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
        // Selalu eksplisit: tanpa field ini server menempel semua stiker.
        stickers: stickers.get(itemId) ?? [],
        ...(plan.get(row.clientId)?.outcome === 'choose'
          ? { sameDate: choiceOf(row.clientId) as SameDate }
          : {}),
      };
    });
  }

  async function submit() {
    setSaveError(null);
    setPreparing(true);
    try {
      let current = payload;
      if (!current) {
        current = await buildPayload();
        setFrozen(plan);
        setPayload(current);
      }
      // State belum terbarui selama putaran ini berjalan, jadi jawabannya dicatat juga di sini.
      const answered = new Map(results);
      const tried = waitingIds(current, results);
      for (;;) {
        const wave = nextWave(current, finalIn(answered), tried);
        if (wave.length === 0) break;
        for (const chunk of importChunks(wave)) {
          const output = await save.mutateAsync({ rows: chunk, mode: 'import' });
          for (const row of chunk) tried.add(row.clientId);
          for (const result of output.results) answered.set(result.clientId, result);
          setResults(new Map(answered));
        }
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
    setFrozen(null);
    setSameDate(NO_CHOICE);
    setPayload(null);
    setResults(new Map());
    setSaveError(null);
    clearFixes();
  }

  const leave = () => stack.pop({ to: '/serial' });
  const checking = payload === null && (previewPending || gate.pending);
  const ready =
    !loadingItems &&
    !itemsFailed &&
    !checking &&
    !previewFailed &&
    bu.buId !== '' &&
    location.id !== '' &&
    (payload === null ? summary.unchosen === 0 && sendable.length > 0 : resendable);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (step === 1) next();
    else if (finished) leave();
    else if (!preparing && ready) void submit();
  }

  const sentChoices = new Map(payload?.map((row) => [row.clientId, row.sameDate]));
  const unchosen = payload === null ? summary.unchosen : awaitingChoice.length;
  const sent = new Set(payload?.map((row) => row.clientId));
  const statusOf = (row: ImportRow): { text: string; tone: string } => {
    const danger = 'text-destructive-text';
    const muted = 'text-muted-foreground';
    const result = results.get(row.clientId);
    const planned = plan.get(row.clientId);
    if (result?.result === 'created' || result?.result === 'rechecked') {
      // Pilihan yang benar-benar dikirim menang atas rencana saat Simpan pertama.
      const choice = sentChoices.get(row.clientId);
      const note =
        planned &&
        (choice ? chosenOutcome('choose', choice) : outcomeOf(row.clientId)) === 'history'
          ? ' (masuk riwayat)'
          : result.result === 'rechecked'
            ? ' (data lama diperbarui)'
            : '';
      return { text: `Tersimpan${note}`, tone: 'text-success-text' };
    }
    if (result?.result === 'duplicate') return { text: `Dilewati: ${result.message}`, tone: muted };
    if (result) return { text: result.message, tone: danger };
    const rejected = rejections.get(row.clientId);
    if (rejected) return { text: `Ditolak: ${rejected}`, tone: danger };
    if (sent.has(row.clientId)) return { text: 'Belum terkirim', tone: muted };
    const outcome = outcomeOf(row.clientId);
    if (!outcome) return { text: 'Belum diperiksa', tone: muted };
    return {
      text: outcomeText(outcome, planned?.currentBuCode ?? ''),
      tone: outcome.startsWith('refuse')
        ? danger
        : outcome === 'choose'
          ? 'text-warning-text'
          : muted,
    };
  };
  /** Baris yang perlu dipilih BU-nya: sebelum Simpan menurut pratinjau, sesudahnya menurut jawaban server. */
  const needsChoice = (row: ImportRow) => {
    if (payload !== null) return needsServerChoice(results, row.clientId);
    return (
      plan.get(row.clientId)?.outcome === 'choose' &&
      importRejection(row, items.get(itemFor(row.type).itemId)) === null
    );
  };
  function chooseRow(clientId: string, value: SameDate) {
    setSameDate((prev) => ({ ...prev, rows: { ...prev.rows, [clientId]: value } }));
    if (payload === null) return;
    // Ditolak server = belum tersimpan: baris yang sama (clientId tetap) dikirim ulang dengan pilihannya.
    setPayload(
      (prev) =>
        prev?.map((row) => (row.clientId === clientId ? { ...row, sameDate: value } : row)) ?? null,
    );
    setResults((prev) => new Map([...prev].filter(([id]) => id !== clientId)));
  }
  const sameDateOptions = (buCode: string) => [
    { value: 'keep', label: `Tetap di ${buCode || 'BU sekarang'}` },
    { value: 'move', label: `Pindah ke ${bu.buLabel}` },
  ];
  const saved = [...results.values()].filter(
    (result) => result.result === 'created' || result.result === 'rechecked',
  ).length;
  // Hanya sebagian baris yang dirender; baris bermasalah didahulukan agar tak tersembunyi.
  const needsLook = (row: ImportRow) => {
    const result = results.get(row.clientId);
    if (result) return result.result !== 'created' && result.result !== 'rechecked';
    // Tetap di atas sesudah diisi, agar kolom yang sedang dipakai tidak berpindah.
    if (needsSecond.has(row.clientId) || rejections.has(row.clientId) || needsChoice(row)) {
      return true;
    }
    const outcome = outcomeOf(row.clientId);
    return outcome !== undefined && !isSendable(outcome);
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
            onClick={
              payload
                ? reset
                : () => {
                    // Lepas kueri pratinjau: "Lanjut" lagi harus memeriksa ulang, bukan memakai jawaban lama.
                    setRows([]);
                    setStep(1);
                  }
            }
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
            onSettings={(patch) => {
              // Judul kolom menggeser apa yang terbaca sebagai data, jadi perbaikan dibuang.
              if (patch.hasHeader !== undefined) {
                if (!mayDiscardFixes()) return;
                clearFixes();
              }
              setSettings((prev) => ({ ...prev, ...patch }));
            }}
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
            ignored={ignored}
            onEdit={editCells}
            onIgnore={ignoreRows}
            onAsIs={(rowKeys) => setAsIs((prev) => new Set([...prev, ...rowKeys]))}
          />
        ) : (
          <>
            <FormSection title="Default" columns={2}>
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
                  setSameDate(NO_CHOICE);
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
                label="Tipe (baris tanpa tipe di berkas)"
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
              <FormSection title="Stiker per Tipe">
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
                description="Pilih Tipe untuk tiap nama di berkas; tanpa pilihan, barisnya ditolak."
              >
                {unmatched.map(([key, text]) => (
                  <SerialItemPicker
                    key={key}
                    id={`serial-import-item-${key}`}
                    label={`Tipe untuk "${text}"`}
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
            {previewFailed ? (
              <Alert color="destructive">
                <AlertDescription className="space-y-2">
                  <p>Data serial tersimpan gagal diperiksa.</p>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    color="primary"
                    onClick={() => {
                      for (const query of previews) void query.refetch();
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
                  <p>Data Tipe gagal dimuat.</p>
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

            {hasChoices && payload === null ? (
              <Select
                id="serial-import-same-date"
                label="Serial bertanggal sama"
                placeholder="Pilih BU"
                value={sameDate.all}
                disabled={locked}
                options={[
                  { value: 'keep', label: 'Tetap di BU sekarang' },
                  { value: 'move', label: `Pindah ke ${bu.buLabel}` },
                ]}
                onValueChange={(value) => setSameDate({ all: value as SameDate, rows: {} })}
              />
            ) : null}
            {unchosen > 0 ? (
              <p role="alert" className="text-sm text-warning-text">
                Pilih BU untuk {unchosen} serial bertanggal sama.
              </p>
            ) : null}

            <p role="status" className="text-sm font-medium">
              {payload
                ? `${saved} tersimpan, ${rows.length - saved - unsent.length} tidak disimpan, ${unsent.length} belum terkirim`
                : previewing && !previewPending && !loadingItems
                  ? `${summary.created} baru, ${summary.moved} pindah BU, ${summary.updated} diperbarui, ${summary.history} hanya masuk riwayat, ${summary.skipped + rejections.size} dilewati`
                  : `${rows.length} baris`}
            </p>
            <div className="max-h-[60dvh] overflow-auto rounded-lg border bg-card">
              <table
                aria-label="Hasil per baris"
                className="w-full border-separate border-spacing-0 text-sm"
              >
                <thead>
                  <tr className="text-left text-xs text-muted-foreground">
                    {['Serial', 'Tipe', 'Tanggal uji', 'Hasil'].map((title) => (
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
                          {needsSecond.has(row.clientId) &&
                          (row.serial2 !== undefined || asksSecond(row.clientId)) ? (
                            <>
                              {row.serial}
                              <SecondSerialInput
                                serial={row.serial}
                                value={typed[row.clientId] ?? ''}
                                invalid={row.serial2Error !== undefined}
                                disabled={locked}
                                onCommit={(value) =>
                                  setTyped((prev) => ({ ...prev, [row.clientId]: value }))
                                }
                              />
                            </>
                          ) : row.serial2 ? (
                            `${row.serial} / ${row.serial2}`
                          ) : (
                            row.serial
                          )}
                        </td>
                        <td className="border-b px-3 py-2">
                          {itemFor(row.type).itemLabel || row.type || '—'}
                        </td>
                        <td className="border-b px-3 py-2 whitespace-nowrap">{row.testDate}</td>
                        <td className={`border-b px-3 py-2 ${status.tone}`}>
                          {status.text}
                          {needsChoice(row) ? (
                            <Select
                              id={`serial-import-same-${row.clientId}`}
                              label={`BU untuk ${row.serial}`}
                              hideLabel
                              placeholder="Pilih BU"
                              value={payload === null ? choiceOf(row.clientId) : ''}
                              disabled={preparing}
                              options={sameDateOptions(plan.get(row.clientId)?.currentBuCode ?? '')}
                              onValueChange={(value) => chooseRow(row.clientId, value as SameDate)}
                            />
                          ) : null}
                        </td>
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
    </FormPage>
  );
}
