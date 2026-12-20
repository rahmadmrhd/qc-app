import { formatBuLabel } from '@shared/business-units';
import type {
  WarehouseItemOptionDto,
  WarehouseSerialDto,
  WarehouseSkippedRowDto,
  WarehouseSubmitOutput,
} from '@shared/contract';
import { clipboardRows } from '@shared/serial-warehouse';
import {
  nextPairSlot,
  normalizeSerial,
  serialsOf,
  splitSerialInput,
  splitSerialPairInput,
} from '@shared/serials';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { BulkBar } from '@/components/data-table/bulk-bar';
import type { LinkOption } from '@/components/link-field';
import { FormPage } from '@/components/page/form-page';
import { SelectModeProvider } from '@/components/page/select-mode';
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
import { useIsDesktop } from '@/hooks/use-is-desktop';
import { useIsMobile } from '@/hooks/use-mobile';
import { useStackNavigation } from '@/hooks/use-stack-navigation';
import { api } from '@/lib/api';
import { useArrivalSerialCheck } from '@/modules/arrival/lib/use-arrival-serial-check';
import { canReadWarehouse, warehouseBuIds } from '@/modules/auth/permissions';
import { useMe } from '@/modules/auth/use-me';
import { useOptionalActiveLocations } from '@/modules/location/active-locations-context';
import {
  firstArrivalMessage,
  useArrivalGateToast,
} from '@/modules/serial/components/arrival-gate-alert';
import { usePairMode } from '@/modules/serial/lib/pair-mode';
import { useScanFeedback } from '@/modules/serial/lib/scan-feedback';
import { beginWarehouseSubmit } from '../lib/active-submission';
import { copyLines } from '../lib/clipboard';
import {
  addRow,
  incompletePairRows,
  type MissingField,
  makeExistingRow,
  makeNewRow,
  missingMessage,
  removeRows,
  rowKey,
  rowNumbers,
} from '../lib/draft';
import {
  clearWarehouseDraft,
  EMPTY_FILTERS,
  enableWarehouseDraftWrites,
  readWarehouseDraft,
  type WarehouseDraft,
  type WarehouseDraftRow,
  type WarehouseDraftSubmission,
  warehouseDraftWritesBlocked,
  writeWarehouseDraft,
} from '../lib/draft-store';
import { classifyScan, scanMessage } from '../lib/scan';
import { freezeSubmission, runSubmission, type SubmitResult } from '../lib/submit';
import { countWarnings, createReferenceTracker, rowTestDate } from '../lib/warnings';
import {
  lookupWarehouseSerials,
  useSubmitWarehouseChunk,
  warehouseContextQueryOptions,
  warehouseItemOptionsQueryOptions,
  warehouseOptionsQueryOptions,
  warehouseSerialsQueryOptions,
} from '../queries';
import { ClipboardResultDialog } from './clipboard-result-dialog';
import { ConfirmDialog, type ConfirmValues } from './confirm-dialog';
import { type DispatchFilters, DispatchHeader } from './dispatch-header';
import { DispatchTable } from './dispatch-table';
import { ScanBar, type ScanLine } from './scan-bar';
import { SelectionSummary } from './selection-summary';
import { type ProgressState, SubmitProgressDialog } from './submit-progress-dialog';
import { type TypeDialogState, TypeMismatchDialog } from './type-mismatch-dialog';
import { WarningBanners } from './warning-banners';

export interface DispatchPageProps {
  /** Task Serah Terima asal (`?handover=`), bila form dibuka dari detail task. */
  handoverId?: string;
  onCancel: () => void;
}

const FILTER_DEBOUNCE_MS = 350;
const SAVE_DEBOUNCE_MS = 300;
const LOOKUP_CHUNK = 200;
const HIGHLIGHT_MS = 2500;

/** Gabung daftar dilewati tanpa ganda per SN (kiriman ulang potongan mengembalikan daftar yang sama). */
function mergeSkipped(
  current: readonly WarehouseSkippedRowDto[],
  more: readonly WarehouseSkippedRowDto[],
): WarehouseSkippedRowDto[] {
  const bySerial = new Map(current.map((entry) => [entry.serial, entry]));
  for (const entry of more) bySerial.set(entry.serial, entry);
  return [...bySerial.values()];
}

/** Pesan server bila nomor kardus awal bentrok dengan kardus yang sudah ada (potongan pertama ditolak). */
const BOX_TAKEN = /Nomor kardus sudah dipakai/;

/** Form Keluar Gudang (spek 5.3-5.6, 5.11, 5.12, 5.14 pemakaian 1). */
/** Id toast progres simpan catatan WH (loading -> sukses/galat memakai id sama). */
const SUBMIT_TOAST_ID = 'wh-dispatch-submit';

