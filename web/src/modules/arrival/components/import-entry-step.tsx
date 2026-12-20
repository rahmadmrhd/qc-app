import { ARRIVAL_LIMITS, skuKeyOf } from '@shared/arrival';
import { formatBuLabel } from '@shared/business-units';
import type { ArrivalDto, ArrivalSkuMapEntry } from '@shared/contract';
import { normalizeKey } from '@shared/items';
import { wibDateIso } from '@shared/postel';
import { isIsoDate } from '@shared/serials';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { beginBusy } from '@/app/pwa/busy';
import { useUnsavedChanges } from '@/app/pwa/unsaved-changes';
import { LinkField, type LinkOption } from '@/components/link-field';
import { FormPage } from '@/components/page/form-page';
import { FormSection } from '@/components/page/form-section';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useStackNavigation } from '@/hooks/use-stack-navigation';
import { ApiError } from '@/lib/api/api-error';
import { describeError } from '@/lib/api/describe-error';
import { brandLinkAccess, businessUnitLinkAccess } from '@/lib/link-access';
import { businessUnitOptionsQueryOptions } from '@/modules/access/queries';
import { liveBuIdsWithLevelOf } from '@/modules/auth/permissions';
import { useMe } from '@/modules/auth/use-me';
import { brandsQueryOptions } from '@/modules/brand/queries';
import { WysiwygEditor } from '@/modules/markdown/wysiwyg-editor';
import { applyImportedArrivalToCache, serializeSkuMap } from '../import-queries';
import {
  type BoxSizeStat,
  boxSizeStat,
  type ColumnRole,
  describeLongNumberWarnings,
  extractArrivalRows,
} from '../lib/column-guess';
import { normalizeArrivalFileName, type ParsedSheet } from '../lib/read-sheet';
import {
  createImportAttempt,
  type ImportAttemptState,
  isAbortError,
  runImport,
} from '../lib/run-import';
import { useSkuCheck } from '../lib/use-sku-check';
import { ImportSerialsDialog } from './import-lists-dialogs';
import { SkuCheckTable } from './sku-check-table';

export const IMPORT_ENTRY_FORM_ID = 'arrival-import-entry-form';

export interface ImportEntryStepProps {
  fileName: string;
  sheet: ParsedSheet;
  roles: readonly ColumnRole[];
  onBack: () => void;
  onCancel: () => void;
  /** Dipanggil sesaat sebelum berpindah halaman setelah impor sukses. */
  onImported?: (entry: ArrivalDto) => void;
  /** Melaporkan apakah halaman punya draf/impor aktif yang perlu dikonfirmasi saat keluar. */
  onGuardChange?: (blocked: boolean) => void;
  /** Indikator langkah opsional di atas form. */
  stepper?: ReactNode;
}

/**
 * Langkah 2 impor Barang Masuk: data kepala entry (tanggal, No PO opsional, Brand, BU, catatan Markdown),
 * pemeriksaan SKU terhadap Item di server, serta pengiriman bertahap ke server.
 */
