import type {
  SerialItemOptionDto,
  SerialRowInput,
  SerialRowResult,
  SerialStickerPick,
} from '@shared/contract';
import { normalizeModelKey } from '@shared/items';
import type { EntryOutcome } from '@shared/serial-outcome';
import { SERIAL_LIMITS, serialProblem } from '@shared/serials';
import { useQueries, useQueryClient } from '@tanstack/react-query';
import { useBlocker } from '@tanstack/react-router';
import { type FormEvent, useDeferredValue, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useUnsavedChanges } from '@/app/pwa/unsaved-changes';
import { ImportStepper } from '@/components/import/import-stepper';
import { FormPage } from '@/components/page/form-page';
import { Select } from '@/components/select';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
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
  holdOf,
  importChunks,
  isSendable,
  newestFirst,
  nextWave,
  type PlannedRow,
  planImport,
  type SameDate,
  stickerPicks,
  summarizeImport,
  TOO_MANY_STICKERS_MESSAGE,
} from '../lib/import-save';
import {
  type Decision,
  type Hold,
  markDuplicates,
  recordedProbes,
  resolveUnit,
  type Unit,
} from '../lib/import-units';
import { todayWib } from '../lib/locations';
import {
  type BookSettings,
  extractBook,
  type SheetBook,
  serialTextsOf,
  tabsOf,
} from '../lib/sheet-book';
import { type CellEdits, editKeyOf, rowKeyOf } from '../lib/sheet-edits';
import {
  guessPattern,
  guessPeriodFromFileName,
  SERIAL_REASONS,
  type SheetRole,
  type SheetRow,
} from '../lib/sheet-import';
import {
  serialImportPreviewQueryOptions,
  serialItemsByIdQueryOptions,
  serialStickerOptionsQueryOptions,
  serialTypeCheckQueryOptions,
  useSaveSerialBatch,
} from '../queries';
import { ImportDefaultCard } from './import-default-card';
import { type CellChange, ImportFileStep } from './import-file-step';
import { ImportResultCard, type ResultRow } from './import-result-card';
import { ImportTypeCard, type PickedItem, type TypeRow } from './import-type-card';
import { useWritableBus } from './recheck-bu-field';
import { defaultStickerChoice } from './sticker-checklist';

const FORM_ID = 'serial-import-form';
const DISCARD_MESSAGE =
  'Sel yang sudah diedit dan baris yang diabaikan akan dibuang. Tetap lanjutkan?';
const STEPS = ['File dan kolom', 'Data default dan tipe'];
const FILE_MAX_BYTES = 10 * 1024 * 1024;
/** `serials.typeCheck` menerima maks. 200 teks. */
const TYPES_PER_REQUEST = 200;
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

const NO_ITEM: PickedItem = { itemId: '', itemLabel: '' };

type ImportRow = SheetRow & { clientId: string };
type RowUnit = ImportRow & Unit;

/** Sama dengan batas `validateSerialTypeCheck`; teks lebih panjang pasti bukan nama Tipe. */
const TYPE_TEXT_MAX = 200;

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