export function DispatchPage({ handoverId, onCancel }: DispatchPageProps) {
  const me = useMe();
  const email = me.email;
  const stack = useStackNavigation();
  const phone = useIsMobile();
  const desktop = useIsDesktop();
  const { announce, unlock } = useScanFeedback();
  const [allSelected, setAllSelected] = useState(false);
  const selectAllRef = useRef<(() => void) | null>(null);
  const { mutateAsync: sendChunk } = useSubmitWarehouseChunk();

  const allowedBuIds = useMemo(() => warehouseBuIds(me, 'edit'), [me]);
  const buOptions = useMemo<LinkOption[]>(
    () =>
      (me.businessUnits ?? [])
        .filter((bu) => !bu.deleted && allowedBuIds.includes(bu.id))
        .map((bu) => ({ id: bu.id, label: formatBuLabel(bu) })),
    [me, allowedBuIds],
  );
  const buCodes = useMemo(
    () => new Map((me.businessUnits ?? []).map((bu) => [bu.id, bu.code ?? bu.name ?? ''])),
    [me],
  );
  const buCodeOf = useCallback((id: string) => buCodes.get(id) ?? '', [buCodes]);

  // Lokasi aktif pengguna (cadangan Lokasi di dialog simpan); tanpa penyedia (mis. tes) = tidak ada.
  const activeLocations = useOptionalActiveLocations();
  const activeLocationIds = useMemo(() => activeLocations?.selectedIds ?? [], [activeLocations]);
  const options = useQuery(warehouseOptionsQueryOptions());
  const locationOptions = useMemo<LinkOption[]>(
    () => (options.data?.locations ?? []).map((l) => ({ id: l.id, label: l.name })),
    [options.data],
  );
  const locationNameOf = useCallback(
    (id: string) => options.data?.locations.find((l) => l.id === id)?.name ?? '',
    [options.data],
  );

  // --- Draf (state utama; ditulis ke localStorage dengan jeda) ---
  const [initial] = useState(() => {
    // Halaman dibuka (sesi aktif): penulisan draf diizinkan lagi.
    enableWarehouseDraftWrites();
    return readWarehouseDraft(email);
  });
  const [itemId, setItemId] = useState(initial?.itemId ?? '');
  const [filters, setFilters] = useState<DispatchFilters>(() => {
    const base = initial?.filters ?? EMPTY_FILTERS;
    const [only] = buOptions;
    return base.buId === '' && buOptions.length === 1 && only ? { ...base, buId: only.id } : base;
  });
  const [rows, setRows] = useState<readonly WarehouseDraftRow[]>(initial?.rows ?? []);
  const [submission, setSubmission] = useState<WarehouseDraftSubmission | undefined>(
    initial?.submission,
  );

  const [skipped, setSkipped] = useState<readonly WarehouseSkippedRowDto[]>(initial?.skipped ?? []);

  // Nilai terkini yang dibaca antrean scan (berjalan setelah render ulang) dan penulis draf.
  const pair = usePairMode(email);
  const pairState = { mode: pair.mode, columnPhase: pair.columnPhase };
  const live = useRef({ itemId, filters, rows, submission, skipped, pair: pairState });
  live.current = { itemId, filters, rows, submission, skipped, pair: pairState };
  const emailRef = useRef(email);
  emailRef.current = email;
  const writeFailedRef = useRef(false);

  const persistNow = useCallback(() => {
    // Sesudah keluar aplikasi draf tidak ditulis lagi (efek pembersih/kiriman yang selesai belakangan).
    if (warehouseDraftWritesBlocked()) return;
    const current = live.current;
    const draft: WarehouseDraft = {
      v: 1,
      itemId: current.itemId,
      filters: current.filters,
      rows: [...current.rows],
      ...(current.submission ? { submission: current.submission } : {}),
      ...(current.skipped.length > 0 ? { skipped: [...current.skipped] } : {}),
    };
    if (draft.rows.length === 0 && !draft.submission && draft.itemId === '') {
      clearWarehouseDraft(emailRef.current);
      return;
    }
    if (!writeWarehouseDraft(emailRef.current, draft) && !writeFailedRef.current) {
      // Kuota penyimpanan penuh atau diblokir: draf hanya di memori, hilang bila halaman dimuat ulang.
      writeFailedRef.current = true;
      toast.warning(
        'Draf tidak dapat disimpan di perangkat ini. Selesaikan catatan sebelum menutup halaman.',
      );
    }
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: efek menjadwalkan tulis tiap draf berubah
  useEffect(() => {
    const timer = setTimeout(persistNow, SAVE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [itemId, filters, rows, submission, skipped, persistNow]);
  useEffect(() => {
    const flush = () => persistNow();
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, [persistNow]);

  const frozen = submission !== undefined;
  const commitRows = useCallback((next: readonly WarehouseDraftRow[]) => {
    live.current.rows = next;
    setRows(next);
  }, []);
  const commitSkipped = useCallback((next: readonly WarehouseSkippedRowDto[]) => {
    live.current.skipped = next;
    setSkipped(next);
  }, []);
  const commitItem = useCallback((next: string) => {
    live.current.itemId = next;
    setItemId(next);
  }, []);

  // --- Item ---
  const [itemTerm, setItemTerm] = useState('');
  const itemOptionsQuery = useInfiniteQuery(
    warehouseItemOptionsQueryOptions({
      ...(itemTerm.trim() !== '' ? { query: itemTerm.trim() } : {}),
    }),
  );
  const itemList = useMemo(
    () => itemOptionsQuery.data?.pages.flatMap((page) => page.items) ?? [],
    [itemOptionsQuery.data],
  );
  const knownItems = useRef(new Map<string, WarehouseItemOptionDto>());
  for (const entry of itemList) knownItems.current.set(entry.id, entry);
  const itemById = useQuery({
    queryKey: ['serialwh', 'item', itemId],
    queryFn: async () =>
      (await api('serialWarehouse.itemOptions', { ids: [itemId] })).items[0] ?? null,
    enabled: itemId !== '',
    staleTime: 5 * 60_000,
  });
  if (itemById.data) knownItems.current.set(itemById.data.id, itemById.data);
  const item = itemId === '' ? null : (knownItems.current.get(itemId) ?? null);
  const itemLinkOptions = useMemo<LinkOption[]>(
    () => itemList.map((entry) => ({ id: entry.id, label: entry.label })),
    [itemList],
  );

  // --- Daftar serial dari server (Item terisi) ---
  const [queryText, setQueryText] = useState('');
  const filterTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(filterTimer.current), []);
  const onFilterChange = useCallback((text: string) => {
    clearTimeout(filterTimer.current);
    filterTimer.current = setTimeout(() => setQueryText(text.trim()), FILTER_DEBOUNCE_MS);
  }, []);
  const serialsQuery = useInfiniteQuery(
    warehouseSerialsQueryOptions({
      itemId,
      ...(filters.locationId !== '' ? { locationId: filters.locationId } : {}),
      ...(filters.testDate !== '' ? { testDate: filters.testDate } : {}),
      ...(queryText !== '' ? { query: queryText } : {}),
      ...(filters.hideRecorded && filters.buId !== '' ? { hideRecordedBuId: filters.buId } : {}),
      forMode: 'note' as const,
    }),
  );
  const candidates = useMemo(
    () => serialsQuery.data?.pages.flatMap((page) => page.items) ?? [],
    [serialsQuery.data],
  );

  // --- Konteks task asal (5.14 pemakaian 1) ---
  const contextQuery = useQuery(warehouseContextQueryOptions(handoverId ?? ''));
  const handoverContext = handoverId ? contextQuery.data : undefined;
  const [autoFilled, setAutoFilled] = useState<{
    itemId: string;
    label: string;
    lines: number;
  } | null>(null);
  const autoRan = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: hanya sekali saat konteks tiba
  useEffect(() => {
    if (autoRan.current || !handoverContext) return;
    autoRan.current = true;
    const [only] = handoverContext.detected;
    if (handoverContext.detected.length === 1 && only && live.current.itemId === '') {
      commitItem(only.itemId);
      setAutoFilled({ itemId: only.itemId, label: only.label, lines: only.lines });
    }
  }, [handoverContext]);

  // --- Dialog dan umpan balik ---
  const [line, setLine] = useState<ScanLine | null>(null);
  const [typeDialog, setTypeDialog] = useState<TypeDialogState | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  // Galat nomor kardus dari server: dialog simpan dibuka lagi dengan pesan pada field nomor kardus awal.
  const [boxStartError, setBoxStartError] = useState<string | undefined>(undefined);
  const [clearOpen, setClearOpen] = useState(false);
  const [progress, setProgress] = useState<ProgressState | null>(null);
  const [result, setResult] = useState<{
    text: string;
    count: number;
    skipped: readonly WarehouseSkippedRowDto[];
    dispatchId: string;
    /** Tiada pada pencatatan ready (tanpa SO). */
    orderId?: string;
    copied: boolean;
  } | null>(null);
  const [failedSerial, setFailedSerial] = useState<{ serial: string; message: string } | null>(
    null,
  );
  const [flash, setFlash] = useState<'rejected' | null>(null);
  const [missing, setMissing] = useState<readonly MissingField[]>([]);
  // Baris hasil scan terakhir (termasuk yang sudah ada di pilihan) disorot sebentar (spek 5.12).
  const [highlighted, setHighlighted] = useState<ReadonlySet<string>>(() => new Set());
  const highlightTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(highlightTimer.current), []);
  const highlightKeys = useCallback((keys: readonly string[]) => {
    clearTimeout(highlightTimer.current);
    setHighlighted(new Set(keys));
    highlightTimer.current = setTimeout(() => setHighlighted(new Set()), HIGHLIGHT_MS);
  }, []);

  const selectedCount = rows.length;
  // Item pair: baris baru tanpa serial ke-2 menahan Simpan (unit tidak boleh tersimpan setengah).
  const incompleteCount = incompletePairRows(rows, item?.serialCount === 2).length;
  // Petunjuk "Berikutnya": slot kosong yang akan diisi scan tunggal berikutnya (hanya baris baru item pair).
  const pairNext = (() => {
    if (item?.serialCount !== 2) return null;
    const fresh = rows.flatMap((row, index) => (row.kind === 'new' ? [{ row, index }] : []));
    const slot = nextPairSlot(
      fresh.map(({ row }) => ({ serial: row.serial, serial2: row.serial2 ?? '' })),
      pair.mode,
      pair.columnPhase,
    );
    const target = slot === null ? undefined : fresh[slot.row];
    return slot === null || !target ? null : { index: target.index, slot: slot.slot };
  })();
  const newCount = rows.filter((row) => row.kind === 'new').length;

  // --- Scan (antrean berurutan: pemindai fisik lebih cepat dari lookup) ---
  const queue = useRef<Promise<void>>(Promise.resolve());
  const processScans = useCallback(
    async (text: string, silent = false) => {
      // `silent`: hasil dari dialog kamera, yang sudah membunyikan nada saat membaca; tanpa ini tiap baris yang
      // disimpan membunyikan nada lagi (50 serial = 50 bunyi).
      const ring = (tone: ScanLine['tone']) => {
        if (!silent) announce(tone);
      };
      // Item pair (`serialCount` 2): satu baris = satu unit. Baris dua sel (Excel) = unit lengkap; satu nomor mengisi
      // slot kosong berikutnya (SN 1 lalu SN 2, mode berpasangan). Item bukan pair: perilaku lama, satu nomor satu baris.
      const pairScan = knownItems.current.get(live.current.itemId)?.serialCount === 2;
      const pairSplit = pairScan ? splitSerialPairInput(text, 2) : null;
      const entries: { serial: string; serial2?: string; explicit: boolean }[] = pairSplit
        ? pairSplit.units
        : splitSerialInput(text).serials.map((serial) => ({ serial, explicit: false }));
      if (entries.length === 0) {
        ring('rejected');
        setLine({ tone: 'rejected', text: 'Serial Number tidak sah' });
        return;
      }
      // Duplikat sesi dicek SEBELUM jaringan: dua scan cepat satu SN tidak menjadi dua draf baru.
      const present = new Set(live.current.rows.flatMap(rowNumbers));
      const fresh = [
        ...new Set(entries.flatMap((entry) => serialsOf(entry)).filter((n) => !present.has(n))),
      ];
      const found = new Map<string, WarehouseSerialDto>();
      try {
        for (let start = 0; start < fresh.length; start += LOOKUP_CHUNK) {
          const output = await lookupWarehouseSerials({
            serials: fresh.slice(start, start + LOOKUP_CHUNK),
          });
          // Nomor ke-1 maupun ke-2 menemukan unitnya.
          for (const dto of output.found) {
            for (const number of serialsOf(dto)) found.set(normalizeSerial(number), dto);
          }
        }
      } catch {
        ring('rejected');
        setLine({ tone: 'rejected', text: 'Tidak bisa mencari ke server. Coba lagi.' });
        return;
      }
      // Pilihan/isian bisa berubah selama menunggu server: baca ulang nilai terkini. Struktur bantu dibangun SEKALI
      // dan diperbarui bertahap, jadi tempelan ribuan baris ke draf ribuan baris tetap linear.
      let curItemId = live.current.itemId;
      const baseRows = live.current.rows;
      const acc: WarehouseDraftRow[] = [...baseRows];
      const bySerial = new Map<string, WarehouseDraftRow>(
        acc.flatMap((row) =>
          rowNumbers(row).map((number): [string, WarehouseDraftRow] => [number, row]),
        ),
      );
      let changed = false;
      const tracker = createReferenceTracker(acc.map(rowTestDate));
      const touched: string[] = [];
      const missingNow = new Set<MissingField>();
      const addAcc = (row: WarehouseDraftRow) => {
        acc.push(row);
        changed = true;
        for (const number of rowNumbers(row)) bySerial.set(number, row);
        tracker.add(rowTestDate(row));
        touched.push(rowKey(row));
      };
      const stats = { added: 0, fresh: 0, skipped: 0, duplicate: 0, filled: 0 };
      let last: { text: string; tone: ScanLine['tone'] } | null = null;
      let dialog: TypeDialogState | null = null;
      for (const entry of entries) {
        const { serial } = entry;
        const byFirst = found.get(serial) ?? null;
        const bySecond = entry.serial2 ? (found.get(entry.serial2) ?? null) : null;
        const dto = byFirst ?? bySecond;
        // Dua nomor satu baris harus milik satu unit yang sama (atau keduanya belum ada).
        if (
          entry.serial2 &&
          ((byFirst && bySecond && byFirst.id !== bySecond.id) ||
            (dto && !serialsOf(dto).includes(serial)) ||
            (dto && !serialsOf(dto).includes(entry.serial2)))
        ) {
          stats.skipped += 1;
          last = { text: `${serial} dan ${entry.serial2} bukan satu unit`, tone: 'rejected' };
          continue;
        }
        // Nomor mana pun yang sudah ada di pilihan (unit yang sama) = duplikat sesi.
        const inDraft = [...serialsOf(entry), ...(dto ? serialsOf(dto) : [])]
          .map((number) => bySerial.get(number))
          .find((row) => row !== undefined);
        if (inDraft) {
          touched.push(rowKey(inDraft));
          stats.duplicate += 1;
          last = { text: `${serial} sudah ada di pilihan`, tone: 'duplicate' };
          continue;
        }
        const outcome = classifyScan(
          {
            itemId: curItemId,
            draftSerials: bySerial,
            draftCount: acc.length,
            filters: live.current.filters,
            formBuId: live.current.filters.buId,
            referenceTestDate: tracker.best(),
          },
          dto,
          dto ? dto.serial : serial,
        );
        const message = scanMessage(outcome, dto, serial);
        switch (outcome.kind) {
          case 'select': {
            if (!dto) break;
            if (curItemId === '') {
              curItemId = dto.itemId;
              knownItems.current.set(dto.itemId, {
                id: dto.itemId,
                label: dto.itemLabel,
                brandName: '',
                model: '',
                buIds: [],
                proofRequired: false,
                proofMin: 0,
                boxSize: 0,
              });
            }
            addAcc(makeExistingRow(dto));
            stats.added += 1;
            last = { text: message, tone: 'added' };
            break;
          }
          case 'new_draft': {
            // Item pair, nomor tunggal yang belum dikenal: slot kosong berikutnya menurut mode (Berpasangan: SN 2 baris
            // belum lengkap pertama; Per kolom: fase 1 selalu baris baru, fase 2 mengisi SN 2 berurutan).
            if (!entry.explicit && knownItems.current.get(curItemId)?.serialCount === 2) {
              const { mode, columnPhase } = live.current.pair;
              const fresh = acc.flatMap((row, index) =>
                row.kind === 'new' ? [{ row, index }] : [],
              );
              const slot = nextPairSlot(
                fresh.map(({ row }) => ({ serial: row.serial, serial2: row.serial2 ?? '' })),
                mode,
                columnPhase,
              );
              if (slot === null && mode === 'columns' && columnPhase === 2) {
                stats.skipped += 1;
                last = { text: 'Semua baris sudah terisi nomor ke-2', tone: 'rejected' };
                break;
              }
              const index = slot?.slot === 2 ? (fresh[slot.row]?.index ?? -1) : -1;
              const target = acc[index];
              if (target?.kind === 'new') {
                const completed = { ...target, serial2: serial };
                acc[index] = completed;
                changed = true;
                for (const number of rowNumbers(completed)) bySerial.set(number, completed);
                touched.push(rowKey(completed));
                stats.filled += 1;
                last = { text: `${serial} jadi serial ke-2 untuk ${target.serial}`, tone: 'added' };
                break;
              }
            }
            const filtersNow = live.current.filters;
            addAcc(
              makeNewRow({
                serial,
                ...(entry.serial2 ? { serial2: entry.serial2 } : {}),
                itemId: curItemId,
                buId: filtersNow.buId,
                locationId: filtersNow.locationId,
                testDate: filtersNow.testDate,
              }),
            );
            stats.fresh += 1;
            last = { text: message, tone: 'added' };
            break;
          }
          case 'duplicate_in_session': {
            const existing = bySerial.get(serial);
            if (existing) touched.push(rowKey(existing));
            stats.duplicate += 1;
            last = { text: message, tone: 'duplicate' };
            break;
          }
          case 'missing_defaults':
            stats.skipped += 1;
            for (const field of outcome.missing ?? []) missingNow.add(field);
            last = {
              text: `${missingMessage(outcome.missing ?? [])}`,
              tone: 'rejected',
            };
            break;
          case 'confirm_switch_item':
            stats.skipped += 1;
            if (dto && dialog === null) dialog = { kind: 'switch', serial: dto };
            last = { text: message, tone: 'rejected' };
            break;
          case 'error_type':
            stats.skipped += 1;
            if (dto && dialog === null) {
              dialog = {
                kind: 'error',
                serial: dto,
                itemLabel: knownItems.current.get(curItemId)?.label ?? 'Item terpilih',
              };
            }
            last = { text: message, tone: 'rejected' };
            break;
          case 'not_eligible':
            stats.skipped += 1;
            last = { text: message, tone: 'rejected' };
            break;
        }
      }
      if (curItemId !== live.current.itemId) commitItem(curItemId);
      if (changed) commitRows(acc);
      if (touched.length > 0) highlightKeys(touched);
      setMissing([...missingNow]);
      const total = entries.length;
      const rejectedLines = pairSplit?.rejected.length ?? 0;
      const summary =
        total === 1 && last
          ? last
          : {
              tone: (stats.skipped > 0 ? 'rejected' : 'added') as ScanLine['tone'],
              text: `${stats.added + stats.fresh} dipilih${stats.fresh > 0 ? ` (${stats.fresh} baru)` : ''}${
                stats.filled > 0 ? `, ${stats.filled} dilengkapi` : ''
              }${stats.duplicate > 0 ? `, ${stats.duplicate} sudah ada` : ''}${
                stats.skipped > 0 ? `, ${stats.skipped} ditahan` : ''
              }${rejectedLines > 0 ? `, ${rejectedLines} baris tidak sah` : ''}`,
            };
      setLine(summary);
      ring(summary.tone);
      setFlash(summary.tone === 'rejected' ? 'rejected' : null);
      if (dialog) setTypeDialog(dialog);
    },
    [announce, commitItem, commitRows, highlightKeys],
  );
  const handleScan = useCallback(
    (text: string, options?: { silent?: boolean }) => {
      unlock();
      queue.current = queue.current
        .then(() => processScans(text, options?.silent === true))
        .catch(() => undefined);
    },
    [processScans, unlock],
  );
  const isKnown = useCallback(
    (serial: string) => live.current.rows.some((row) => rowNumbers(row).includes(serial)),
    [],
  );

  // --- Mengubah pilihan ---
  const addDtos = useCallback(
    (dtos: readonly WarehouseSerialDto[]) => {
      let next = live.current.rows;
      for (const dto of dtos) next = addRow(next, makeExistingRow(dto));
      commitRows(next);
    },
    [commitRows],
  );
  const removeKeys = useCallback(
    (keys: readonly string[]) => {
      commitRows(removeRows(live.current.rows, new Set(keys)));
    },
    [commitRows],
  );
  function clearSelection() {
    commitRows([]);
    setFailedSerial(null);
    setLine(null);
  }
  function requestClear() {
    if (live.current.rows.length === 0) return;
    if (live.current.rows.some((row) => row.kind === 'new')) setClearOpen(true);
    else clearSelection();
  }

  // --- Kirim ---
  const runDispatch = useCallback(
    (sub: WarehouseDraftSubmission) => {
      // Clipboard dimulai SEKARANG, sinkron di dalam gestur klik; teksnya menyusul saat server selesai.
      let resolveText: (text: string) => void = () => undefined;
      let rejectText: (error: unknown) => void = () => undefined;
      const textPromise = new Promise<string>((resolve, reject) => {
        resolveText = resolve;
        rejectText = reject;
      });
      textPromise.catch(() => undefined);
      const copied = copyLines(textPromise);
      const chunkCount = Math.ceil(sub.header.total / sub.chunkSize);
      setProgress({ phase: 'sending', sent: sub.sentChunks, chunkCount });
      // Alur keluar aplikasi memperingatkan selama kiriman berjalan (draf dibuang saat keluar).
      const endSubmitting = beginWarehouseSubmit();
      toast.loading('Menyimpan catatan WH...', { id: SUBMIT_TOAST_ID });
      const rowsAtStart = live.current.rows;
      void runSubmission({
        submission: sub,
        rows: rowsAtStart,
        send: (input) => sendChunk(input),
        onChunk: ({ sentChunks, output }) => {
          const next = {
            ...(live.current.submission ?? sub),
            sentChunks,
            ...(output.orderId ? { orderId: output.orderId } : {}),
            dispatchId: output.dispatchId,
          };
          live.current.submission = next;
          setSubmission(next);
          // Baris yang dilewati server tetap di draf dan ditandai; kiriman ulang potongan memberi daftar yang sama.
          if (output.skipped.length > 0) {
            commitSkipped(mergeSkipped(live.current.skipped, output.skipped));
          }
          persistNow();
          setProgress({ phase: 'sending', sent: sentChunks, chunkCount });
        },
      })
        .then(async (outcome: SubmitResult) => {
          if (outcome.status === 'done') {
            const output: WarehouseSubmitOutput = outcome.output;
            const allSkipped = mergeSkipped(live.current.skipped, output.skippedTotal ?? []);
            const skippedSerials = new Set(allSkipped.map((entry) => entry.serial));
            // Clipboard hanya berisi SN yang BERHASIL masuk.
            const okSerials: { serial: string; serial2?: string }[] = output.serials
              ? output.serials.map((serial, index) => ({
                  serial,
                  serial2: output.serials2?.[index] ?? '',
                }))
              : rowsAtStart
                  .filter((row) => !skippedSerials.has(row.serial))
                  .map((row) => ({
                    serial: row.serial,
                    ...(row.serial2 ? { serial2: row.serial2 } : {}),
                  }));
            const text = clipboardRows(okSerials);
            resolveText(text);
            const ok = await copied;
            live.current.submission = undefined;
            setSubmission(undefined);
            // Baris yang berhasil keluar dari draf; baris yang dilewati TETAP (ditandai) agar dapat diperbaiki.
            const remaining = live.current.rows.filter((row) => skippedSerials.has(row.serial));
            commitRows(remaining);
            commitSkipped(
              allSkipped.filter((entry) => remaining.some((row) => row.serial === entry.serial)),
            );
            if (remaining.length === 0) commitItem('');
            setProgress(null);
            setFailedSerial(null);
            setLine(null);
            if (remaining.length === 0) clearWarehouseDraft(emailRef.current);
            else persistNow();
            if (allSkipped.length > 0 && okSerials.length === 0) {
              toast.error(
                `Tidak ada serial yang tersimpan: ${allSkipped.length} dilewati (lihat tabel).`,
                { id: SUBMIT_TOAST_ID },
              );
            } else if (allSkipped.length > 0) {
              toast.warning(
                `Catatan WH tersimpan: ${okSerials.length} serial; ${allSkipped.length} dilewati.`,
                { id: SUBMIT_TOAST_ID },
              );
            } else {
              toast.success(`Catatan WH tersimpan (${okSerials.length} serial).`, {
                id: SUBMIT_TOAST_ID,
              });
            }
            setResult({
              text,
              skipped: allSkipped,
              count: okSerials.length,
              dispatchId: output.dispatchId,
              ...(output.orderId ? { orderId: output.orderId } : {}),
              copied: ok,
            });
            return;
          }
          rejectText(new Error('Catatan belum selesai'));
          if (outcome.status === 'paused') {
            toast.warning('Pengiriman dijeda; lanjutkan dari dialog progres.', {
              id: SUBMIT_TOAST_ID,
            });
            setProgress({ phase: 'paused', sent: outcome.sentChunks, chunkCount });
            return;
          }
          if (outcome.chunkIndex === 0) {
            // Potongan pertama atomik: tidak ada yang tersimpan, jadi kiriman dibuka lagi dan baris bisa diperbaiki.
            live.current.submission = undefined;
            setSubmission(undefined);
            if (BOX_TAKEN.test(outcome.message)) {
              toast.dismiss(SUBMIT_TOAST_ID);
              setBoxStartError(outcome.message);
              setProgress(null);
              setConfirmOpen(true);
              return;
            }
          }
          toast.error(outcome.message, { id: SUBMIT_TOAST_ID });
          if (outcome.serial) setFailedSerial({ serial: outcome.serial, message: outcome.message });
          setProgress({
            phase: 'failed',
            sent: outcome.sentChunks,
            chunkCount,
            chunkIndex: outcome.chunkIndex,
            message: outcome.message,
            serial: outcome.serial,
          });
        })
        .finally(endSubmitting);
    },
    [commitItem, commitRows, commitSkipped, persistNow, sendChunk],
  );

  /** Dipanggil SINKRON dari klik "Simpan & salin" di dialog konfirmasi. */
  function startSubmit(values: ConfirmValues) {
    // Kiriman baru: tanda "dilewati" dari kiriman sebelumnya tidak berlaku lagi.
    commitSkipped([]);
    setBoxStartError(undefined);
    // Lokasi dialog menjadi lokasi SEMUA serial baru (menimpa lokasi chip saat scan); tanggal uji hanya mengisi yang
    // kosong: chip Tanggal uji bila terisi, selain itu tanggal keluar. Urutan baris TIDAK diubah (= urutan masuk ke
    // pilihan = urutan `seq` dan penomoran kardus).
    if (live.current.rows.some((row) => row.kind === 'new')) {
      const chipTestDate = live.current.filters.testDate;
      commitRows(
        live.current.rows.map((row) =>
          row.kind === 'new'
            ? {
                ...row,
                buId: row.buId === '' ? values.buId : row.buId,
                locationId: values.locationId,
                testDate:
                  row.testDate === ''
                    ? chipTestDate !== ''
                      ? chipTestDate
                      : values.dispatchedOn
                    : row.testDate,
              }
            : row,
        ),
      );
    }
    const sub = freezeSubmission(live.current.rows, {
      mode: 'note' as const,
      boxStart: values.boxStart,
      boxSize: values.boxSize,
      dispatchedOn: values.dispatchedOn,
      orderNumber: '',
      buId: values.buId,
      customerName: '',
      itemId: live.current.itemId,
      note: values.note,
      handoverIds: values.handoverIds,
      locationId: values.locationId,
      ...(values.stickers !== undefined ? { stickers: values.stickers } : {}),
    });
    live.current.submission = sub;
    setSubmission(sub);
    // BU SO yang dicocokkan di dialog baru berlaku saat disimpan (membatalkan dialog tidak mengubah chip BU form).
    if (values.buId !== live.current.filters.buId) {
      const nextFilters = { ...live.current.filters, buId: values.buId };
      live.current.filters = nextFilters;
      setFilters(nextFilters);
    }
    persistNow();
    setConfirmOpen(false);
    runDispatch(sub);
  }

  function resume() {
    const sub = live.current.submission;
    if (sub) runDispatch(sub);
  }

  function discardSubmission() {
    live.current.submission = undefined;
    setSubmission(undefined);
    setProgress(null);
    toast.message(
      'Kiriman dibatalkan. Bagian yang sudah tersimpan dibatalkan otomatis dalam 7 hari bila tidak dilanjutkan.',
    );
  }

  // Tanda "dilewati" hanya untuk baris yang masih ada di draf.
  const skippedReasons = useMemo(() => {
    const present = new Set(rows.map((row) => row.serial));
    return new Map(
      skipped
        .filter((entry) => present.has(entry.serial))
        .map((entry) => [entry.serial, entry.reason]),
    );
  }, [skipped, rows]);
  // Gerbang tipe Barang Masuk langsung saat serial masuk pilihan (server tetap penegak saat simpan).
  const arrivalTargets = useMemo(
    () =>
      itemId === ''
        ? []
        : rows.flatMap((row) => rowNumbers(row).map((serial) => ({ serial, itemId }))),
    [rows, itemId],
  );
  const { messageOf: arrivalMessageOf } = useArrivalSerialCheck(arrivalTargets);
  // Murah dihitung tiap render: hasil cek dibaca dari cache hook (render ulang dipicu hook saat hasil tiba).
  const arrivalReasons = new Map<string, string>();
  for (const row of rows) {
    const message = firstArrivalMessage(arrivalMessageOf, rowNumbers(row), itemId);
    if (message !== null) arrivalReasons.set(row.serial, message);
  }
  const rowReasons = new Map([...skippedReasons, ...arrivalReasons]);
  const arrivalBlockedCount = arrivalReasons.size;
  useArrivalGateToast(
    arrivalBlockedCount > 0
      ? `${arrivalBlockedCount} serial tidak cocok dengan tipe di Barang Masuk (ditandai di tabel). Keluarkan dari pilihan atau ganti Item sebelum menyimpan.`
      : null,
    'arrival-gate-wh',
  );
  const formBuId = filters.buId;
  const { counts, serials: warningSerials } = useMemo(
    () => countWarnings(rows, formBuId),
    [rows, formBuId],
  );

  const detected = handoverContext?.detected ?? [];
  const itemExtra = (
    <>
      {autoFilled && itemId === autoFilled.itemId ? (
        <p className="text-xs text-muted-foreground">
          Terisi dari catatan task ({autoFilled.lines} baris menyebut {autoFilled.label}). Ubah bila
          bukan ini.
        </p>
      ) : null}
      {itemId === '' && detected.length > 1 ? (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-muted-foreground">Terdeteksi di catatan:</span>
          {detected.map((entry) => (
            <Button
              key={entry.itemId}
              type="button"
              size="sm"
              variant="outline"
              color="primary"
              onClick={() => commitItem(entry.itemId)}
            >
              {entry.label} ({entry.lines} baris)
            </Button>
          ))}
        </div>
      ) : null}
    </>
  );

  const resolvedBuCode = buCodeOf;
  return (
    <>
      <FormPage
        formId="warehouse-dispatch-form"
        title="Catat Serial WH"
        onCancel={onCancel}
        submitLabel={`Simpan (${selectedCount})`}
        submitDisabled={
          selectedCount === 0 || frozen || incompleteCount > 0 || arrivalBlockedCount > 0
        }
        {...(phone && selectedCount > 0
          ? {
              selectionBar: (
                <SelectionSummary
                  count={selectedCount}
                  allSelected={allSelected}
                  disabled={frozen}
                  onClear={requestClear}
                  onToggleAll={() => (allSelected ? requestClear() : selectAllRef.current?.())}
                />
              ),
            }
          : {})}
      >
        <form
          id="warehouse-dispatch-form"
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (selectedCount > 0 && !frozen && incompleteCount === 0 && arrivalBlockedCount === 0)
              setConfirmOpen(true);
          }}
        >
          <DispatchHeader
            itemId={itemId}
            itemOptions={itemLinkOptions}
            itemLoading={itemOptionsQuery.isFetching && itemOptionsQuery.data === undefined}
            hasMoreItems={itemOptionsQuery.hasNextPage}
            onItemSearch={setItemTerm}
            onItemChange={(id) => commitItem(id ?? '')}
            itemLabelOf={(id) => knownItems.current.get(id)?.label}
            selectedCount={selectedCount}
            onClearSelection={requestClear}
            filters={filters}
            onFiltersChange={(patch) => setFilters((current) => ({ ...current, ...patch }))}
            buOptions={buOptions}
            locationOptions={locationOptions}
            frozen={frozen}
            itemExtra={itemExtra}
            phone={phone}
            missing={missing}
            scan={
              <>
                <ScanBar
                  onFilterChange={onFilterChange}
                  onScan={handleScan}
                  isKnown={isKnown}
                  disabled={frozen || itemId === ''}
                  lockedPlaceholder={frozen ? undefined : 'Pilih Item dulu'}
                  line={line}
                  flash={flash}
                  sticky={phone}
                />
                {item?.serialCount === 2 ? (
                  <div className="mt-2 flex flex-wrap items-end gap-3" data-slot="pair-mode">
                    <div className="w-56">
                      <Select
                        id="pair-mode"
                        label="Cara scan serial pair"
                        value={pair.mode}
                        options={[
                          { value: 'pairwise', label: 'Berpasangan (SN 1, SN 2, ...)' },
                          { value: 'columns', label: 'Per kolom (semua SN 1, lalu SN 2)' },
                        ]}
                        onValueChange={(next) =>
                          pair.setMode(next === 'columns' ? 'columns' : 'pairwise')
                        }
                      />
                    </div>
                    {pair.mode === 'columns' ? (
                      <Button
                        type="button"
                        variant="outline"
                        color="primary"
                        size="sm"
                        disabled={pair.columnPhase === 2}
                        onClick={pair.startColumn2}
                      >
                        {pair.columnPhase === 2 ? 'Mengisi kolom SN 2' : 'Mulai kolom SN 2'}
                      </Button>
                    ) : null}
                    <p role="status" className="pb-2 text-xs text-muted-foreground">
                      {pairNext
                        ? `Berikutnya: baris ${pairNext.index + 1}, SN ${pairNext.slot}`
                        : pair.mode === 'columns' && pair.columnPhase === 2
                          ? 'Semua SN 2 sudah terisi'
                          : 'Berikutnya: baris baru, SN 1'}
                    </p>
                  </div>
                ) : null}
              </>
            }
          />

          {item?.hasQcForm ? (
            <Alert color="warning">
              <AlertDescription>
                Tipe ini punya Form QC aktif. Dari Gudang tidak wajib isi form, tapi ingatkan tim QC
                untuk melengkapinya lewat cek ulang.
              </AlertDescription>
            </Alert>
          ) : null}

          {frozen && submission ? (
            <Alert color="info">
              <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  Catatan belum selesai dikirim ({submission.sentChunks} dari{' '}
                  {Math.ceil(submission.header.total / submission.chunkSize)} potongan). Pilihan
                  dikunci sampai selesai.
                </span>
                <span className="flex gap-2">
                  <Button type="button" size="sm" onClick={resume}>
                    Lanjutkan
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    color="destructive"
                    onClick={discardSubmission}
                  >
                    Batalkan kiriman
                  </Button>
                </span>
              </AlertDescription>
            </Alert>
          ) : null}

          {incompleteCount > 0 && !frozen ? (
            <Alert color="warning">
              <AlertDescription>
                {incompleteCount} unit belum punya serial ke-2. Scan nomor ke-2 atau keluarkan
                barisnya sebelum menyimpan.
              </AlertDescription>
            </Alert>
          ) : null}

          {failedSerial && !frozen ? (
            <Alert color="destructive">
              <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  {failedSerial.serial}: {failedSerial.message}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  color="destructive"
                  onClick={() => {
                    const target = live.current.rows.find(
                      (row) => row.serial === failedSerial.serial,
                    );
                    if (target) removeKeys([rowKey(target)]);
                    setFailedSerial(null);
                  }}
                >
                  Keluarkan dari pilihan
                </Button>
              </AlertDescription>
            </Alert>
          ) : null}

          {skippedReasons.size > 0 && !frozen ? (
            <Alert color="warning">
              <AlertDescription>
                {skippedReasons.size} serial dilewati server dan masih ada di pilihan (ditandai di
                tabel). Perbaiki atau keluarkan, lalu kirim lagi.
              </AlertDescription>
            </Alert>
          ) : null}

          {newCount > 0 ? (
            <p className="text-sm text-muted-foreground" aria-live="polite">
              {newCount} draf baru
            </p>
          ) : null}
          <WarningBanners counts={counts} serials={warningSerials} />

          {/* Desktop: aksi pilihan langsung di atas tabel (Batalkan pilihan + jumlah). Ponsel: bar bawah form. */}
          {desktop && selectedCount > 0 ? (
            <BulkBar count={selectedCount} onClear={requestClear} busy={frozen}>
              {null}
            </BulkBar>
          ) : null}
          <SelectModeProvider>
            <DispatchTable
              onAllSelectedChange={setAllSelected}
              selectAllRef={selectAllRef}
              draftRows={rows}
              candidates={itemId === '' ? [] : candidates}
              item={item}
              formBuId={formBuId}
              buCodeOf={resolvedBuCode}
              locationNameOf={locationNameOf}
              frozen={frozen}
              skippedReasons={rowReasons}
              highlighted={highlighted}
              onAdd={addDtos}
              onRemove={removeKeys}
              isLoading={itemId !== '' && serialsQuery.isPending}
              isError={serialsQuery.isLoadingError}
              onRetry={() => void serialsQuery.refetch()}
              hasMore={serialsQuery.hasNextPage}
              loadingMore={serialsQuery.isFetchingNextPage}
              onLoadMore={() => void serialsQuery.fetchNextPage()}
              empty={
                itemId === ''
                  ? 'Pilih Item atau scan serial untuk mulai'
                  : 'Tidak ada serial yang cocok'
              }
              filtered={
                itemId !== '' &&
                (queryText !== '' ||
                  filters.buId !== '' ||
                  filters.locationId !== '' ||
                  filters.testDate !== '')
              }
            />
          </SelectModeProvider>
        </form>
      </FormPage>

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        rows={rows}
        item={item}
        formBuId={formBuId}
        buOptions={buOptions}
        locationOptions={locationOptions}
        defaultLocationId={filters.locationId}
        activeLocationIds={activeLocationIds}
        handoverContext={handoverContext}
        originHandoverId={handoverId}
        onConfirm={startSubmit}
        boxStartError={boxStartError}
      />
      <TypeMismatchDialog
        state={typeDialog}
        onClose={() => setTypeDialog(null)}
        onClearSelection={requestClear}
        onSwitch={(dto) => {
          commitItem(dto.itemId);
          knownItems.current.set(dto.itemId, {
            id: dto.itemId,
            label: dto.itemLabel,
            brandName: '',
            model: '',
            buIds: [],
            proofRequired: false,
            proofMin: 0,
            boxSize: 0,
          });
          commitRows(addRow(live.current.rows, makeExistingRow(dto)) as WarehouseDraftRow[]);
          setTypeDialog(null);
        }}
      />
      <SubmitProgressDialog
        state={progress}
        onResume={resume}
        onClose={() => setProgress(null)}
        onDiscard={discardSubmission}
      />
      <ClipboardResultDialog
        open={result !== null}
        onOpenChange={(open) => {
          if (!open) setResult(null);
        }}
        text={result?.text ?? ''}
        count={result?.count ?? 0}
        skipped={result?.skipped ?? []}
        copied={result?.copied === true}
        onOpenHistory={
          result && canReadWarehouse(me)
            ? () => {
                const { dispatchId } = result;
                setResult(null);
                stack.push({ to: '/serial/gudang/riwayat/$dispatchId', params: { dispatchId } });
              }
            : undefined
        }
      />
      <AlertDialog open={clearOpen} onOpenChange={setClearOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Batalkan pilihan?</AlertDialogTitle>
            <AlertDialogDescription>
              {newCount} serial draf baru akan terbuang. Serial yang sudah ada tidak berubah.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Kembali</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                clearSelection();
                setClearOpen(false);
              }}
            >
              Batalkan pilihan
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