export function ImportEntryStep({
  fileName,
  sheet,
  roles,
  onBack,
  onCancel,
  onImported,
  onGuardChange,
  stepper,
}: ImportEntryStepProps) {
  const me = useMe();
  const queryClient = useQueryClient();
  const stack = useStackNavigation();

  const brandsQuery = useQuery(brandsQueryOptions());
  const businessUnitsQuery = useQuery(businessUnitOptionsQueryOptions());

  const editableArrivalBuIds = useMemo(
    () => new Set(liveBuIdsWithLevelOf(me, 'arrival', 'edit')),
    [me],
  );
  const activeBrands = useMemo(
    () => (brandsQuery.data ?? []).filter((brand) => brand.status === 'active' && !brand.deleted),
    [brandsQuery.data],
  );
  const availableBus = useMemo(
    () =>
      (businessUnitsQuery.data ?? []).filter(
        (bu) => bu.status === 'active' && editableArrivalBuIds.has(bu.id),
      ),
    [businessUnitsQuery.data, editableArrivalBuIds],
  );

  const [arrivedOn, setArrivedOn] = useState(() => wibDateIso(Date.now()));
  const [poNumber, setPoNumber] = useState('');
  const [brandId, setBrandId] = useState('');
  const [buId, setBuId] = useState('');
  const [note, setNote] = useState('');
  const [brandTerm, setBrandTerm] = useState('');
  const [buTerm, setBuTerm] = useState('');
  const [skuMap, setSkuMap] = useState<ArrivalSkuMapEntry[]>([]);
  const [serialsOpen, setSerialsOpen] = useState(false);

  const [importing, setImporting] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [importError, setImportError] = useState<string | null>(null);

  const attemptRef = useRef<ImportAttemptState | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const warnedMissingMapKeysRef = useRef<Set<string>>(new Set());

  // Pilih otomatis BU bila pengguna hanya memiliki satu BU aktif yang dapat diimpor.
  useEffect(() => {
    const onlyBu = availableBus[0];
    if (buId === '' && availableBus.length === 1 && onlyBu) {
      setBuId(onlyBu.id);
    }
  }, [availableBus, buId]);

  const extracted = useMemo(() => extractArrivalRows(sheet, roles), [sheet, roles]);
  const uniqueSkus = useMemo(
    () => extracted.skuCounts.map((entry) => entry.sku),
    [extracted.skuCounts],
  );
  const serialCountBySku = useMemo(() => {
    const map = new Map<string, number>();
    for (const entry of extracted.skuCounts) {
      map.set(skuKeyOf(entry.sku), entry.count);
      map.set(entry.sku, entry.count);
    }
    return map;
  }, [extracted.skuCounts]);

  const boxStats = useMemo(() => {
    const map = new Map<string, BoxSizeStat>();
    for (const entry of extracted.cartonUnits) {
      const stat = boxSizeStat(entry.units);
      if (stat) map.set(entry.key, stat);
    }
    return map;
  }, [extracted.cartonUnits]);

  const safeFileName = useMemo(() => normalizeArrivalFileName(fileName), [fileName]);
  const skuMapSignature = useMemo(() => serializeSkuMap(skuMap), [skuMap]);

  const skuCheck = useSkuCheck({ brandId, buId, skus: uniqueSkus, skuMap });
  const skuCheckSignature = useMemo(
    () =>
      skuCheck.results
        .map((row) => `${row.key}:${row.status}:${row.itemId ?? ''}:${row.itemName ?? ''}`)
        .join('\x1f'),
    [skuCheck.results],
  );

  // Buang otomatis pemetaan lokal untuk semua SKU yang hasil servernya bukan `mapped`
  // (`match`/`warn` sudah cocok otomatis; `missing` berarti Item tujuan tidak lagi sah).
  // Jangan berjalan saat pemeriksaan sedang dimuat ulang, terjeda (offline), atau gagal agar hasil basi tak membuang pemetaan.
  useEffect(() => {
    if (
      skuCheck.isFetching ||
      skuCheck.isPaused ||
      skuCheck.error ||
      skuCheck.results.length === 0 ||
      skuMap.length === 0
    ) {
      return;
    }
    const nonMappedKeys = new Set<string>();
    const missingKeys = new Set<string>();
    for (const row of skuCheck.results) {
      if (row.status !== 'mapped') {
        nonMappedKeys.add(row.key);
        nonMappedKeys.add(skuKeyOf(row.sku));
      }
      if (row.status === 'missing') {
        missingKeys.add(row.key);
        missingKeys.add(skuKeyOf(row.sku));
      }
    }
    if (nonMappedKeys.size === 0) return;
    const removed = skuMap.filter((entry) => nonMappedKeys.has(skuKeyOf(entry.sku)));
    if (removed.length === 0) return;
    for (const entry of removed) {
      const key = skuKeyOf(entry.sku);
      if (missingKeys.has(key) && !warnedMissingMapKeysRef.current.has(key)) {
        warnedMissingMapKeysRef.current.add(key);
        toast.warning(`Pemetaan ${entry.sku} tidak berlaku lagi, pilih tipe lain`);
      }
    }
    setSkuMap((prev) => {
      const next = prev.filter((entry) => !nonMappedKeys.has(skuKeyOf(entry.sku)));
      return next.length === prev.length ? prev : next;
    });
  }, [skuCheck.isFetching, skuCheck.isPaused, skuCheck.error, skuCheck.results, skuMap]);

  // Reset attempt idempoten bila data kepala, file/baris, pemetaan lokal, atau hasil pemeriksaan SKU berubah.
  // biome-ignore lint/correctness/useExhaustiveDependencies: sengaja dipicu ulang saat identitas impor berubah
  useEffect(() => {
    attemptRef.current = null;
  }, [
    arrivedOn,
    poNumber,
    note,
    brandId,
    buId,
    safeFileName,
    extracted.rows,
    skuMapSignature,
    skuCheckSignature,
  ]);

  // Bersihkan pesan galat impor hanya saat input pengguna berubah (bukan saat auto-refresh/pruning setelah galat VALIDATION).
  // biome-ignore lint/correctness/useExhaustiveDependencies: sengaja dipicu ulang saat input pengguna berubah
  useEffect(() => {
    setImportError(null);
  }, [arrivedOn, poNumber, note, brandId, buId, safeFileName, extracted.rows]);

  function handleBrandChange(nextId: string | null) {
    const next = nextId ?? '';
    if (next !== brandId) {
      warnedMissingMapKeysRef.current.clear();
      setSkuMap((prev) => (prev.length === 0 ? prev : []));
    }
    setBrandId(next);
  }

  function handleBuChange(nextId: string | null) {
    const next = nextId ?? '';
    if (next !== buId) {
      warnedMissingMapKeysRef.current.clear();
      setSkuMap((prev) => (prev.length === 0 ? prev : []));
    }
    setBuId(next);
  }

  function handleSkuChanged() {
    attemptRef.current = null;
    setImportError(null);
    skuCheck.refresh();
  }

  function handleMapSku(sku: string, itemId: string) {
    const key = skuKeyOf(sku);
    warnedMissingMapKeysRef.current.delete(key);
    setImportError(null);
    setSkuMap((prev) => [...prev.filter((entry) => skuKeyOf(entry.sku) !== key), { sku, itemId }]);
  }

  function handleUnmapSku(sku: string) {
    const key = skuKeyOf(sku);
    warnedMissingMapKeysRef.current.delete(key);
    setImportError(null);
    setSkuMap((prev) => prev.filter((entry) => skuKeyOf(entry.sku) !== key));
  }

  // Batalkan pengiriman yang masih berjalan saat komponen dilepas.
  useEffect(() => () => abortRef.current?.abort(), []);

  const missingCount = useMemo(
    () => skuCheck.results.filter((row) => row.status === 'missing').length,
    [skuCheck.results],
  );

  const brandTermKey = normalizeKey(brandTerm);
  const brandOptions: LinkOption[] = useMemo(
    () =>
      activeBrands
        .filter((b) => brandTermKey === '' || normalizeKey(b.name).includes(brandTermKey))
        .map((b) => ({ id: b.id, label: b.name })),
    [activeBrands, brandTermKey],
  );
  const brandLabelOf = (id: string) => activeBrands.find((b) => b.id === id)?.name;

  const buTermKey = normalizeKey(buTerm);
  const buOptions: LinkOption[] = useMemo(
    () =>
      availableBus
        .filter(
          (bu) =>
            buTermKey === '' ||
            normalizeKey(bu.name).includes(buTermKey) ||
            normalizeKey(bu.code).includes(buTermKey),
        )
        .map((bu) => ({ id: bu.id, label: formatBuLabel(bu) })),
    [availableBus, buTermKey],
  );
  const buLabelOf = (id: string) => {
    const found = availableBus.find((bu) => bu.id === id);
    return found ? formatBuLabel(found) : undefined;
  };

  const brandAccess = brandLinkAccess(me);
  const buAccess = businessUnitLinkAccess(me);

  const arrivedOnError = !isIsoDate(arrivedOn) ? 'Tanggal kedatangan wajib diisi' : undefined;

  const submitBlockReason = useMemo<string | null>(() => {
    if (extracted.rows.length === 0) return 'Tidak ada baris serial yang valid untuk disimpan.';
    if (arrivedOnError) return arrivedOnError;
    if ([...poNumber.trim()].length > ARRIVAL_LIMITS.poMax) {
      return `No PO maksimal ${ARRIVAL_LIMITS.poMax} karakter.`;
    }
    if ([...note].length > ARRIVAL_LIMITS.noteMax) {
      return `Catatan maksimal ${ARRIVAL_LIMITS.noteMax} karakter.`;
    }
    if (brandId === '') return 'Pilih Brand lebih dulu.';
    if (buId === '') return 'Pilih BU lebih dulu.';
    if (skuCheck.isLoading || skuCheck.isFetching) return 'Sedang memeriksa SKU…';
    if (skuCheck.isPaused) return 'Pemeriksaan SKU tertunda karena tidak ada koneksi.';
    if (skuCheck.error) return 'Pemeriksaan SKU gagal. Muat ulang sebelum menyimpan.';
    if (missingCount > 0) return `Selesaikan ${missingCount} SKU yang belum ada tipenya`;
    if (skuCheck.results.length === 0) return 'Hasil pemeriksaan SKU belum tersedia.';
    return null;
  }, [
    arrivedOnError,
    brandId,
    buId,
    extracted.rows.length,
    missingCount,
    note,
    poNumber,
    skuCheck.error,
    skuCheck.isFetching,
    skuCheck.isLoading,
    skuCheck.isPaused,
    skuCheck.results.length,
  ]);

  const longNumberWarning = useMemo(
    () => describeLongNumberWarnings(extracted.longNumberWarnings, 'entry'),
    [extracted.longNumberWarnings],
  );

  const dirty = !completed && (importing || extracted.rows.length > 0);
  useUnsavedChanges(dirty);
  useEffect(() => {
    onGuardChange?.(dirty);
  }, [dirty, onGuardChange]);

  async function startImport() {
    if (importing || submitBlockReason !== null) return;
    setImportError(null);
    setImporting(true);
    setProgress({ done: 0, total: extracted.rows.length });
    const attempt = attemptRef.current ?? createImportAttempt();
    attemptRef.current = attempt;
    const controller = new AbortController();
    abortRef.current = controller;
    const endBusy = beginBusy();

    try {
      const saved = await runImport({
        header: {
          arrivedOn,
          poNumber: poNumber.trim(),
          brandId,
          buId,
          note,
          fileName: safeFileName,
        },
        rows: extracted.rows,
        skuMap,
        attempt,
        signal: controller.signal,
        onProgress: (done, total) => setProgress({ done, total }),
      });
      attemptRef.current = null;
      setCompleted(true);
      onGuardChange?.(false);
      applyImportedArrivalToCache(queryClient, saved);
      toast.success(`Barang Masuk ${saved.number} disimpan`);
      onImported?.(saved);
      stack.replace({
        to: '/serial/barang-masuk/$entryId',
        params: { entryId: saved.id },
      });
    } catch (error) {
      if (isAbortError(error)) {
        setImportError('Pengiriman dihentikan. Tekan Simpan atau Coba lagi untuk melanjutkan.');
      } else {
        // Draf hilang (`NOT_FOUND`, mis. disapu) atau bentrok isi (`CONFLICT`, mis. serial beda tipe):
        // buang percobaan lama agar "Coba lagi" memulai entry baru dari awal.
        // Pada `VALIDATION`, muat ulang pemeriksaan SKU agar status terbaru & pruning pemetaan basi berjalan.
        if (error instanceof ApiError) {
          if (error.code === 'NOT_FOUND' || error.code === 'CONFLICT') {
            attemptRef.current = null;
          } else if (error.code === 'VALIDATION') {
            skuCheck.refresh();
          }
        }
        setImportError(describeError(error));
      }
    } finally {
      endBusy();
      abortRef.current = null;
      setImporting(false);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void startImport();
  }

  const submitDisabled = importing || submitBlockReason !== null;

  return (
    <FormPage
      formId={IMPORT_ENTRY_FORM_ID}
      title="Impor Barang Masuk"
      onCancel={onCancel}
      submitting={importing}
      submitLabel="Simpan"
      busyText="Mengimpor…"
      submitDisabled={submitDisabled}
      extra={
        <Button
          type="button"
          variant="outline"
          color="primary"
          disabled={importing}
          onClick={onBack}
        >
          Kembali
        </Button>
      }
    >
      <div className="space-y-4">
        {stepper}

        {longNumberWarning ? (
          <Alert color="warning">
            <AlertTitle>{longNumberWarning.title}</AlertTitle>
            <AlertDescription>{longNumberWarning.description}</AlertDescription>
          </Alert>
        ) : null}

        <form id={IMPORT_ENTRY_FORM_ID} onSubmit={handleSubmit} noValidate>
          <section className="rounded-lg border bg-card">
            <header className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2.5">
              <h2 className="text-sm font-semibold">Data entry</h2>
              <Button
                type="button"
                size="sm"
                variant="outline"
                color="primary"
                onClick={() => setSerialsOpen(true)}
              >
                Pratinjau serial ({extracted.rows.length})
              </Button>
            </header>
            <div className="space-y-4 p-3">
              <FormSection columns={2}>
                <div className="space-y-1.5">
                  <Label htmlFor="arrival-arrived-on" required>
                    Tanggal kedatangan
                  </Label>
                  <Input
                    id="arrival-arrived-on"
                    type="date"
                    aria-required="true"
                    aria-invalid={arrivedOnError ? true : undefined}
                    disabled={importing}
                    value={arrivedOn}
                    onChange={(event) => setArrivedOn(event.target.value)}
                  />
                  {arrivedOnError ? (
                    <p role="alert" className="text-xs text-destructive-text">
                      {arrivedOnError}
                    </p>
                  ) : null}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="arrival-po-number">No PO</Label>
                  <Input
                    id="arrival-po-number"
                    disabled={importing}
                    maxLength={ARRIVAL_LIMITS.poMax}
                    placeholder="Opsional"
                    value={poNumber}
                    onChange={(event) => setPoNumber(event.target.value)}
                  />
                  <p className="text-xs text-muted-foreground">
                    Diisi manual, bukan dari kolom file.
                  </p>
                </div>
                <LinkField
                  id="arrival-brand"
                  label="Brand"
                  required
                  placeholder="Pilih brand"
                  disabled={importing}
                  value={brandId === '' ? null : brandId}
                  labelOf={brandLabelOf}
                  options={brandOptions}
                  loading={brandsQuery.isLoading}
                  onSearchChange={setBrandTerm}
                  searchDebounceMs={0}
                  openHref={brandAccess.openBrandHref}
                  onChange={handleBrandChange}
                />
                <LinkField
                  id="arrival-bu"
                  label="BU"
                  required
                  placeholder="Pilih BU"
                  disabled={importing}
                  value={buId === '' ? null : buId}
                  labelOf={buLabelOf}
                  options={buOptions}
                  loading={businessUnitsQuery.isLoading}
                  onSearchChange={setBuTerm}
                  searchDebounceMs={0}
                  openHref={buAccess.openBusinessUnitHref}
                  onChange={handleBuChange}
                />
              </FormSection>

              <div className="space-y-1.5">
                <Label id="arrival-note-label" htmlFor="arrival-note">
                  Catatan
                </Label>
                <WysiwygEditor
                  id="arrival-note"
                  labelledBy="arrival-note-label"
                  mode="note"
                  maxLength={ARRIVAL_LIMITS.noteMax}
                  disabled={importing}
                  value={note}
                  onChange={setNote}
                  editorClassName="min-h-24"
                />
              </div>
            </div>
          </section>
        </form>

        <ImportSerialsDialog
          open={serialsOpen}
          onOpenChange={setSerialsOpen}
          rows={extracted.rows}
          duplicateCount={extracted.duplicateCount}
          invalidCount={extracted.invalidCount}
        />

        {/* Tabel pemeriksaan SKU berada di luar `<form>` agar aksi & dialog bersarang tak men-submit form induk. */}
        <SkuCheckTable
          brandId={brandId}
          buId={buId}
          results={skuCheck.results}
          serialCountBySku={serialCountBySku}
          boxStats={boxStats}
          isLoading={skuCheck.isLoading}
          error={skuCheck.error}
          onRetry={skuCheck.refresh}
          onChanged={handleSkuChanged}
          onMapSku={handleMapSku}
          onUnmapSku={handleUnmapSku}
          disabled={importing}
        />

        {importing && progress ? (
          <Alert color="info">
            <AlertTitle>Mengirim data ke server…</AlertTitle>
            <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
              <span>
                {progress.done} dari {progress.total} baris terkirim. Jangan tutup halaman ini.
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                color="destructive"
                onClick={() => abortRef.current?.abort()}
              >
                Hentikan
              </Button>
            </AlertDescription>
          </Alert>
        ) : null}

        {importError ? (
          <Alert color="destructive">
            <AlertTitle>Impor gagal</AlertTitle>
            <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
              <span>{importError}</span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                color="primary"
                disabled={submitDisabled}
                onClick={() => void startImport()}
              >
                Coba lagi
              </Button>
            </AlertDescription>
          </Alert>
        ) : null}

        {submitBlockReason && !importing ? (
          <p className="text-sm text-muted-foreground" role="status">
            {submitBlockReason}
          </p>
        ) : null}
      </div>
    </FormPage>
  );
}