const without = <T,>(record: Readonly<Record<string, T>>, keys: ReadonlySet<string>) =>
  Object.fromEntries(Object.entries(record).filter(([key]) => !keys.has(key)));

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
  // Keputusan dan abaikan langkah 2, dikunci `rowKey`.
  const [decisions, setDecisions] = useState<Record<string, Decision>>({});
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set());
  // Default langkah 2.
  const [bu, setBu] = useState({ buId: '', buLabel: '' });
  const [location, setLocation] = useState({ id: '', label: '' });
  const [sample, setSample] = useState(false);
  const [note, setNote] = useState('');
  const [fallback, setFallback] = useState<PickedItem>(NO_ITEM);
  const [picked, setPicked] = useState<Record<string, PickedItem>>({});
  // Tipe yang diabaikan (kunci `normalizeModelKey`); barisnya tidak disimpan.
  const [ignoredTypes, setIgnoredTypes] = useState<ReadonlySet<string>>(new Set());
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
  const typeCounts = new Map<string, number>();
  for (const row of fileRows) {
    const key = normalizeModelKey(row.type);
    typeCounts.set(key, (typeCounts.get(key) ?? 0) + 1);
    if (key !== '' && !typeTexts.has(key)) typeTexts.set(key, row.type);
  }
  const types = [...typeTexts];
  const askedTypes = types.filter(([, text]) => text.length <= TYPE_TEXT_MAX);
  const checks = useQueries({
    queries: Array.from({ length: Math.ceil(askedTypes.length / TYPES_PER_REQUEST) }, (_, index) =>
      serialTypeCheckQueryOptions(
        askedTypes
          .slice(index * TYPES_PER_REQUEST, (index + 1) * TYPES_PER_REQUEST)
          .map(([, text]) => text),
      ),
    ),
  });
  const matching = checks.some((query) => query.isPending);
  const checkOf = new Map(
    checks.flatMap((query) =>
      (query.data?.types ?? []).map((entry) => [normalizeModelKey(entry.text), entry] as const),
    ),
  );
  const matches = new Map<string, PickedItem>();
  for (const [key, entry] of checkOf) {
    const found = entry.items[0];
    if ((entry.status === 'match' || entry.status === 'warn') && found) {
      matches.set(key, { itemId: found.itemId, itemLabel: found.label });
    }
  }
  const itemFor = (type: string): PickedItem => {
    const key = normalizeModelKey(type);
    // Tipe tak dikenal tidak diam-diam memakai Item Default.
    return key === '' ? fallback : (matches.get(key) ?? picked[key] ?? NO_ITEM);
  };
  const typeRows: TypeRow[] = [
    // Baris tanpa tipe hanya perlu diputuskan selama Tipe default kosong.
    ...(typeCounts.has('') && fallback.itemId === '' ? [['', ''] as const] : []),
    ...types,
  ].map(([key, text]) => {
    const check = checkOf.get(key);
    const match = matches.get(key);
    const chosen = match ?? picked[key];
    const status = match
      ? check?.status === 'warn'
        ? 'warn'
        : 'match'
      : chosen
        ? 'mapped'
        : check?.status === 'multi'
          ? 'multi'
          : 'missing';
    return {
      key,
      text,
      count: typeCounts.get(key) ?? 0,
      status,
      item: chosen ?? null,
      suggestions: chosen ? [] : (check?.items ?? []),
      canRename: status === 'warn' && (check?.items[0]?.canRename ?? false),
      model: status === 'warn' ? check?.items[0]?.model : undefined,
      ignored: ignoredTypes.has(key),
    };
  });
  const checkFailed = checks.some((query) => query.isError);

  const itemIds = [
    ...new Set(fileRows.map((row) => itemFor(row.type).itemId).filter(Boolean)),
  ].sort();
  const idChunks = Array.from({ length: Math.ceil(itemIds.length / IDS_PER_REQUEST) }, (_, index) =>
    itemIds.slice(index * IDS_PER_REQUEST, (index + 1) * IDS_PER_REQUEST),
  );
  const itemQueries = useQueries({
    queries: idChunks.map((ids) => ({
      ...serialItemsByIdQueryOptions(ids),
      // Pilihan baru mengganti kunci: Tipe yang sudah dimuat tetap dipakai, agar halaman tidak menyusut.
      placeholderData: () => {
        const known = queryClient
          .getQueriesData<{ items: SerialItemOptionDto[] }>({ queryKey: ['serial', 'itemsById'] })
          .flatMap(([, data]) => data?.items ?? [])
          .filter((item) => ids.includes(item.id));
        return known.length > 0 ? { items: known, nextCursor: null } : undefined;
      },
    })),
  });
  const items = new Map<string, SerialItemOptionDto>(
    itemQueries.flatMap((query) => (query.data?.items ?? []).map((item) => [item.id, item])),
  );
  const loadingItems =
    matching || itemQueries.some((query) => query.isPending || query.isPlaceholderData);
  const itemsFailed = checkFailed || itemQueries.some((query) => query.isError);

  const serialCountOf = (row: ImportRow): 1 | 2 | undefined => {
    const item = items.get(itemFor(row.type).itemId);
    return item && (item.serialCount === 2 ? 2 : 1);
  };
  const units: RowUnit[] = fileRows.map((row) => ({
    ...row,
    ...resolveUnit(row, serialCountOf(row), decisions[row.key] ?? {}),
  }));
  const ignoredAs = (row: ImportRow) =>
    ignoredTypes.has(normalizeModelKey(row.type)) ? 'type' : skipped.has(row.key) ? 'row' : null;
  const active = units.filter((unit) => !ignoredAs(unit));
  const duplicates = markDuplicates(active);
  // Semua baris, termasuk yang diabaikan, agar Abaikan tidak menggeser batas potongan pratinjau.
  const gate = useArrivalSerialCheck(
    units.flatMap((unit) => {
      const { itemId } = itemFor(unit.type);
      const serials = unit.serial2 ? [unit.serial, unit.serial2] : [unit.serial];
      // Satu nomor tak sah menggagalkan seluruh permintaan cek.
      return serials
        .filter((serial) => serialProblem(serial) === null)
        .map((serial) => ({ serial, itemId }));
    }),
  );
  const gateReasonOf = (unit: RowUnit) => {
    const { itemId } = itemFor(unit.type);
    return gate.messageOf(unit.serial, itemId) ?? gate.messageOf(unit.serial2 ?? '', itemId);
  };
  // Baris ganda, tanpa Tipe, dan SN 2 tidak sah tidak ditanyakan; SN 2 kosong tetap, agar yang sudah tercatat
  // ketahuan.
  const ordered = newestFirst(units);
  const candidates = ordered.filter(
    (unit) =>
      !ignoredAs(unit) &&
      unit.hold !== 'bad2' &&
      unit.hold !== 'no_item' &&
      !duplicates.has(unit.key),
  );
  // Server merantai baris bernomor sama dalam satu permintaan pratinjau, jadi baris yang mungkin ditahan diminta
  // terpisah, satu baris per nomor. Ukurannya tidak bergantung pada isian SN 2, agar batas potongan tidak bergeser
  // (hanya potongan baris yang diisi yang diminta ulang).
  const mayBeHeld = new Set(
    ordered
      .filter(
        (unit) =>
          (serialCountOf(unit) === 2 &&
            (unit.second === '' || unit.second === unit.serial || unit.secondBad)) ||
          // Menurut isi berkas, bukan keputusan, agar keputusan tidak menggeser potongan lain.
          resolveUnit(unit, serialCountOf(unit), {}).hold !== null ||
          gateReasonOf(unit) !== null,
      )
      .map((unit) => unit.key),
  );
  // Potongan dibagi dari semua baris lalu disaring, agar satu Abaikan hanya meminta ulang satu potongan.
  const asked = new Set(candidates.map((unit) => unit.key));
  const previewChunks = [
    ...importChunks(ordered.filter((unit) => !mayBeHeld.has(unit.key))),
    ...distinctChunks(ordered.filter((unit) => mayBeHeld.has(unit.key))),
  ]
    .map((chunk) => chunk.filter((unit) => asked.has(unit.key)))
    .filter((chunk) => chunk.length > 0);
  const previewing = step === 2 && payload === null && bu.buId !== '';
  const previewEnabled = previewing && !loadingItems && !gate.pending;
  // Kunci kueri memuat BU dan isi baris: jawaban untuk BU atau berkas lama tidak pernah dipakai.
  const previews = useQueries({
    queries: previewChunks.map((chunk) => ({
      ...serialImportPreviewQueryOptions(
        bu.buId,
        chunk.map((unit) => ({
          serial: unit.serial,
          ...(unit.serial2 === undefined ? {} : { serial2: unit.serial2 }),
          testDate: unit.testDate,
        })),
      ),
      enabled: previewEnabled,
    })),
  });
  // SN 2 yang diabaikan ditanyakan terpisah, agar tidak memengaruhi penilaian baris lain.
  const probeChunks = importChunks(recordedProbes(units));
  const probes = useQueries({
    queries: probeChunks.map((chunk) => ({
      ...serialImportPreviewQueryOptions(bu.buId, chunk),
      enabled: previewEnabled,
    })),
  });
  const recordedSeconds = new Set(
    probeChunks.flatMap((chunk, at) =>
      chunk
        .filter((_, index) => {
          const outcome = probes[at]?.data?.rows[index]?.outcome;
          return outcome !== undefined && outcome !== 'create' && outcome !== 'revive';
        })
        .map((probe) => probe.serial),
    ),
  );
  const allPreviews = [...previews, ...probes];
  const previewPending = previewing && allPreviews.some((query) => query.isPending);
  const previewFailed = previewing && allPreviews.some((query) => query.isError);
  const choiceOf = (key: string) => sameDate.rows[key] ?? sameDate.all;
  const holdFor = (unit: RowUnit, outcome: EntryOutcome | undefined): Hold | null =>
    // Hanya baris yang Tipenya belum dimuat yang belum dinilai; yang lain tetap apa adanya.
    matching || (loadingItems && !items.has(itemFor(unit.type).itemId))
      ? null
      : holdOf({
          unit: unit.hold,
          duplicate: duplicates.has(unit.key),
          recorded2:
            !!unit.dropped2 &&
            recordedSeconds.has(unit.dropped2) &&
            !decisions[unit.key]?.keepRecorded,
          gateReason: gateReasonOf(unit),
          outcome,
        });
  const answers = new Map(
    previewChunks.flatMap((chunk, at) =>
      chunk.map((unit, index) => [unit.clientId, previews[at]?.data?.rows[index]] as const),
    ),
  );
  const plan =
    frozen ??
    planImport(
      candidates,
      candidates.map((unit) => answers.get(unit.clientId)),
      (unit, outcome) => holdFor(unit, chosenOutcome(outcome, choiceOf(unit.key))) !== null,
    );
  const outcomeOf = (unit: ImportRow): EntryOutcome | undefined => {
    const planned = plan.get(unit.clientId);
    return planned && chosenOutcome(planned.outcome, choiceOf(unit.key));
  };
  // Sesudah kiriman pertama tidak ada lagi yang ditahan; nasib baris datang dari server.
  const holds = new Map(
    payload === null
      ? active.flatMap((unit) => {
          const hold = holdFor(unit, outcomeOf(unit));
          return hold ? [[unit.key, hold] as const] : [];
        })
      : [],
  );
  // Kolom SN 2 tampil hanya untuk baris yang diketahui perlu diisi. Selama potongannya diperiksa ulang, keadaan
  // terakhirnya dipakai, agar kolom yang sedang diketik tidak hilang atau muncul sesaat. Tanpa pratinjau (BU kosong atau gagal) kolomnya tetap ada.
  const askSecond = useRef(new Set<string>()).current;
  for (const unit of active) {
    if (unit.hold !== 'missing2') askSecond.delete(unit.key);
    else if (outcomeOf(unit) === 'skip') askSecond.delete(unit.key);
    else if (outcomeOf(unit) !== undefined) askSecond.add(unit.key);
  }
  const asksSecond = (unit: RowUnit) => {
    const hold = holds.get(unit.key);
    if (
      hold === 'same' ||
      hold === 'bad2' ||
      (hold === 'duplicate' && decisions[unit.key]?.typed2)
    ) {
      return serialCountOf(unit) === 2;
    }
    if (hold !== 'missing2') return false;
    return askSecond.has(unit.key) || (outcomeOf(unit) === undefined && !previewPending);
  };
  const sendable = candidates.filter((unit) => {
    const outcome = outcomeOf(unit);
    return !holds.has(unit.key) && outcome !== undefined && isSendable(outcome);
  });
  const summary = summarizeImport(
    active.flatMap((unit) => (holds.has(unit.key) ? [] : (outcomeOf(unit) ?? []))),
  );
  const ignoredCount = units.length - active.length;
  // Baris yang diabaikan di langkah 1 tidak ada di `units`, tetapi tetap dihitung di ringkasan akhir.
  const blank = new Set(extract?.blank);
  const ignoredInFile = tabs
    .filter((tab) => tab.checked)
    .flatMap((tab) =>
      tab.sheet.rows.map((_, at) =>
        rowKeyOf(tab.sheet.sheetName, tab.sheet.rowExcelNumbers?.[at] ?? at + 2),
      ),
    )
    .filter((key) => ignored.has(key) && !blank.has(key)).length;
  // Belum diputuskan: tiap Tipe dihitung sekali, baris lain dihitung per serial.
  const openTypes = new Set(
    typeRows
      .filter((row) => !row.ignored && (row.status === 'missing' || row.status === 'multi'))
      .map((row) => row.key),
  );
  const openRows = active.filter((unit) => {
    const hold = holds.get(unit.key);
    if (!hold || hold === 'choose') return false;
    return hold !== 'no_item' || !openTypes.has(normalizeModelKey(unit.type));
  }).length;
  const unchosenRows = [...holds.values()].filter((hold) => hold === 'choose').length;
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

  // Isi tiap baris saat terakhir masuk langkah 2; keputusannya hanya berlaku untuk isi itu.
  const reviewed = useRef(new Map<string, string>()).current;
  const hasFixes =
    Object.keys(edits).length > 0 ||
    ignored.size > 0 ||
    asIs.size > 0 ||
    skipped.size > 0 ||
    Object.keys(decisions).length > 0;
  const mayDiscardFixes = () => !hasFixes || window.confirm(DISCARD_MESSAGE);
  function clearFixes() {
    setEdits({});
    setIgnored(new Set());
    setAsIs(new Set());
    setDecisions({});
    setSkipped(new Set());
    setSameDate(NO_CHOICE);
    askSecond.clear();
    reviewed.clear();
  }

  /** Abaikan yang batal sendiri (sel disunting, peran kolom diganti) tidak boleh hilang diam-diam. */
  function tellReleased(count: number) {
    if (count > 0) toast.info(`${count} baris tidak lagi diabaikan`);
  }
  const skippedIn = (keys: ReadonlySet<string>) => [...skipped].filter((k) => keys.has(k));
  function releaseIgnored(
    update: (prev: ReadonlySet<string>) => ReadonlySet<string>,
    alsoReleased: readonly string[] = [],
  ) {
    const kept = update(ignored);
    // Satu baris bisa diabaikan di kedua langkah: dihitung sekali.
    tellReleased(new Set([...ignored].filter((k) => !kept.has(k)).concat(alsoReleased)).size);
    setIgnored(update);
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
    releaseIgnored(untouched, skippedIn(touched));
    setAsIs(untouched);
    forget(touched);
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
      setIgnoredTypes(new Set());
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
    // Peran kolom atau tanggal tab bisa mengubah isi baris tanpa satu sel pun disunting.
    const changed = new Set<string>();
    for (const row of extract.rows) {
      const now = JSON.stringify([row.first, row.second, row.type, row.testDate]);
      if (reviewed.has(row.key) && reviewed.get(row.key) !== now) changed.add(row.key);
      reviewed.set(row.key, now);
    }
    if (changed.size > 0) {
      tellReleased(skippedIn(changed).length);
      forget(changed);
      setSameDate((prev) => ({ ...prev, all: '' }));
    }
    setRows(extract.rows.map((row) => ({ ...row, clientId: newUuid() })));
    setStep(2);
  }

  /** Isi atau Tipe baris berubah: keputusan, abaikan, dan pilihannya dihitung ulang dari awal. */
  function forget(keys: ReadonlySet<string>) {
    setDecisions((prev) => without(prev, keys));
    setSkipped((prev) => new Set([...prev].filter((key) => !keys.has(key))));
    setSameDate((prev) => ({ ...prev, rows: without(prev.rows, keys) }));
  }
  const keysOfType = (type: string) =>
    new Set(fileRows.filter((row) => normalizeModelKey(row.type) === type).map((row) => row.key));

  function changeType(key: string, item: PickedItem | null) {
    if (key === '') setFallback(item ?? NO_ITEM);
    else {
      setPicked((prev) => {
        const { [key]: _old, ...rest } = prev;
        return item ? { ...rest, [key]: item } : rest;
      });
    }
    forget(keysOfType(key));
    ignoreType(key, false);
  }

  function skipRows(keys: string[], value: boolean) {
    setSkipped((prev) => {
      const next = new Set(prev);
      for (const key of keys) {
        if (value) next.add(key);
        else next.delete(key);
      }
      return next;
    });
  }

  function decide(keys: string[], patch: Decision | null) {
    setDecisions((prev) =>
      patch === null
        ? without(prev, new Set(keys))
        : { ...prev, ...Object.fromEntries(keys.map((key) => [key, { ...prev[key], ...patch }])) },
    );
  }

  function ignoreType(key: string, value: boolean) {
    setIgnoredTypes((prev) => {
      const next = new Set(prev);
      if (value) next.add(key);
      else next.delete(key);
      return next;
    });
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
          ? { sameDate: choiceOf(row.key) as SameDate }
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
    setPicked({});
    setIgnoredTypes(new Set());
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
    (payload === null ? holds.size === 0 && sendable.length > 0 : resendable);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (step === 1) next();
    else if (finished) leave();
    else if (!preparing && ready) void submit();
  }

  const sentChoices = new Map(payload?.map((row) => [row.clientId, row.sameDate]));
  const unchosen = payload === null ? unchosenRows : awaitingChoice.length;
  const sent = new Set(payload?.map((row) => row.clientId));
  const holdText = (unit: RowUnit, hold: Hold): string => {
    switch (hold) {
      case 'no_item':
        return 'Tipe belum dipilih atau tidak bisa dipakai';
      case 'missing2':
        return 'SN 2 kosong: isi atau abaikan';
      case 'same':
        return 'SN 2 sama dengan SN 1';
      case 'bad2': {
        const bad = serialProblem(unit.serial2 ?? unit.serial);
        return bad ? SERIAL_REASONS[bad].replace('Serial Number', 'SN 2') : 'SN 2 tidak sah';
      }
      case 'swap':
        return 'SN 1 berbentuk MAC: tukar atau pakai apa adanya';
      case 'recorded2':
        return 'SN 2 yang diabaikan sudah tercatat';
      case 'duplicate':
        return decisions[unit.key]?.typed2
          ? 'SN 2 sudah dipakai baris lain di berkas'
          : 'Ganda dengan baris lain di berkas';
      case 'refused': {
        const outcome = outcomeOf(unit);
        return outcome?.startsWith('refuse')
          ? outcomeText(outcome, '')
          : `Ditolak: ${gateReasonOf(unit)}`;
      }
      case 'choose':
        return outcomeText('choose', plan.get(unit.clientId)?.currentBuCode ?? '');
    }
  };
  const statusOf = (unit: RowUnit): { text: string; tone: string } => {
    const danger = 'text-destructive-text';
    const muted = 'text-muted-foreground';
    const result = results.get(unit.clientId);
    const planned = plan.get(unit.clientId);
    if (result?.result === 'created' || result?.result === 'rechecked') {
      // Pilihan yang benar-benar dikirim menang atas rencana saat Simpan pertama.
      const choice = sentChoices.get(unit.clientId);
      const note =
        planned && (choice ? chosenOutcome('choose', choice) : outcomeOf(unit)) === 'history'
          ? ' (masuk riwayat)'
          : result.result === 'rechecked'
            ? ' (data lama diperbarui)'
            : '';
      return { text: `Tersimpan${note}`, tone: 'text-success-text' };
    }
    if (result?.result === 'duplicate') return { text: `Dilewati: ${result.message}`, tone: muted };
    if (result) return { text: result.message, tone: danger };
    if (ignoredAs(unit)) return { text: 'Diabaikan', tone: muted };
    if (sent.has(unit.clientId)) return { text: 'Belum terkirim', tone: muted };
    const hold = holds.get(unit.key);
    if (hold) {
      return { text: holdText(unit, hold), tone: hold === 'choose' ? 'text-warning-text' : danger };
    }
    const outcome = outcomeOf(unit);
    if (!outcome) return { text: 'Belum diperiksa', tone: muted };
    return { text: outcomeText(outcome, planned?.currentBuCode ?? ''), tone: muted };
  };
  /** Baris yang perlu dipilih BU-nya: sebelum Simpan menurut pratinjau, sesudahnya menurut jawaban server. */
  const needsChoice = (unit: RowUnit) => {
    if (payload !== null) return needsServerChoice(results, unit.clientId);
    const hold = holds.get(unit.key);
    return plan.get(unit.clientId)?.outcome === 'choose' && (!hold || hold === 'choose');
  };
  function chooseRow({ key, clientId }: { key: string; clientId: string }, value: SameDate) {
    setSameDate((prev) => ({ ...prev, rows: { ...prev.rows, [key]: value } }));
    if (payload === null) return;
    // Ditolak server = belum tersimpan: baris yang sama (clientId tetap) dikirim ulang dengan pilihannya.
    setPayload(
      (prev) =>
        prev?.map((row) => (row.clientId === clientId ? { ...row, sameDate: value } : row)) ?? null,
    );
    setResults((prev) => new Map([...prev].filter(([id]) => id !== clientId)));
  }
  const sameDateOptions = (buCode: string): { value: SameDate; label: string }[] => [
    { value: 'keep', label: `Tetap di ${buCode || 'BU sekarang'}` },
    { value: 'move', label: `Pindah ke ${bu.buLabel}` },
  ];
  const saved = [...results.values()].filter(
    (result) => result.result === 'created' || result.result === 'rechecked',
  ).length;
  const rejected = [...results.values()].filter((result) => result.result === 'invalid').length;
  const badgesOf = (unit: RowUnit): string[] => {
    if (ignoredAs(unit)) return [];
    const decision = decisions[unit.key] ?? {};
    const badges: string[] = [];
    const held = holds.get(unit.key);
    if (decision.typed2 && unit.serial2 && !held) badges.push('SN 2 diisi');
    if (decision.swap === 'swapped') badges.push('Ditukar');
    else if (decision.swap === 'as-is') badges.push('Dipakai apa adanya');
    else if (unit.dropped2) badges.push('SN 2 diabaikan');
    if (unit.from2 && decision.swap !== 'swapped') badges.push('Dipakai dari SN 2');
    if (decision.keepRecorded) badges.push('Tetap simpan');
    const choice = choiceOf(unit.key);
    if (choice && plan.get(unit.clientId)?.outcome === 'choose') {
      const code = plan.get(unit.clientId)?.currentBuCode || 'BU sekarang';
      badges.push(choice === 'keep' ? `Tetap di ${code}` : `Pindah ke ${bu.buLabel}`);
    }
    return badges;
  };
  const resultRows: ResultRow[] = units.map((unit) => {
    const decision = decisions[unit.key];
    const hold = holds.get(unit.key) ?? null;
    const outcome = outcomeOf(unit);
    const result = results.get(unit.clientId);
    const ignored = ignoredAs(unit);
    return {
      key: unit.key,
      clientId: unit.clientId,
      serial: unit.serial,
      serial2: unit.serial2,
      dropped2: unit.dropped2,
      typeLabel: itemFor(unit.type).itemLabel || unit.type || '—',
      testDate: unit.testDate,
      status: statusOf(unit),
      badges: badgesOf(unit),
      ignored,
      hold,
      askSecond: asksSecond(unit),
      typed2: decision?.typed2,
      decided: !!decision,
      // Baris yang sudah diputuskan tetap di atas, agar tidak berpindah saat sedang dikerjakan.
      attention: result
        ? result.result !== 'created' && result.result !== 'rechecked'
        : !!hold || !!decision || !!ignored || (!!outcome && !isSendable(outcome)),
      choice:
        !ignored && needsChoice(unit)
          ? {
              value: payload === null ? choiceOf(unit.key) : '',
              options: sameDateOptions(plan.get(unit.clientId)?.currentBuCode ?? ''),
            }
          : null,
    };
  });
  const stickerItems = new Map<string, PickedItem>();
  for (const row of sendable) {
    const item = itemFor(row.type);
    if (item.itemId) stickerItems.set(item.itemId, item);
  }
  // Selagi diperiksa ulang `sendable` kosong sementara; daftar lama dipertahankan agar halaman tidak loncat.
  const stickerList = useRef<PickedItem[]>([]);
  if (!loadingItems && !checking) stickerList.current = [...stickerItems.values()];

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
            onRoles={(next) => {
              // "Pakai apa adanya" dan "Abaikan" berlaku untuk nomor yang dilihat saat dipilih.
              const sheets = tabs.map((tab) => tab.sheet);
              const keep = (primaryOnly: boolean) => {
                const before = serialTextsOf(sheets, roles, primaryOnly);
                const after = serialTextsOf(sheets, next, primaryOnly);
                return (prev: ReadonlySet<string>) =>
                  new Set([...prev].filter((key) => before.get(key) === after.get(key)));
              };
              setAsIs(keep(false));
              // Memetakan SN 2 tidak boleh menghidupkan lagi baris yang sengaja diabaikan.
              releaseIgnored(keep(true));
              setRoles(next);
            }}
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
            <ImportDefaultCard
              locked={locked}
              choices={bus.bus ?? []}
              bu={bu}
              onBu={(value) => {
                setBu(value);
                setStickerChoice({});
                setSameDate(NO_CHOICE);
              }}
              location={location}
              onLocation={setLocation}
              fallback={fallback}
              onFallback={(item) => changeType('', item)}
              note={note}
              onNote={setNote}
              sample={sample}
              onSample={setSample}
              stickerMode={stickerMode}
              onStickerMode={setStickerMode}
              stickerItems={
                stickerMode === 'apply' && bu.buId !== '' && !matching ? stickerList.current : []
              }
              stickerChoice={stickerChoice}
              onStickerChoice={(itemId, value) =>
                setStickerChoice((prev) => ({ ...prev, [itemId]: value }))
              }
            />

            {matching ? (
              <p role="status">Mencocokkan tipe…</p>
            ) : (
              <ImportTypeCard
                rows={typeRows}
                disabled={locked}
                onPick={changeType}
                onIgnore={ignoreType}
                onChanged={() => {
                  for (const key of ['typeCheck', 'itemOptions', 'itemsById']) {
                    void queryClient.invalidateQueries({ queryKey: ['serial', key] });
                  }
                }}
              />
            )}
            {loadingItems && !matching ? <p role="status">Memuat data tipe…</p> : null}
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
                      for (const query of allPreviews) void query.refetch();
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
                      for (const query of [...checks, ...itemQueries]) void query.refetch();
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

            {openTypes.size + openRows > 0 && payload === null && !matching ? (
              <p role="alert" className="text-sm text-warning-text">
                {openTypes.size} tipe dan {openRows} serial belum diselesaikan.
              </p>
            ) : null}

            <p role="status" className="text-sm font-medium">
              {payload
                ? `${saved} tersimpan, ${ignoredCount + ignoredInFile} diabaikan, ${rejected} ditolak, ${units.length - saved - ignoredCount - rejected - unsent.length} dilewati, ${unsent.length} belum terkirim`
                : previewing && !previewPending && !loadingItems
                  ? `${summary.created} baru, ${summary.moved} pindah BU, ${summary.updated} diperbarui, ${summary.history} hanya masuk riwayat, ${summary.skipped} dilewati${ignoredCount > 0 ? `, ${ignoredCount} diabaikan` : ''}`
                  : `${units.length} baris`}
            </p>
            <ImportResultCard
              rows={resultRows}
              locked={locked}
              onSkip={skipRows}
              onDecide={decide}
              onChoose={chooseRow}
            />
          </>
        )}
      </form>
    </FormPage>
  );
}
